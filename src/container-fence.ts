import { parse, type DocumentNode } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'

interface Container { quote: boolean; from: number; to: number; content: number; column: number }
/** A wrapped line's container lead: `prefix` repeats it on the lines below, `length` counts its characters. */
interface Lead { prefix: string; length: number; opened: boolean; lazy: boolean }
export interface FencePlan { edits: Array<{ from: number; to: number; insert: string }>; from: number; to: number }

const ITEMS = new Set(['list_item', 'definition_description', 'footnote'])
const TASK_BOX = /^\[[ xX_>?/!-]\] +/

/** Quotes and items in document order, outermost first, with 0-based line numbers. */
function containers(source: string): Container[] {
  let document: DocumentNode
  try { document = parse(source, { positions: true }) } catch { return [] }
  const offset = byteToUtf16(source)
  const found: Container[] = []
  type Node = { type?: string; pos?: { startLine: number; endLine: number; startOffset: number }; children?: Node[] }
  const visit = (node: Node): void => {
    const start = offset(node.pos?.startOffset ?? 0)
    if (node.pos && (node.type === 'block_quote' || ITEMS.has(node.type ?? ''))) found.push({
      quote: node.type === 'block_quote', from: node.pos.startLine - 1, to: node.pos.endLine - 1,
      content: offset(node.children?.[0]?.pos?.startOffset ?? node.pos.startOffset),
      column: columns(source.slice(source.lastIndexOf('\n', start - 1) + 1, start)),
    })
    for (const child of node.children ?? []) visit(child)
  }
  visit(document)
  return found
}

function columns(text: string): number {
  let column = 0
  for (const char of text) column += char === '\t' ? 4 - column % 4 : 1
  return column
}

/** The whitespace at the start of `text`, up to `width` columns past `before`. */
function indentOf(text: string, before: string, width: number): string {
  let end = 0
  while (/[ \t]/.test(text[end] ?? '') && columns(before + text.slice(0, end)) < columns(before) + width) end++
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
 * lines. Outside any, it returns only the range to wrap, which takes whole
 * lines where the selection starts or ends inside an item.
 */
export function containerFence(source: string, from: number, to: number, fenceFor: (text: string) => { open: string; close: string }): FencePlan | { from: number; to: number } {
  const starts = [0]
  for (let at = source.indexOf('\n'); at !== -1; at = source.indexOf('\n', at + 1)) starts.push(at + 1)
  const lineAt = (offset: number): number => { let low = 0, high = starts.length - 1; while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= offset) low = middle; else high = middle - 1 } return low }
  const lineEnd = (line: number): number => (starts[line + 1] ?? source.length + 1) - 1
  const textOf = (line: number): string => source.slice(starts[line], lineEnd(line))
  const blank = (line: number): boolean => /^[ \t>]*$/.test(textOf(line))

  const first = lineAt(from)
  let last = lineAt(to)
  // A selection ending at the start of a line does not take that line.
  if (last > first && to === starts[last]) last--
  // A marker with nothing after it is text, so an empty line is read as if something were typed there.
  const bare = from === to && to > starts[first] && !source.slice(to, lineEnd(first)).trim()
  const all = containers(bare ? `${source.slice(0, to)}${source[to - 1] === '>' ? ' ' : ''}x${source.slice(to)}` : source)
  let filled = last
  while (filled > first && blank(filled)) filled--
  const chain = all.filter((item) => item.from <= first && item.to >= filled)
  const cut = (line: number): boolean => all.some((item) => item.from <= line && item.to >= line && !chain.includes(item))
  if (!chain.length) return { from: cut(first) ? starts[first] : from, to: cut(last) ? Math.max(to, lineEnd(last)) : to }

  const lead = markers(chain, textOf(first), first, starts[first])
  const inner = chain[chain.length - 1]
  if (lead.opened) lead.length += TASK_BOX.exec(textOf(first).slice(lead.length))?.[0].length ?? 0
  else {
    let shared = Infinity
    for (let line = first; line <= last; line++) if (!blank(line) || first === last) {
      const own = markers(chain, textOf(line), line, starts[line])
      shared = Math.min(shared, columns(own.prefix + indentOf(textOf(line).slice(own.length), own.prefix, Infinity)) - columns(own.prefix))
    }
    const indent = indentOf(textOf(first).slice(lead.length), lead.prefix, shared)
    lead.prefix += indent
    lead.length += indent.length
    // A lazy line stands outside its container, where a fence would end it.
    if (lead.lazy || !inner.quote && columns(lead.prefix) <= inner.column) lead.prefix = markers(chain, textOf(inner.from), inner.from, starts[inner.from]).prefix
  }
  const { prefix } = lead
  const width = columns(prefix) - columns(/^(?:.*> )?/.exec(prefix)![0])
  /** Where a later line's text starts, and what its lead becomes. */
  const laterLead = (line: number): { length: number; insert: string } => {
    const text = textOf(line), own = markers(chain, text, line, starts[line])
    const indent = indentOf(text.slice(own.length), own.prefix, width)
    const over = columns(own.prefix + indent) - columns(own.prefix) - width
    return { length: own.length + indent.length, insert: prefix + ' '.repeat(Math.max(0, over)) }
  }

  const begin = starts[first] + lead.length
  if (cut(first) || !source.slice(begin, from).trim()) from = begin
  // A selection that ends in a line's lead does not take that line, nor blank lines after the container.
  while (last > first && (to <= starts[last] + laterLead(last).length || blank(last) && markers(chain, textOf(last), last, starts[last]).lazy)) last--
  to = cut(last) ? lineEnd(last) : Math.min(Math.max(to, from), lineEnd(last))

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
    const { length, insert } = laterLead(line)
    if (text.slice(0, length) !== insert) edits.push({ from: starts[line], to: starts[line] + length, insert })
  }
  edits.push({ from: to, to, insert: `\n${prefix}${close}${source.slice(to, lineEnd(last)).trim() ? `\n${prefix}` : ''}` })
  return { edits, from, to }
}
