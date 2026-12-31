import { parse, type Block, type DocumentNode } from '@markup-carve/carve'
import { wikilinks } from '@markup-carve/carve/extensions'

/**
 * Translate a UTF-8 byte offset into a UTF-16 one.
 *
 * Carve 0.2 positions count UTF-8 BYTES (C2-A-027); every offset on this side
 * - a CodeMirror selection head, a `String.prototype.slice` - counts UTF-16
 * units. An ASCII-only source cannot differ, so the walk is skipped.
 */
export function byteToUtf16(source: string): (offset: number) => number {
  // eslint-disable-next-line no-control-regex -- The ASCII fast path intentionally checks outside the byte range.
  if (!/[^\u0000-\u007f]/.test(source)) return (offset) => Math.min(Math.max(offset, 0), source.length)
  const units: number[] = []
  for (let index = 0; index < source.length;) {
    const code = source.codePointAt(index) as number
    const bytes = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    for (let byte = 0; byte < bytes; byte++) units.push(index)
    index += code > 0xffff ? 2 : 1
  }
  units.push(source.length)
  return (offset) => units[Math.min(Math.max(offset, 0), units.length - 1)]
}

/**
 * One node of the tree with its source range in UTF-16 units: the shape the
 * 0.1 editor session handed out, rebuilt from a positioned 0.2 parse (0.2 has
 * no incremental session; `UPGRADING.md` "parse again").
 *
 * `path` is the node's RFC 6901 pointer, so a list item is `/children/1/children/0`.
 * `tokens` holds the `{...}` attributes the editor surfaces still read: the
 * trailing one of an inline node, and the attribute lines of a block (`block`).
 */
export interface MappedToken { role: 'attribute'; start: number; end: number; block?: true }
export interface MappedNode { path: string; type: string; start: number; end: number; tokens: MappedToken[]; node: Record<string, unknown> }

/** The positioned tree of `source`, every node flattened in document order. */
export function mappedNodes(source: string, document?: DocumentNode): MappedNode[] {
  const tree = document ?? parse(source, { positions: true, extensions: wikilinks().extensions })
  const toUtf16 = byteToUtf16(source)
  const nodes: MappedNode[] = []
  const walk = (value: unknown, path: string): void => {
    if (value === null || typeof value !== 'object') return
    const record = value as Record<string, unknown> & { type?: unknown; pos?: { startOffset?: number; endOffset?: number; file?: string } }
    const pos = record.pos
    if (typeof record.type === 'string' && record.type !== 'document' && pos?.startOffset !== undefined && pos.endOffset !== undefined && pos.file === undefined) {
      const start = toUtf16(pos.startOffset)
      const end = toUtf16(pos.endOffset)
      nodes.push({ path, type: record.type, start, end, tokens: attributeTokens(source, record, start, end, toUtf16), node: record })
    }
    for (const [key, child] of Object.entries(record)) {
      if (key === 'pos' || key === 'attrs' || key === 'data') continue
      if (Array.isArray(child)) child.forEach((item, index) => walk(item, `${path}/${key}/${index}`))
      else if (child !== null && typeof child === 'object' && typeof (child as { type?: unknown }).type === 'string') walk(child, `${path}/${key}`)
    }
  }
  walk(tree, '')
  return nodes
}

// An inline node's range covers its trailing `{...}` attribute; a block's range
// starts at its attribute lines, one token per line.
function attributeTokens(source: string, record: Record<string, unknown>, start: number, end: number, toUtf16: (offset: number) => number): MappedToken[] {
  if (record.attrs === undefined || end <= start) return []
  if (source[start] === '{') {
    const blockTokens = blockAttributeTokens(source, record, start, end, toUtf16)
    if (blockTokens.length) return blockTokens
  }
  if (source[end - 1] !== '}') return []
  const open = source.lastIndexOf('{', end - 1)
  if (open <= start) return []
  return [{ role: 'attribute', start: open, end }]
}

const ATTRIBUTE_LINE = /^\{[^\n]*\}[ \t]*$/

// The byte map is built once per document: rebuilding it per attributed node made long notes quadratic.
function blockAttributeTokens(source: string, record: Record<string, unknown>, start: number, end: number, toUtf16: (offset: number) => number): MappedToken[] {
  const column = start - (source.lastIndexOf('\n', start - 1) + 1)
  const childStarts = Object.values(record).flatMap((value): unknown[] => Array.isArray(value) ? value as unknown[] : [value])
    .map((child: unknown) => child && typeof child === 'object' && 'pos' in child ? (child.pos as { startOffset?: number } | undefined)?.startOffset : undefined)
    .filter((offset): offset is number => offset !== undefined)
  const contentStart = childStarts.length ? Math.min(...childStarts.map(toUtf16)) : end
  const tokens: MappedToken[] = []
  for (let at = start; at < end && at < contentStart;) {
    const lineEnd = source.indexOf('\n', at)
    if (lineEnd < 0 || lineEnd >= end) break
    const text = source.slice(at, lineEnd)
    if (!ATTRIBUTE_LINE.test(text)) break
    tokens.push({ role: 'attribute', start: at, end: at + text.trimEnd().length, block: true })
    at = Math.min(lineEnd + 1 + column, end)
  }
  return tokens
}

type Attributed = { attrs?: { keyValues?: [string, string][] } }

/** Drops written attributes with one of `names`, in any case, from the whole tree: what the plugin stamps is not a note's to claim, and the engine refuses a name twice. */
export function dropAttributes(value: unknown, names: readonly string[]): void {
  if (value === null || typeof value !== 'object') return
  if (!Array.isArray(value)) {
    const { attrs } = value as Attributed
    if (attrs?.keyValues) {
      attrs.keyValues = attrs.keyValues.filter(([key]) => !names.includes(key.toLowerCase()))
      // A 0.2 tree refuses an empty pair list and empty attrs (C2-A-032).
      if (!attrs.keyValues.length) delete attrs.keyValues
      if (!Object.keys(attrs).length) delete (value as Attributed).attrs
    }
  }
  for (const child of Object.values(value)) dropAttributes(child, names)
}

/** The nodes right below `node` that a render shows, in reading order: an extension shows its slots, and its fallback only repeats them. */
export function shownNodes(node: object): unknown[] {
  return Object.entries(node).flatMap(([key, value]: [string, unknown]): unknown[] => {
    if (key === 'fallback' || key === 'attrs' || key === 'pos') return []
    if (Array.isArray(value)) return value
    if (value === null || typeof value !== 'object') return []
    return key === 'slots' ? Object.values(value).flat() : 'type' in value ? [value] : []
  })
}

type Heading = Extract<Block, { type: 'heading' }>

/** Every heading in reading order; `below` can narrow which nodes count. */
export function headingNodes(document: DocumentNode, below: (node: object) => readonly unknown[] = shownNodes): Heading[] {
  const found: Heading[] = []
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return
    if ((value as { type?: string }).type === 'heading') found.push(value as Heading)
    else for (const child of below(value)) visit(child)
  }
  visit(document)
  return found
}
