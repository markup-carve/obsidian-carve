import { NODE_TYPES, parse as parseCarve, type DocumentNode, type FrontmatterNode, type Inline, type Node } from '@markup-carve/carve'
import { parse as parseYaml } from 'yaml'
import { parse as parseToml } from 'smol-toml'
import { WIKI_EXTENSIONS, insideRanges, legacyWikiDestinations, wikilinkMatches } from './render.js'
import { headingNodes, mappedNodes } from './engine.js'
import { byteToUtf16 } from './engine.js'
import { countReviewMarks } from './review.js'
import { inlineText as visibleText, tasksFromDocument, type CarveTask } from './tasks.js'

/** `oldText` is how link completion spelled the heading before 0.2.8, without the smart punctuation; set only where that differs. */
export interface CarveHeading { level: number; text: string; line: number; id?: string; oldText?: string }
export interface CarveBlock { id: string; line: number; start: number; end: number; label: string; type: string }
/** `offset` is the UTF-16 offset of the link, a CRLF counting as one character as in the editor; `line` is its 1-based line. */
export interface CarveLink { target: string; label: string; embed: boolean; line: number; offset: number }
export interface CarveMetadata {
  headings: CarveHeading[]
  blocks: CarveBlock[]
  links: CarveLink[]
  references: string[]
  includes: string[]
  tags: string[]
  properties: Record<string, unknown>
}
/** What the vault index keeps per note on top of the view's metadata. */
export interface VaultMetadata extends CarveMetadata {
  tasks: CarveTask[]
  /** Open CriticMarkup changes and comments; a reply counts with its change. */
  reviewMarks: number
}

const inlineText = (nodes: readonly unknown[], smart = true): string => (nodes as Inline[]).map((node) => {
  if (node.type === 'tag' || node.type === 'mention' || (node.type === 'inline_extension' && node.name === 'carve.wiki')) return visibleText([node])
  if (node.type === 'smart_punctuation') return smart ? node.glyph : ''
  if ('value' in node && typeof node.value === 'string') return node.value
  if ('content' in node && typeof node.content === 'string') return node.content
  if ('children' in node && Array.isArray(node.children)) return inlineText(node.children, smart)
  return ''
}).join('')

/**
 * Headings in document order.
 *
 * Taken from the tree rather than the source so an expanded document reports
 * the headings its children contributed. The reading view numbers the rendered
 * headings by the same walk, so its outline takes this list from the tree it
 * renders.
 */
export function headingsFromDocument(document: DocumentNode): CarveHeading[] { return headingNodes(document).map(headingOf) }

/** The headings an include can select, by the engine's rule: none in a footnote, a caption or an extension's slots, and none without an id. */
export function selectableHeadings(document: DocumentNode): CarveHeading[] {
  return headingNodes(document, (node) => {
    const { type, children } = node as { type?: string; children?: unknown[] }
    return type === 'footnote' || type === 'caption' ? [] : children ?? []
  }).map(headingOf).filter((heading) => heading.id !== undefined)
}

function headingOf(node: ReturnType<typeof headingNodes>[number]): CarveHeading {
  const id = node.attrs?.id ?? node.generatedId
  const text = inlineText(node.children), oldText = inlineText(node.children, false)
  return { level: node.level, text, line: node.pos?.startLine ?? 1, ...(id !== undefined ? { id } : {}), ...(oldText !== text ? { oldText } : {}) }
}

/** Authored ids on blocks, including blocks inside containers. */
export function blocksFromDocument(document: DocumentNode, source = ''): CarveBlock[] {
  const blocks: CarveBlock[] = []
  const offset = source ? byteToUtf16(source) : (value: number): number => value
  const visit = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      if ((NODE_TYPES.block.includes(node.type) || node.type === 'list_item') && node.attrs?.id && node.pos) blocks.push({
        id: node.attrs.id, line: node.pos.startLine, start: offset(node.pos.startOffset),
        end: offset(node.pos.endOffset), label: inlineText('children' in node && Array.isArray(node.children) ? node.children : []).trim(), type: node.type,
      })
      if ('children' in node && Array.isArray(node.children)) visit(node.children)
    }
  }
  visit(document.children)
  return blocks
}

