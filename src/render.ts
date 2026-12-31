import { parse, render, type DocumentNode, type InlineExtensionNode } from '@markup-carve/carve'
import { wikilinks, withExtensions } from '@markup-carve/carve/extensions'
import { byteToUtf16, mappedNodes, type MappedNode } from './engine.js'
import { DEFAULT_EXTENSIONS, standardExtensions, type RenderSettings } from './standard-extensions.js'
import { escapeWikiTarget, legacyWikiText } from './wiki-source.js'
import { stampTaskOffsets } from './task-preview.js'

/** Raw HTML is deliberately disabled for vault content by default. */
const encodeSegment = (segment: string): string => encodeURIComponent(segment).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
const encodePath = (path: string): string => path.split('/').map(encodeSegment).join('/')
const wiki = wikilinks({ urlGenerator: encodePath, cssClass: 'carve-wikilink' })
export const WIKI_EXTENSIONS = wiki.extensions
export const RENDER_OPTIONS = { rawHtml: false, ...wiki } as const
export function previewExtensions(settings: RenderSettings = DEFAULT_EXTENSIONS) {
  return withExtensions(wiki, standardExtensions(settings))
}

/**
 * A standalone image renders as a bare `<img>` that gets no generated
 * `data-source-line` (0.2, U-287); an authored one stays (U-288), so Live split
 * stamps the image's line itself. Nodes from an included file get none, and an
 * authored value anywhere is dropped so only real lines map.
 */
export function stampImageLines(node: unknown): void {
  stripSourceLines(node)
  stampImages(node)
}

type LineNode = { type?: string; role?: string; children?: unknown[]; pos?: { startLine?: number; file?: string }; attrs?: { keyValues?: [string, string][] } }

function eachChild(node: object, visit: (child: unknown) => void): void {
  for (const value of Object.values(node as Record<string, unknown>)) if (Array.isArray(value)) for (const child of value) visit(child)
}

function stripSourceLines(node: unknown): void {
  if (node === null || typeof node !== 'object') return
  const record = node as LineNode
  if (record.attrs?.keyValues?.some(([key]) => key === 'data-source-line')) {
    record.attrs.keyValues = record.attrs.keyValues.filter(([key]) => key !== 'data-source-line')
    // A 0.2 tree refuses an empty pair list and empty attrs (C2-A-032).
    if (record.attrs.keyValues.length === 0) delete record.attrs.keyValues
    if (Object.keys(record.attrs).length === 0) delete record.attrs
  }
  eachChild(record, stripSourceLines)
}

function stampImages(node: unknown): void {
  if (node === null || typeof node !== 'object') return
  const record = node as LineNode
  const image = record.type === 'paragraph' && record.role === 'image' ? record.children?.[0] as LineNode | undefined : undefined
  if (image?.type === 'image' && record.pos?.startLine && record.pos.file === undefined) {
    image.attrs = image.attrs ?? {}
    image.attrs.keyValues = [...(image.attrs.keyValues ?? []), ['data-source-line', String(record.pos.startLine)]]
  }
  eachChild(record, stampImages)
}

export const HEADING_ATTRIBUTE = 'data-carve-heading'

