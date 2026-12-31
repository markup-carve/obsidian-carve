import { parse, type DocumentNode } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'

interface Container { quote: boolean; from: number; to: number; content: number; column: number }
/** A wrapped line's container lead: `prefix` repeats it on the lines below, `length` counts its characters. */
interface Lead { prefix: string; length: number; opened: boolean; lazy: boolean }
export interface FencePlan { edits: Array<{ from: number; to: number; insert: string }>; from: number; to: number }

const ITEMS = new Set(['list_item', 'definition_description', 'footnote'])

/** Quotes and items in document order, outermost first, and the lines that hold text; line numbers are 0-based. */
function layout(source: string): { all: Container[]; written: Set<number> } {
  let document: DocumentNode
  try { document = parse(source, { positions: true }) } catch { return { all: [], written: new Set() } }
  const offset = byteToUtf16(source)
  const all: Container[] = []
  const written = new Set<number>()
  type Node = { type?: string; pos?: { startLine: number; endLine: number; startOffset: number }; children?: Node[] }
  const visit = (node: Node): void => {
    const start = offset(node.pos?.startOffset ?? 0)
    if (node.pos && (node.type === 'block_quote' || ITEMS.has(node.type ?? ''))) all.push({
      quote: node.type === 'block_quote', from: node.pos.startLine - 1, to: node.pos.endLine - 1,
      content: offset(node.children?.[0]?.pos?.startOffset ?? node.pos.startOffset),
      column: columns(source.slice(source.lastIndexOf('\n', start - 1) + 1, start)),
    })
    if (node.pos && !node.children && !node.type?.endsWith('_break')) for (let line = node.pos.startLine - 1; line < node.pos.endLine; line++) written.add(line)
    for (const child of node.children ?? []) visit(child)
  }
  visit(document)
  return { all, written }
}

function columns(text: string): number {
  let column = 0
  for (const char of text) column += char === '\t' ? 4 - column % 4 : 1
  return column
}

/** The whitespace at the start of `text`, up to `width` columns past `before`. */
function indentOf(text: string, before: string, width: number): string {
  const start = columns(before)
  let end = 0
  for (let column = start; column < start + width && (text[end] === ' ' || text[end] === '\t'); end++) column += text[end] === '\t' ? 4 - column % 4 : 1
  return text.slice(0, end)
}

/** The markers of `chain` on one line; an item that began on an earlier line leaves only indentation, which is not read here. */
function markers(chain: readonly Container[], text: string, line: number, lineFrom: number): Lead {
  let prefix = '', length = 0, opened = false, lazy = false, column = -1
  for (const container of chain) {
    if (container.quote) {
      const found = /^([ \t]*>)(?: |$)/.exec(text.slice(length))
      // Without its marker, or with one left of the item around it, the line only continues the quote's paragraph.
      const marker = found && (opened || columns(text.slice(0, length) + found[1]) - 1 > column) ? found : null
      if (!marker) lazy = true
      prefix += marker ? `${marker[1]} ` : '> '
      length += marker?.[0].length ?? 0
      opened = false
      column = -1
    } else if (container.from === line) {
      const end = container.content - lineFrom
      const own = text.slice(length, end)
      // An item nested on this line is placed by its real column; only the last one may drop attributes and a task box.
      prefix += (container === chain[chain.length - 1] ? own.replace(/\{[^}]*\}/, '').replace(/ \[.\] +$/, ' ') : own).replace(/[^ \t]/g, ' ')
      length = end
      opened = true
    } else {
      opened = false
      column = container.column
    }
  }
  return { prefix, length, opened, lazy }
}

/**
 * Wraps the selection inside the innermost quote or item that holds all its
 * lines. An item the selection starts or ends in is wrapped whole. Outside any
 * container, it returns only the range to wrap.
 */
