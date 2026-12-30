import { encodeTree, parse } from '@markup-carve/carve'
import { importHtmlSource } from './html-import.js'
import { mappedNodes } from './engine.js'
import { withCrvExtension } from './metadata.js'
import { splitFrontmatter } from './frontmatter.js'
import { renderCarve } from './render.js'
import type { RenderSettings } from './standard-extensions.js'
import { parseTrustedHtml } from './dom-html.js'
import { escapeWikiLabel, escapeWikiTarget, escapeWikiText, includePathToken, legacyWikiText, unescapePunctuation, withoutCellEscape } from './wiki-source.js'

export interface VisualDocument {
  frontmatter: string
  body: string
  html: string
  canonicalBody: string
  canonicalizes: boolean
  semanticLoss: boolean
  diagnostics: string[]
  opaque: readonly OpaqueConstruct[]
}

export interface OpaqueConstruct { token: string; source: string; label: string; kind: string; standalone?: boolean }

const OPAQUE_TYPES = new Set(['admonition', 'div', 'directive', 'line_block', 'footnote', 'footnote_ref', 'inline_footnote', 'abbreviation_def', 'abbreviation', 'comment', 'insert', 'delete', 'critic_comment', 'raw_inline', 'tag', 'mention', 'math'])
// A directive such as `::: toc` has no editable HTML form, so Visual keeps it as an island.
const OPAQUE_BLOCKS = new Set(['admonition', 'div', 'directive', 'line_block', 'footnote', 'abbreviation_def'])
export function opaqueBlock(item: Pick<OpaqueConstruct, 'kind' | 'source'>): boolean { return OPAQUE_BLOCKS.has(item.kind) || item.kind === 'mermaid' || (item.kind === 'math' && item.source.includes('\n')) }

function escapeHtml(value: string): string { return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }
function opaqueLabel(kind: string, authored: string): string {
  const summary = authored.replace(/\s+/g, ' ').trim().slice(0, 60)
  return `${kind.replace(/_/g, ' ')}${summary ? ` · ${summary}` : ''}`
}

export function updateOpaqueConstruct(opaque: readonly OpaqueConstruct[], index: number, source: string): OpaqueConstruct | null {
  const item = opaque[index]
  if (!item) return null
  item.source = source
  item.label = opaqueLabel(item.kind, source)
  return item
}

export function appendOpaqueConstruct(opaque: readonly OpaqueConstruct[], kind: string, source: string, reservedSource = ''): { item: OpaqueConstruct; index: number } {
  const items = opaque as OpaqueConstruct[]; let token = `CARVEOPAQUE${items.length}X9F3A`
  while (reservedSource.includes(token) || items.some((item) => item.token === token || item.source.includes(token)) || source.includes(token)) token += 'X'
  const item = { token, source, kind, label: opaqueLabel(kind, source) }; items.push(item)
  return { item, index: items.length - 1 }
}