/** Numbers the headings in reading order, as the outline lists them; footnotes render elsewhere, and a rewritten link can change an id. */
export function stampHeadings(tree: DocumentNode): void {
  let count = 0
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return
    const node = value as LineNode
    if (node.type === 'heading') {
      node.attrs ??= {}
      node.attrs.keyValues = [...(node.attrs.keyValues ?? []).filter(([key]) => key !== HEADING_ATTRIBUTE), [HEADING_ATTRIBUTE, String(count++)]]
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
}

/** `sourceLines` writes `data-source-line` on every block, for Live split's caret sync. */
export function renderCarve(source: string, settings?: RenderSettings, interactiveTasks = false, sourceLines = false): string {
  const rewritten = rewriteLegacyForRendering(source)
  const stamped = (extensions: NonNullable<Parameters<typeof parse>[1]>['extensions']): DocumentNode => {
    const tree = parse(rewritten, { positions: true, ...(extensions ? { extensions } : {}) })
    stampTaskOffsets(tree, new Map([[undefined, { original: source, rendered: rewritten }]]))
    stampHeadings(tree)
    if (sourceLines) stampImageLines(tree)
    return tree
  }
  if (settings === undefined) {
    const options = { ...(source.includes(':wiki[') ? RENDER_OPTIONS : { rawHtml: false } as const), sourceLines }
    return render(interactiveTasks || sourceLines ? stamped(source.includes(':wiki[') ? WIKI_EXTENSIONS : undefined) : rewritten, options)
  }
  const bundle = previewExtensions(settings)
  const options = {
    rawHtml: false, extensions: bundle.extensions, renderers: bundle.renderers, sourceLines,
  } as const
  const input = interactiveTasks || sourceLines ? stamped(bundle.extensions) : rewritten
  return render(input, options)
}

// One line, and no part may open another link, so an unfinished `[[` never reaches a later one.
const LEGACY_WIKI = /(!?)\[\[((?:(?!\[\[)[^\]|#\n])+)(#(?:(?!\[\[)[^\]|\n])+)?(?:\|((?:(?!\[\[)[^\]\n])+))?\]\]/g

// Wiki syntax overlapping one of these is literal source, not a link.
const VERBATIM = new Set(['code', 'code_block', 'math', 'raw_inline', 'raw_block', 'comment', 'escaped_text', 'autolink', 'literal_inline', 'critic_comment', 'link_reference_definition'])

/** A `[[target#fragment|alias]]` the engine reads as text, with UTF-16 offsets. */
export interface WikiMatch { start: number; end: number; targetStart: number; targetEnd: number; legacy: boolean; embed: boolean; target: string; fragment: string; alias: string; inRow: boolean }
/** `target` and `fragment` are decoded, `rawTarget` and `alias` are source; `inRow` says a bare `|` would split a table cell. */
interface LegacyMatch { start: number; end: number; embed: boolean; rawTarget: string; target: string; fragment: string; alias: string; inRow: boolean }

interface Span { from: number; to: number }

function collectSpans(node: unknown, toUtf16: (offset: number) => number, text: Span[], verbatim: Span[], rows: Span[]): void {
  if (node === null || typeof node !== 'object') return
  const record = node as { type?: unknown; pos?: { startOffset?: number; endOffset?: number } }
  const pos = record.pos
  if (typeof record.type === 'string' && pos?.startOffset !== undefined && pos.endOffset !== undefined) {
    const span = { from: toUtf16(pos.startOffset), to: toUtf16(pos.endOffset) }
    if (record.type === 'text') text.push(span)
    // `[[A]]{#id}` parses as a span whose opening bracket is the wikilink's.
    else if (record.type === 'span') text.push({ from: span.from, to: span.from + 1 })
    else if (VERBATIM.has(record.type)) { verbatim.push(span); return }
    else if (record.type === 'table_row') rows.push(span)
  }
  for (const [key, value] of Object.entries(record)) {
    if (key === 'pos') continue
    if (Array.isArray(value)) for (const child of value) collectSpans(child, toUtf16, text, verbatim, rows)
    else if (value !== null && typeof value === 'object') collectSpans(value, toUtf16, text, verbatim, rows)
  }
}

// A 0.2 tree folds a backslash escape into its text node, so `\\[[B]]` is checked in the source.
function escaped(source: string, at: number): boolean {
  let slashes = 0
  while (at - slashes - 1 >= 0 && source[at - slashes - 1] === '\\') slashes++
  return slashes % 2 === 1
}

/** The compatibility reader keeps the old note path small and extension-free. */
function legacyMatches(source: string, tree: DocumentNode = parse(source, { positions: true })): LegacyMatch[] {
  const toUtf16 = byteToUtf16(source)
  const text: Span[] = []
  const verbatim: Span[] = []
  const rows: Span[] = []
  collectSpans(tree.children, toUtf16, text, verbatim, rows)
  const inRow = insideRanges(rows)
  text.sort((a, b) => a.from - b.from)
  verbatim.sort((a, b) => a.from - b.from)
  const matches: LegacyMatch[] = []
  let t = 0
  let v = 0
  for (const match of source.matchAll(LEGACY_WIKI)) {
    const start = match.index
    const end = start + match[0].length
    while (t < text.length && text[t].to <= start) t++
    while (v < verbatim.length && verbatim[v].to <= start) v++
    const inText = t < text.length && text[t].from <= start
    let touchesVerbatim = false
    for (let index = v; index < verbatim.length && verbatim[index].from < end; index++) if (verbatim[index].to > start) { touchesVerbatim = true; break }
    if (!inText || touchesVerbatim || escaped(source, start)) continue
    const fragment = match[3] ?? '', alias = match[4] ?? ''
    matches.push({
      start, end, embed: match[1] === '!', rawTarget: match[2], alias, inRow: inRow(start),
      target: legacyWikiText(match[2], alias !== '' && !fragment), fragment: legacyWikiText(fragment, alias !== ''),
    })
  }
  return matches
}

function asWikiMatch({ rawTarget, ...match }: LegacyMatch): WikiMatch {
  const targetStart = match.start + (match.embed ? 3 : 2)
  return { ...match, targetStart, targetEnd: targetStart + rawTarget.length, legacy: true }
}

/** Use the positioned extension node for decoded targets, including escaped `]`. */
function canonicalWikiMatch(source: string, node: MappedNode): WikiMatch | null {
  if (node.type !== 'inline_extension') return null
  const record = node.node as InlineExtensionNode & typeof node.node
  if (record.name !== 'carve.wiki' || typeof record.props?.target !== 'string') return null
  const start = node.start
  const targetStart = start + 6
  let targetEnd = targetStart
  let depth = 1
  while (targetEnd < node.end) {
    const char = source[targetEnd]
    // The target also ends at an escaped separator: `\|` in a table cell, and `\#`, which reads as `#`.
    if (char === '\\' && /[|#]/.test(source[targetEnd + 1] ?? '')) break
    if (char === '\\' && /[!-/:-@[-`{-~]/.test(source[targetEnd + 1] ?? '')) { targetEnd += 2; continue }
    if (char === '[') depth++
    else if (char === ']') { depth--; if (depth === 0) break }
    else if (char === '#' || char === '|') break
    targetEnd++
  }
  const fullTarget = record.props.target
  const fragmentAt = fullTarget.indexOf('#')
  const fallback = record.fallback?.[0]
  return {
    start, end: node.end, targetStart, targetEnd, legacy: false,
    embed: record.attrs?.keyValues?.some(([key]) => key === 'embed') ?? false,
    target: fragmentAt < 0 ? fullTarget : fullTarget.slice(0, fragmentAt),
    fragment: fragmentAt < 0 ? '' : fullTarget.slice(fragmentAt),
    alias: record.source?.body.includes('|') && fallback?.type === 'text' ? fallback.value : '',
    inRow: false,
  }
}

/**
 * Every wikilink in `source` that the engine reads as plain text.
 *
 * A match counts only when it starts inside a `text` node (or opens a span,
 * as `[[A]]{#id}` does) and touches no
 * verbatim node, so wiki syntax in a code span, a fence, a comment, math, a
 * link destination, front matter or after a backslash escape stays literal.
 * Pass `document` when it is already parsed with positions.
 */
/** Where a legacy `[[Note #frag|label]]` names its target: a `#` there is the link's fragment, not a tag. */
export function legacyWikiDestinations(matches: readonly WikiMatch[]): { from: number; to: number }[] {
  return matches.filter((match) => match.legacy).map((match) => ({ from: match.start, to: match.alias ? match.end - 2 - match.alias.length : match.end }))
}

/** A lookup for whether an offset falls in one of the ranges; a binary search, so many links and tags stay linear-logarithmic. */
export function insideRanges(ranges: readonly { from: number; to: number }[]): (at: number) => boolean {
  if (!ranges.length) return () => false
  const sorted = [...ranges].sort((a, b) => a.from - b.from)
  // Ranges may nest (a wiki link inside a reference label), so each entry also knows the furthest end so far.
  const reach: number[] = []
  sorted.forEach((range, index) => { reach.push(Math.max(range.to, index ? reach[index - 1] : 0)) })
  return (at) => {
    let low = 0, high = sorted.length - 1, last = -1
    while (low <= high) { const middle = (low + high) >> 1; if (sorted[middle].from <= at) { last = middle; low = middle + 1 } else high = middle - 1 }
    return last >= 0 && at < reach[last]
  }
}

export function wikilinkMatches(source: string, document?: DocumentNode): WikiMatch[] {
  if (!source.includes('[[') && !source.includes(':wiki[')) return []
  const canonical = source.includes(':wiki[')
  if (!canonical && !document) return legacyMatches(source).map(asWikiMatch)
  const tree = document ?? parse(source, canonical ? { positions: true, extensions: WIKI_EXTENSIONS } : { positions: true })
  const matches = legacyMatches(source, tree).map(asWikiMatch)
  if (canonical) for (const node of mappedNodes(source, tree)) {
    const match = canonicalWikiMatch(source, node)
    if (match) matches.push(match)
  }
  const canonicalMatches = matches.filter((match) => !match.legacy).sort((a, b) => a.start - b.start)
  let canonicalAt = 0
  const distinct = matches.filter((match) => {
    if (!match.legacy) return true
    while (canonicalAt < canonicalMatches.length && canonicalMatches[canonicalAt].end <= match.start) canonicalAt++
    const node = canonicalMatches[canonicalAt]
    return node === undefined || match.end <= node.start
  })
  distinct.sort((a, b) => a.start - b.start)
  return distinct
}

// `encodeURIComponent` leaves `(` and `)` alone, and an unbalanced one ends a
// Carve link destination early.
/** `decodeURIComponent`, returning the input unchanged when it is not valid percent-encoding. */
export function safeDecodeURIComponent(value: string): string {
  try { return decodeURIComponent(value) } catch { return value }
}

/**
 * `base` rebases a relative wikilink against a vault folder. Content pulled in
 * by an include is rendered inside the ROOT document, which is the only path
 * the reading view can resolve a link against, so a child's links have to name
 * their target from the vault root before they get there.
 *
 * The destination is percent-encoded so a target with spaces or parentheses
 * stays one Carve destination; the reading view decodes it on click.
 */
export function rewriteWikiSyntax(source: string, base = ''): string {
  if (!source.includes('[[')) return source
  const matches = wikilinkMatches(source).filter((match) => match.legacy)
  if (!matches.length) return source
  let out = ''
  let at = 0
  for (const { start, end, targetStart, targetEnd, embed, target, fragment, alias, inRow } of matches) {
    const clean = target.trim()
    const rebased = base && !clean.startsWith('/') ? `/${base}/${clean}` : clean
    const label = alias || (base ? source.slice(targetStart, targetEnd) : '')
    out += source.slice(at, start) + `:wiki[${escapeWikiTarget(rebased + fragment)}${label ? `${inRow ? '\\' : ''}|${label}` : ''}]${embed ? '{embed}' : ''}`
    at = end
  }
  return out + source.slice(at)
}

/** Compatibility reader for old notes; canonical links still use the standard extension. */
export function rewriteLegacyForRendering(source: string, base = ''): string {
  if (!source.includes('[[')) return source
  const matches = source.includes(':wiki[') ? wikilinkMatches(source).filter((match) => match.legacy) : legacyMatches(source).map(asWikiMatch)
  let out = ''
  let at = 0
  for (const { start, end, targetStart, targetEnd, embed, target, fragment, alias } of matches) {
    const clean = target.trim()
    const rebased = base && !clean.startsWith('/') ? `/${base}/${clean}` : clean
    const href = `${encodePath(rebased)}${fragment ? `#${encodeSegment(fragment.slice(1))}` : ''}`
    // The label goes back into Carve source, so it keeps the escapes the target drops.
    const label = alias || source.slice(targetStart, targetEnd)
    out += source.slice(at, start) + (embed ? `[Embedded: ${label}](${href}){.carve-embed data-carve-embed="${encodePath(rebased)}"}` : `[${label}](${href}){.carve-wikilink}`)
    at = end
  }
  return out + source.slice(at)
}

/**
 * Vault path of the file a rendered link was WRITTEN in, when that is not the
 * document it is displayed in. The reading view resolves the destination
 * against this instead of the open file's own path.
 */
export const ORIGIN_ATTRIBUTE = 'data-carve-origin'

/**
 * True when `destination` is resolved against the folder of the file that
 * wrote it. A scheme, a protocol-relative host, a vault-root `/` and a bare
 * fragment each name their target without one, so the writing file is
 * irrelevant to them.
 */
export function isFolderRelativeDestination(destination: string): boolean {
  return destination !== '' && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(destination)
}

/**
 * Claim every link rendered into `root` for the file `origin` names.
 *
 * An origin the document wrote itself is dropped first, on every path: the
 * attribute states where content was pulled in FROM, so a document that
 * asserts it would otherwise redirect where a click lands. The AST pass does
 * the same for an expanded document; this is the guarantee for the plain
 * render path, which never sees the tree.
 */
export function claimRenderedOrigins(root: ParentNode, origin: string): void {
  for (const claimed of Array.from(root.querySelectorAll(`[${ORIGIN_ATTRIBUTE}]`))) claimed.removeAttribute(ORIGIN_ATTRIBUTE)
  if (origin === '') return
  for (const anchor of Array.from(root.querySelectorAll('a'))) {
    const href = anchor.getAttribute('href')
    if (href !== null && isFolderRelativeDestination(href)) anchor.setAttribute(ORIGIN_ATTRIBUTE, origin)
  }
  for (const image of Array.from(root.querySelectorAll('img'))) {
    const src = image.getAttribute('src')
    if (src !== null && isFolderRelativeDestination(src)) image.setAttribute(ORIGIN_ATTRIBUTE, origin)
  }
}

/**
 * The file the content at `element` was written in: its own origin, or the one
 * on the included region it sits inside. Null in content the open file wrote.
 */
export function originAt(element: Element | null): string | null {
  return element?.closest(`[${ORIGIN_ATTRIBUTE}]`)?.getAttribute(ORIGIN_ATTRIBUTE) ?? null
}