export function containerFence(source: string, from: number, to: number, fenceFor: (text: string) => { open: string; close: string }): FencePlan | { from: number; to: number } {
  const starts = [0]
  for (let at = source.indexOf('\n'); at !== -1; at = source.indexOf('\n', at + 1)) starts.push(at + 1)
  const lineAt = (offset: number): number => { let low = 0, high = starts.length - 1; while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= offset) low = middle; else high = middle - 1 } return low }
  const lineEnd = (line: number): number => (starts[line + 1] ?? source.length + 1) - 1
  const textOf = (line: number): string => source.slice(starts[line], lineEnd(line))
  let first = lineAt(from)
  let last = lineAt(to)
  // A selection ending at the start of a line does not take that line.
  if (last > first && to === starts[last]) last--
  // A marker with nothing after it is text, so an empty line is read as if something were typed there.
  const bare = from === to && to > starts[first] && !source.slice(to, lineEnd(first)).trim()
  const { all, written } = layout(bare ? `${source.slice(0, to)}${source[to - 1] === '>' ? ' ' : ''}x${source.slice(to)}` : source)
  const blank = (line: number): boolean => !written.has(line) && /^[ \t>]*$/.test(textOf(line))
  const covering = (line: number): Container[] => all.filter((item) => item.from <= line && item.to >= line)
  // Nor does one that ends in the line's markers or indentation.
  while (last > first && !blank(last)) {
    const around = covering(last), text = textOf(last)
    const { length } = markers(around, text, last, starts[last])
    if (!around.length || to > starts[last] + length + indentOf(text.slice(length), '', Infinity).length) break
    last--
    to = lineEnd(last)
  }
  let filled = last
  while (filled > first && blank(filled)) filled--
  const chain = all.filter((item) => item.from <= first && item.to >= filled)
  // Of a quote the selection leaves whole lines are taken; an item whole, or the rest of it would lose its marker.
  const cut = (line: number): Container[] => covering(line).filter((item) => !chain.includes(item))
  const opening = cut(first), closing = cut(last)
  if (opening.length) { first = opening.find((item) => !item.quote)?.from ?? first; from = starts[first] }
  if (closing.length) { last = closing.find((item) => !item.quote)?.to ?? last; to = Math.max(to, lineEnd(last)) }
  if (!chain.length) return { from, to }

  const lead = markers(chain, textOf(first), first, starts[first])
  const inner = chain[chain.length - 1]
  // The least indentation of the text below the markers, which the fence lines keep.
  let shared = Infinity
  for (let line = lead.opened ? first + 1 : first; line <= last; line++) {
    const text = textOf(line), own = markers(chain, text, line, starts[line])
    if (first !== last && (blank(line) || !text.slice(own.length).trim())) continue
    shared = Math.min(shared, columns(own.prefix + indentOf(text.slice(own.length), own.prefix, Infinity)) - columns(own.prefix))
  }
  const afterQuote = (text: string): number => columns(text) - columns(/^(?:.*> )?/.exec(text)![0])
  if (lead.opened) {
    // Behind a marker with attributes or a task box the text below may stand anywhere from two columns on.
    const text = lead.prefix + ' '.repeat(Math.max(0, columns(textOf(first).slice(0, lead.length)) - columns(lead.prefix)))
    if (shared < Infinity) lead.prefix = text.slice(0, Math.max(lead.prefix.length, text.length - Math.max(0, afterQuote(text) - shared)))
  } else {
    const indent = indentOf(textOf(first).slice(lead.length), lead.prefix, shared)
    lead.prefix += indent
    lead.length += indent.length
    // A lazy line stands outside its container, where a fence would end it.
    if (lead.lazy || !inner.quote && columns(lead.prefix) <= inner.column) {
      lead.prefix = markers(chain, textOf(inner.from), inner.from, starts[inner.from]).prefix
      const indent = indentOf(textOf(first).slice(lead.length), lead.prefix.slice(0, -afterQuote(lead.prefix) || undefined), afterQuote(lead.prefix))
      lead.length += indent.length
      // A tab that reaches past the fence's column moves the fence.
      lead.prefix += ' '.repeat(Math.max(0, columns(indent) - afterQuote(lead.prefix)))
    }
  }
  const { prefix } = lead
  const width = afterQuote(prefix)
  const begin = starts[first] + lead.length
  if (opening.length || !source.slice(begin, from).trim()) from = begin
  // Behind a marker the engine drops indentation up to the fence's own column.
  const drops = lead.opened && from === begin ? Math.max(width, columns(source.slice(starts[first], begin)) - columns(prefix) + width) : width
  // Blank lines after the container stay outside.
  while (last > first && blank(last) && markers(chain, textOf(last), last, starts[last]).lazy) last--
  to = Math.min(Math.max(to, from), lineEnd(last))

  const edits: FencePlan['edits'] = []
  const { open, close } = fenceFor(source.slice(from, to))
  if (from > begin) edits.push({ from, to: from, insert: `\n${prefix}${open}\n${prefix}` })
  else if (source.slice(starts[first], begin) === prefix || chain.some((item) => !item.quote && item.from === first)) edits.push({ from, to: from, insert: `${source[from - 1] === '>' ? ' ' : ''}${open}\n${prefix}` })
  else edits.push({ from: starts[first], to: begin, insert: `${prefix}${open}\n${prefix}` })
  for (let line = first + 1; line <= last; line++) {
    const text = textOf(line)
    const own = markers(chain, text, line, starts[line])
    if (!text.slice(own.length).trim() || blank(line) && own.lazy) {
      if (own.lazy) edits.push({ from: starts[line], to: lineEnd(line), insert: prefix.trimEnd() })
      continue
    }
    const indent = indentOf(text.slice(own.length), own.prefix, drops)
    const found = columns(own.prefix + indent) - columns(own.prefix)
    // Only a line left of the fence, or a tab across its column, is written anew.
    if (own.lazy || found < width || found > drops) edits.push({ from: starts[line], to: starts[line] + own.length + indent.length, insert: prefix + ' '.repeat(Math.max(0, found - width)) })
  }
  edits.push({ from: to, to, insert: `\n${prefix}${close}${source.slice(to, lineEnd(last)).trim() ? `\n${prefix}` : ''}` })
  return { edits, from, to }
}