export type OpaqueTextRequest = (label: string, value: string) => string | null | Promise<string | null>
export async function editOpaqueWithPrompts(item: OpaqueConstruct, requestText: OpaqueTextRequest): Promise<string | null> {
  const one = async (label: string, value: string, build: (next: string) => string): Promise<string | null> => { const next = await requestText(label, value); return next === null ? null : build(next) }
  if (item.kind === 'tag' || item.kind === 'mention') return one(item.kind === 'tag' ? 'Tag' : 'Mention', item.source.slice(1), (value) => `${item.source[0]}${value.replace(/^[@#]/, '')}`)
  if (item.kind === 'inline_footnote') return one('Inline footnote', item.source.slice(2, -1), (value) => `^[${value}]`)
  if (item.kind === 'footnote') {
    const trailing = item.source.endsWith('\n') ? '\n' : ''; const match = /^\[\^([^\]]+)\]:\s*([\s\S]*?)\n?$/.exec(item.source)
    if (match) { const label = await requestText('Footnote label', match[1]); if (label === null) return null; const body = await requestText('Footnote body', match[2]); return body === null ? null : `[^${label}]: ${body}${trailing}` }
  }
  if (item.kind === 'math') {
    const match = /^(\$+`)([\s\S]*)(`)$/.exec(item.source)
    if (match) return one('Math expression', match[2], (value) => `${match[1]}${value}${match[3]}`)
  }
  if (item.kind === 'wikilink' || item.kind === 'embed') {
    // The prompts show plain text. An unchanged target or label keeps its source, and a table cell its `\|`.
    const pipe = /(?:^|[^\\])(?:\\\\)*\\\|/.test(item.source) ? '\\|' : '|'
    const labelSource = (raw: string | undefined, label: string): string => label ? `${pipe}${raw !== undefined && label === unescapePunctuation(raw) ? escapeWikiLabel(raw) : escapeWikiText(label).replaceAll('|', pipe)}` : ''
    const match = /^:wiki\[((?:\\[^|]|[^\]|\\]|\\(?=\|))+)(?:\|((?:\\.|[^\]\\])+))?\](\{embed\})?$/.exec(item.source)
    if (match) {
      const shown = legacyWikiText(match[1], match[2] !== undefined)
      const target = await requestText('Note target', shown); if (target === null) return null
      const label = await requestText('Display label (empty uses target)', unescapePunctuation(match[2] ?? '')); if (label === null) return null
      return `:wiki[${target === shown ? withoutCellEscape(match[1]) : escapeWikiTarget(target)}${labelSource(match[2], label)}]${match[3] ?? ''}`
    }
    const old = /^(!?)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(item.source)
    if (old) {
      const target = await requestText('Note target', legacyWikiText(old[2], old[3] !== undefined)); if (target === null) return null
      const label = await requestText('Display label (empty uses target)', unescapePunctuation(old[3] ?? '')); if (label === null) return null
      if (old[1] && item.standalone && !label && !target.includes('#')) return `{{ ${includePathToken(withCrvExtension(target))} }}`
      return `:wiki[${escapeWikiTarget(target)}${labelSource(old[3], label)}]${old[1] ? '{embed}' : ''}`
    }
  }
  if (item.kind === 'mermaid') {
    const match = /^(`{3,})[ \t]*mermaid[^\n]*\n([\s\S]*?)\n\1\n?$/.exec(item.source)
    if (match) return one('Mermaid diagram source', match[2], (value) => `${match[1]}mermaid\n${value}\n${match[1]}`)
  }
  if (item.kind === 'raw_inline') {
    const match = /^`([\s\S]*)`\{=([^}]+)\}$/.exec(item.source)
    if (match) { const value = await requestText('Raw value', match[1]); if (value === null) return null; const format = await requestText('Raw format', match[2]); return format === null ? null : `\`${value}\`{=${format}}` }
  }
  const critic: Record<string, [string, string, string]> = { insert: ['Inserted text', '{+', '+}'], delete: ['Deleted text', '{-', '-}'], critic_comment: ['Review comment', '{#', '#}'], comment: ['Comment', '{%', '%}'] }
  const criticShape = critic[item.kind]
  if (criticShape && item.source.startsWith(criticShape[1]) && item.source.endsWith(criticShape[2])) return one(criticShape[0], item.source.slice(2, -2), (value) => `${criticShape[1]}${value}${criticShape[2]}`)
  if (item.kind === 'admonition') {
    const match = /^:::\s+(\S+)(?:\s+"([^"]*)")?\n([\s\S]*)\n:::$/.exec(item.source)
    if (match) {
      const type = await requestText('Callout type', match[1]); if (type === null) return null
      const title = await requestText('Callout title', match[2] ?? ''); if (title === null) return null
      const body = await requestText('Callout body', match[3]); return body === null ? null : `::: ${type}${title ? ` "${title.replace(/"/g, '\\"')}"` : ''}\n${body}\n:::`
    }
  }
  return requestText('Exact Carve source', item.source)
}

export function renderOpaqueConstruct(item: OpaqueConstruct, extensions?: RenderSettings): string {
  const rendered = renderCarve(item.source, extensions).trim()
  if (!rendered || !rendered.replace(/<[^>]*>/g, '').trim()) return `<code>${escapeHtml(item.label)}</code>`
  if (!opaqueBlock(item)) {
    const paragraph = /^<p>([\s\S]*)<\/p>$/.exec(rendered)
    if (paragraph) return paragraph[1]
  }
  return rendered
}