/** `text` with the quote marks of every locale written straight, for comparing. */
export function straightQuotes(text: string): string { return text.replace(/‹\u00a0?|\u00a0?›|[‘’‚『』]/g, "'").replace(/«\u00a0?|\u00a0?»|[“”„「」]/g, '"') }

/** The heading a link names by its text: spelled the same first, then with either quote style, then as before 0.2.8. */
export function headingByText<T extends { text: string; oldText?: string }>(headings: readonly T[], name: string): T | undefined {
  const wanted = straightQuotes(name)
  return headings.find((item) => item.text === name) ?? headings.find((item) => straightQuotes(item.text) === wanted)
    ?? headings.find((item) => item.oldText === name)
}

/** `headingByText` for many names: it reads the headings once. */
export function headingsByText<T extends { text: string; oldText?: string }>(headings: readonly T[]): (name: string) => T | undefined {
  // Reversed, since the first heading of a spelling wins.
  const last = [...headings].reverse()
  const spelled = new Map(last.map((item) => [item.text, item]))
  const straight = new Map(last.map((item) => [straightQuotes(item.text), item]))
  const old = new Map(last.filter((item) => item.oldText !== undefined).map((item) => [item.oldText, item]))
  return (name) => spelled.get(name) ?? straight.get(straightQuotes(name)) ?? old.get(name)
}

export function headingIdFromSource(source: string, heading: string): string | null { return headingIdIn(parseCarve(source, { positions: true, extensions: WIKI_EXTENSIONS }), heading) }

/** The id of the heading or block that `heading` names by id or text. */
export function headingIdIn(document: DocumentNode, heading: string): string | null {
  const headings = selectableHeadings(document)
  const found = headings.find((item) => item.id === heading)
  if (found?.id) return found.id
  const authored = (nodes: readonly Node[]): string | null => {
    for (const node of nodes) {
      if (NODE_TYPES.block.includes(node.type) && node.attrs?.id === heading) return heading
      if ('children' in node && Array.isArray(node.children)) {
        const id = authored(node.children)
        if (id) return id
      }
    }
    return null
  }
  return authored(document.children) ?? headingByText(headings, heading)?.id ?? null
}

/** `linked` says a tag sits in a legacy wiki destination, where `#frag` is the link's fragment. */
function collectTags(node: unknown, tags: string[], linked: (at: number) => boolean): void {
  if (node === null || typeof node !== 'object') return
  const record = node as { type?: unknown; name?: unknown; pos?: { startOffset?: number } }
  if (record.type === 'tag' && typeof record.name === 'string' && record.name !== '' && !tags.includes(record.name) && !(record.pos?.startOffset !== undefined && linked(record.pos.startOffset))) tags.push(record.name)
  for (const [key, value] of Object.entries(record)) {
    if (key === 'pos') continue
    if (Array.isArray(value)) for (const child of value) collectTags(child, tags, linked)
    else if (value !== null && typeof value === 'object') collectTags(value, tags, linked)
  }
}