function protectAdvanced(source: string): { source: string; opaque: OpaqueConstruct[] } {
  const nodes = mappedNodes(source)
  const candidates: Array<{ start: number; end: number; type: string; block?: true }> = []
  for (const node of nodes) {
    if (node.type && OPAQUE_TYPES.has(node.type)) candidates.push({ start: node.start, end: node.end, type: node.type })
    if (node.type === 'code_block' && /^`{3,}[ \t]*mermaid\b/i.test(source.slice(node.start, node.end))) candidates.push({ start: node.start, end: node.end, type: 'mermaid' })
    for (const token of node.tokens) if (token.role === 'attribute') candidates.push({ start: token.start, end: token.end, type: 'attributes', ...(token.block ? { block: true as const } : {}) })
    if (node.type === 'text') for (const match of source.slice(node.start, node.end).matchAll(/!?\[\[[^\]]+\]\]/g)) candidates.push({ start: node.start + match.index, end: node.start + match.index + match[0].length, type: match[0].startsWith('!') ? 'embed' : 'wikilink' })
    if (node.type === 'inline_extension' && node.node.name === 'carve.wiki') candidates.push({ start: node.start, end: node.end, type: /\{embed\}$/.test(source.slice(node.start, node.end)) ? 'embed' : 'wikilink' })
  }
  candidates.sort((a, b) => a.start - b.start || b.end - a.end)
  const selected: typeof candidates = []
  for (const candidate of candidates) {
    const previous = selected.at(-1)
    if (previous && candidate.start < previous.end) continue
    selected.push(candidate)
  }
  const opaque: OpaqueConstruct[] = selected.map((range, index) => {
    let token = `CARVEOPAQUE${index}X9F3A`
    while (source.includes(token)) token += 'X'
    const authored = source.slice(range.start, range.end)
    const lineStart = source.lastIndexOf('\n', range.start - 1) + 1
    const lineEnd = source.indexOf('\n', range.end)
    const standalone = !source.slice(lineStart, range.start).trim() && !source.slice(range.end, lineEnd < 0 ? source.length : lineEnd).trim()
    return { token, source: authored, kind: range.type, label: opaqueLabel(range.type, authored), standalone }
  })
  let protectedSource = source
  for (let index = selected.length - 1; index >= 0; index--) {
    const authored = opaque[index].source
    // A block attribute token stands alone: in 0.2 a heading or quote line directly below text continues it (U-001).
    const after = authored.endsWith('\n') ? '\n' : selected[index].block ? '\n' : ''
    protectedSource = protectedSource.slice(0, selected[index].start) + opaque[index].token + after + protectedSource.slice(selected[index].end)
  }
  return { source: protectedSource, opaque }
}

function restoreAdvanced(source: string, opaque: readonly OpaqueConstruct[]): string {
  for (const item of opaque) {
    if (item.kind === 'attributes') source = source.split(`${item.token}\n\n`).join(`${item.source}\n`)
    else if (item.source.endsWith('\n')) source = source.split(`${item.token}\n\n`).join(`${item.source}\n`)
    source = source.split(item.token).join(item.source)
  }
  return source
}

function semanticJson(source: string): string | null {
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clean)
    if (!value || typeof value !== 'object') return value
    const nodeType = 'type' in value ? value.type : undefined
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'pos' && key !== 'srcByteLength' && !(nodeType === 'thematic_break' && key === 'marker')).map(([key, child]) => [key, clean(child)]))
  }
  try { return JSON.stringify(clean(JSON.parse(encodeTree(parse(source))))) } catch { return null }
}

function diagnosticMessages(report: unknown): string[] {
  if (!report || typeof report !== 'object' || !('diagnostics' in report) || !Array.isArray(report.diagnostics)) return []
  return (report.diagnostics as unknown[]).map((item) => {
    if (typeof item === 'string') return item
    if (item && typeof item === 'object' && 'message' in item) return String(item.message)
    return JSON.stringify(item)
  })
}

function freshToken(base: string, ...texts: string[]): string {
  let token = base
  while (texts.some((text) => text.includes(token))) token += 'X'
  return token
}

/**
 * A bullet holding only a task box (`- [ ] `, what Enter leaves after a task) is a
 * plain item with text `[ ]` to the engine, which needs task content. Give it a
 * stand-in so it renders as a checkbox while the author is still filling it in.
 */
function renderWithPendingTasks(source: string): string {
  // Skip the extra parse unless some line could be one.
  if (!/^[ \t>]*[-*] [ \t]*\[[ xX_>?/!-]\][ \t]*$/m.test(source)) return renderCarve(source)
  const nodes = mappedNodes(source)
  const token = freshToken('CARVEPENDINGTASKX9F3A', source)
  const childrenOf = new Map<string, typeof nodes[number][]>()
  const itemsOf = new Map<string, typeof nodes[number][]>()
  for (const node of nodes) {
    if (node.type === 'list_item') {
      const list = /^(.*)\/children\/\d+$/.exec(node.path)?.[1]
      if (list) {
        const siblings = itemsOf.get(list) ?? []
        siblings.push(node)
        itemsOf.set(list, siblings)
      }
    }
    const child = /^(.*)\/children\/\d+$/.exec(node.path)
    if (!child) continue
    const siblings = childrenOf.get(child[1])
    if (siblings) siblings.push(node); else childrenOf.set(child[1], [node])
  }
  const at: number[] = []
  for (const node of nodes) {
    if (node.type !== 'list_item') continue
    const children = childrenOf.get(node.path) ?? []
    const content = children[0]
    if (content?.type !== 'paragraph' || content.start <= node.start || children.some((child) => child !== content && child.type !== 'list')) continue
    // A 0.2 paragraph range keeps the item's trailing blanks.
    const box = source.slice(content.start, content.end).replace(/[ \t]+$/, '')
    if (/^[-*] [ \t]*$/.test(source.slice(node.start, content.start)) && /^\[[ xX_>?/!-]\]$/.test(box)) {
      const list = /^(.*)\/children\/\d+$/.exec(node.path)?.[1]
      const siblings = list ? itemsOf.get(list) ?? [] : []
      // Promoting one pending item in a mixed list splits its HTML into two
      // lists. The round trip then inserts a blank line and locks visual mode.
      if (siblings.every((item) => /^[-*] [ \t]*\[[ xX_>?/!-]\]/.test(source.slice(item.start, item.end)))) at.push(content.start + box.length)
    }
  }
  if (!at.length) return renderCarve(source)
  let marked = source
  for (const offset of at.reverse()) marked = `${marked.slice(0, offset)} ${token}${marked.slice(offset)}`
  return renderCarve(marked).split(`aria-label="${token}"`).join('aria-label="Toggle task"').split(` ${token}`).join(' <br data-carve-placeholder>').split(token).join('')
}

interface HtmlConversion { value: string; report: { diagnostics: unknown[] } }

/** The HTML importer with raw HTML off, the 0.2 spelling of 0.1's safe mode. */
function htmlToCarve(html: string): HtmlConversion {
  const imported = importHtmlSource(html)
  return { value: imported.source, report: { diagnostics: imported.diagnostics } }
}

/** Like the engine's HTML importer, but an empty task item stays `- [ ] ` instead of a hard break. */
function visualHtmlToCarve(html: string): HtmlConversion {
  const token = freshToken('CARVEEMPTYTASKX9F3A', html)
  let found = false
  // Attribute values can hold `>` (`data-task-state=">"`), so tags are matched quote-aware.
  const attributes = String.raw`(?:[^>"']|"[^"]*"|'[^']*')*`
  const emptyTask = new RegExp(String.raw`(<li\b${attributes}>\s*<input\b${attributes}\btype="checkbox"${attributes}>)(?:\s|&nbsp;|<br\b${attributes}>)*(?=<\/li>|<ul\b|<ol\b)`, 'gi')
  const marked = html.replace(emptyTask, (_whole, open: string) => { found = true; return `${open} ${token}` })
  const converted = htmlToCarve(marked)
  return found ? { ...converted, value: converted.value.split(token).join('') } : converted
}

export function sourceToVisualDocument(source: string, extensions?: RenderSettings): VisualDocument {
  const { frontmatter, body } = splitFrontmatter(source)
  const protectedBody = protectAdvanced(body)
  // The engine renders task boxes disabled; a disabled box never fires `change`.
  // The gap after a task box is CSS here: a space before an empty item's `<br>` collapses,
  // so the caret would touch the box and the text jump right once typed.
  let html = renderWithPendingTasks(protectedBody.source).replace(/(<input type="checkbox"[^>]*?) disabled(?=[\s>])/g, '$1').replace(/(<li\b[^>]*>\s*<input type="checkbox"[^>]*>)[ \t]+/g, '$1')
  for (const [index, item] of protectedBody.opaque.entries()) {
    const island = `<carve-opaque class="carve-visual-opaque ${opaqueBlock(item) ? 'is-block' : 'is-inline'}" data-carve-opaque="${index}" contenteditable="false" role="button" tabindex="0" aria-label="Edit ${escapeHtml(item.kind.replace(/_/g, ' '))} construct" title="Double-click for live source editing; Enter for structured fields">${renderOpaqueConstruct(item, extensions)}</carve-opaque>`
    // Inside the engine's <p>, a block island's <pre>, <aside> or <table> makes the HTML parser close the paragraph and spill the content, which a save writes back as a second copy.
    if (opaqueBlock(item)) html = html.split(`<p>${item.token}</p>`).join(island.replace('<carve-opaque ', '<carve-opaque data-carve-paragraph="" '))
    html = html.split(item.token).join(island)
  }
  const converted = visualHtmlToCarve(normalizeVisualHtml(html, protectedBody.opaque))
  const beforeSemantics = semanticJson(body)
  const canonicalBody = restoreAdvanced(converted.value, protectedBody.opaque)
  const afterSemantics = semanticJson(canonicalBody)
  return {
    frontmatter,
    body,
    html,
    canonicalBody,
    canonicalizes: canonicalBody !== body,
    semanticLoss: beforeSemantics === null || afterSemantics === null || beforeSemantics !== afterSemantics,
    diagnostics: diagnosticMessages(converted.report),
    opaque: protectedBody.opaque,
  }
}

export function visualHtmlToSource(html: string, frontmatter = '', opaque: readonly OpaqueConstruct[] = []): { source: string; diagnostics: string[] } {
  const replacements = [...opaque]
  if (html.includes('data-wikilink') && typeof activeDocument !== 'undefined') {
    const container = createFragment().createDiv()
    container.append(parseTrustedHtml(html, activeDocument))
    for (const link of Array.from(container.querySelectorAll<HTMLAnchorElement>('a[data-wikilink]'))) {
      const target = link.dataset.wikilink
      if (!target || target.includes('\n')) continue
      // The wiki extension's label is plain text. Keep a rich link as a
      // normal Carve link so the visual editor does not discard its markup.
      if (link.children.length) continue
      const label = link.textContent ?? target
      const display = label === target ? '' : `|${escapeWikiText(label)}`
      const source = `:wiki[${escapeWikiTarget(target)}${display}]`
      const item = appendOpaqueConstruct(replacements, 'wikilink', source, html)
      link.replaceWith(activeDocument.createTextNode(item.item.token))
    }
    html = container.innerHTML
  }
  const cleanHtml = normalizeVisualHtml(html, replacements)
  const converted = visualHtmlToCarve(cleanHtml)
  return { source: `${frontmatter}${restoreAdvanced(converted.value, replacements)}`, diagnostics: diagnosticMessages(converted.report) }
}

/** Browser empty blocks represent spacing, not authored hard breaks. */
export function normalizeVisualHtml(html: string, opaque: readonly OpaqueConstruct[] = []): string {
  // An island lifted out of its paragraph gets the paragraph back, so the blank lines around the block survive.
  html = html.replace(/<carve-opaque\b([^>]*)>[\s\S]*?<\/carve-opaque>/gi, (whole, attributes: string) => {
    const index = /data-carve-opaque="(\d+)"/.exec(attributes)?.[1]
    const token = index === undefined ? undefined : opaque[Number(index)]?.token
    if (token === undefined) return index === undefined ? whole : ''
    return /data-carve-paragraph/.test(attributes) ? `<p>${token}</p>` : token
  })
  html = html.replace(/\sclass="([^"]*)"/gi, (whole, classes: string) => {
    // Visual decorations are UI state, so they must not become authored Carve attributes.
    const retained = classes.split(/\s+/).filter((name) => name && !['is-carve-selected', 'carve-task-item', 'carve-task-done', 'carve-quote-figure'].includes(name))
    return retained.length ? ` class="${retained.join(' ')}"` : ''
  })
  return html
    .replace(/<section(?:\s[^>]*)?>/gi, '')
    .replace(/<\/section\s*>/gi, '')
    .replace(/<br\s+data-carve-placeholder(?:="")?\s*\/?\s*>/gi, '')
    .replace(/<(p|div)(?:\s[^>]*)?>\s*(?:<br(?:\s[^>]*)?\/?\s*>\s*)*<\/\1>/gi, '')
}