/** Local link destinations, without `?query` or `#fragment`; URLs and same-note links stay out. Include paths are kept as written. */
function collectReferences(source: string, document: DocumentNode): { references: string[]; includes: string[] } {
  const references: string[] = [], includes: string[] = []
  if (!source.includes('{{') && !source.includes('](') && !source.includes(']:')) return { references, includes }
  for (const { type, node } of mappedNodes(source, document)) {
    if (type === 'include') { if (typeof node.path === 'string' && node.path) includes.push(node.path); continue }
    // A reference link carries its definition's destination, so an unused definition adds nothing.
    const raw = type === 'link' ? node.href : undefined
    if (typeof raw !== 'string') continue
    const destination = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw
    const path = destination.split(/[?#]/, 1)[0] ?? ''
    if (path && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) references.push(path)
  }
  return { references, includes }
}

/** Tags and wikilinks come from the tree, so neither is indexed from code, comments or front matter. */
export function extractMetadata(source: string): CarveMetadata { return metadataOf(source, parseCarve(source, { positions: true, extensions: WIKI_EXTENSIONS })) }

/**
 * The index's entry: tasks and review marks are read only here, so a render does not pay for them.
 * Marks are counted on the review panel's own parse, so both agree on a mark inside a wiki label.
 */
export function extractVaultMetadata(source: string): VaultMetadata {
  const document = parseCarve(source, { positions: true, extensions: WIKI_EXTENSIONS })
  return { ...metadataOf(source, document), tasks: documentTasks(source, document), reviewMarks: countReviewMarks(source) }
}

/** Only the tasks, for finding one again without the cost of the full metadata. */
export function extractTasks(source: string): CarveTask[] { return documentTasks(source, parseCarve(source, { positions: true, extensions: WIKI_EXTENSIONS })) }

const documentTasks = (source: string, document: DocumentNode): CarveTask[] => tasksFromDocument(document, source, source.includes('[[') ? legacyWikiDestinations(wikilinkMatches(source, document)) : [])

function metadataOf(source: string, document: DocumentNode): CarveMetadata {
  const headings = headingsFromDocument(document)
  const blocks = blocksFromDocument(document, source)
  const links: CarveLink[] = []
  const matches = wikilinkMatches(source, document)
  // Matches come in document order, so one forward scan counts the line breaks before each.
  let line = 1, crlf = 0, next = source.indexOf('\n')
  for (const match of matches) {
    while (next !== -1 && next < match.start) { line++; if (source[next - 1] === '\r') crlf++; next = source.indexOf('\n', next + 1) }
    const target = match.target.trim()
    if (target) links.push({ target, label: match.alias.trim() || target, embed: match.embed, line, offset: match.start - crlf })
  }
  return { headings, blocks, links, ...collectReferences(source, document), ...tagsAndProperties(source, document, matches) }
}

/** The note's tags (not a legacy wiki link's `#frag`) and its parsed frontmatter, without the per-link work of full metadata. */
export function tagsAndProperties(source: string, document: DocumentNode, matches = wikilinkMatches(source, document)): Pick<CarveMetadata, 'tags' | 'properties'> {
  const tags: string[] = []
  const destinations = legacyWikiDestinations(matches)
  const toUtf16 = byteToUtf16(source)
  const linked = insideRanges(destinations)
  collectTags(document.children, tags, (at) => destinations.length > 0 && linked(toUtf16(at)))
  let properties: Record<string, unknown> = {}
  const frontmatter = frontmatterOf(document)
  if (frontmatter) {
    try {
      const parsed: unknown = frontmatter.format === 'yaml' ? parseYaml(frontmatter.value)
        : frontmatter.format === 'toml' ? parseToml(frontmatter.value)
          : frontmatter.format === 'json' ? JSON.parse(frontmatter.value || '{}') : null
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) properties = parsed as Record<string, unknown>
      else properties = { format: frontmatter.format, raw: frontmatter.value }
    } catch { properties = { format: frontmatter.format, raw: frontmatter.value, parseError: true } }
  }
  return { tags, properties }
}

export function withCrvExtension(target: string): string {
  const hash = target.indexOf('#')
  const path = hash === -1 ? target : target.slice(0, hash)
  const fragment = hash === -1 ? '' : target.slice(hash)
  return `${/\.[a-z0-9]+$/i.test(path) ? path : `${path}.crv`}${fragment}`
}

/** Front matter is the document's first child in 0.2 (C2-A), not a document field. */
export function frontmatterOf(document: DocumentNode): FrontmatterNode | undefined {
  const first = document.children[0]
  return first?.type === 'frontmatter' ? first : undefined
}
