import { parse, type DocumentNode } from '@markup-carve/carve'
import { mappedNodes } from './engine.js'

export interface ReviewEdit { from: number; to: number; insert: string }
export interface ReviewReply { from: number; to: number; text: string; author?: string; datetime?: string }
export interface ReviewItem { kind: 'insert' | 'delete' | 'replace' | 'comment'; from: number; to: number; old?: string; new?: string; author?: string; datetime?: string; /** A replacement's deletion side, when its metadata differs from the insertion's. */ deleted?: { author?: string; datetime?: string }; replies: ReviewReply[]; anchor?: string; markTo: number }
type Node = ReturnType<typeof mappedNodes>[number]

function metadata(node: Node): { author?: string; datetime?: string } {
  const pairs = (node.node.attrs as { keyValues?: [string, string][] } | undefined)?.keyValues ?? []
  return Object.fromEntries(pairs.filter(([key]) => key === 'author' || key === 'datetime'))
}
function content(source: string, node: Node): string {
  const close = node.type === 'critic_comment' ? '#}' : node.type === 'highlight' ? '=}' : node.type === 'insert' ? '+}' : '-}'
  const tokenStart = node.tokens[0]?.start ?? node.end
  const bodyEnd = source.lastIndexOf(close, tokenStart - 1)
  return source.slice(node.start + 2, bodyEnd)
}
export function collectReviewItems(source: string, document: DocumentNode = parse(source, { positions: true })): ReviewItem[] {
  const nodes = mappedNodes(source, document).filter((node) => ['insert', 'delete', 'highlight', 'critic_comment'].includes(node.type)).sort((a, b) => a.start - b.start)
  const items: ReviewItem[] = []
  // The latest item ending at each offset, so a reply finds the change it follows without scanning back.
  const byEnd = new Map<number, ReviewItem>()
  const push = (item: ReviewItem): void => { items.push(item); byEnd.set(item.to, item) }
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (node.type === 'highlight') continue
    if (node.type === 'critic_comment') {
      // Match by end offset: with nesting, the change ending here can be an outer one collected before the inner.
      const previous = byEnd.get(node.start)
      if (previous && !(nodes[i - 1]?.type === 'highlight' && nodes[i - 1].end === node.start)) {
        previous.replies.push({ from: node.start, to: node.end, text: content(source, node), ...metadata(node) })
        if (byEnd.get(previous.to) === previous) byEnd.delete(previous.to)
        previous.to = node.end; byEnd.set(previous.to, previous)
      } else {
        const anchor = nodes[i - 1]?.type === 'highlight' && nodes[i - 1].end === node.start ? nodes[i - 1] : undefined
        push({ kind: 'comment', from: anchor?.start ?? node.start, to: node.end, markTo: node.end, anchor: anchor ? content(source, anchor) : undefined, new: content(source, node), ...metadata(node), replies: [] })
      }
      continue
    }
    if (node.type === 'delete' && nodes[i + 1]?.type === 'insert' && nodes[i + 1].start === node.end) {
      const insertion = nodes[++i]
      const removed = metadata(node), added = metadata(insertion)
      const differs = (removed.author || removed.datetime) && (added.author || added.datetime) && (removed.author !== added.author || removed.datetime !== added.datetime)
      push({ kind: 'replace', from: node.start, to: insertion.end, markTo: insertion.end, old: content(source, node), new: content(source, insertion), ...removed, ...added, ...(differs ? { deleted: removed } : {}), replies: [] })
    } else push({ kind: node.type as 'insert' | 'delete', from: node.start, to: node.end, markTo: node.end, ...(node.type === 'insert' ? { new: content(source, node) } : { old: content(source, node) }), ...metadata(node), replies: [] })
  }
  return items
}
/** Open changes and comments; every mark opens with `{+`, `{-`, `{=` or `{#`, so a note without one is not parsed. */
export function countReviewMarks(source: string, document?: DocumentNode): number { return /\{[-+=#]/.test(source) ? collectReviewItems(source, document).length : 0 }
export function reviewEdit(item: ReviewItem, action: 'accept' | 'reject' | 'resolve'): ReviewEdit {
  const insert = item.kind === 'comment' ? item.anchor ?? '' : action === 'accept' ? item.new ?? '' : item.old ?? ''
  return { from: item.from, to: item.to, insert }
}
export function reviewAll(items: ReviewItem[], action: 'accept' | 'reject'): ReviewEdit[] {
  const changes = items.filter((item) => item.kind !== 'comment')
  // A change nested in another is part of the outer change's raw content; editing both would overlap.
  const outermost = changes.filter((item) => !changes.some((other) => other !== item && other.from <= item.from && item.to <= other.to))
  return outermost.map((item) => reviewEdit(item, action))
}
/** Accept or reject every change, nested ones included, as one edit over the changed span. */
export function reviewAllSource(source: string, action: 'accept' | 'reject'): ReviewEdit[] {
  let text = source
  // Each pass resolves the outermost changes; content they keep can hold further changes. Every pass removes marks, so it ends.
  for (;;) {
    const edits = reviewAll(collectReviewItems(text), action)
    if (!edits.length) break
    const before = text
    for (const edit of [...edits].sort((a, b) => b.from - a.from)) text = text.slice(0, edit.from) + edit.insert + text.slice(edit.to)
    if (text === before) break
  }
  if (text === source) return []
  let from = 0
  while (from < source.length && from < text.length && source[from] === text[from]) from++
  let tail = 0
  while (tail < source.length - from && tail < text.length - from && source[source.length - 1 - tail] === text[text.length - 1 - tail]) tail++
  return [{ from, to: source.length - tail, insert: text.slice(from, text.length - tail) }]
}
const BLANK_LINE = /\n[ \t]*\n/
function attributes(author: string, date: Date): string {
  if (!author) return ''
  const safe = /^[^\s{}"'=\\|]+$/.test(author) ? author : `"${author.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
  return `{author=${safe} datetime=${date.toISOString().slice(0, 16)}Z}`
}
/** The innermost change holding the position; a position just after a change counts only if no change starts there. */
export function changeAt(items: ReviewItem[], position: number): ReviewItem | undefined {
  const changes = items.filter((item) => item.kind !== 'comment')
  const inner = (list: ReviewItem[]) => list.sort((a, b) => (a.to - a.from) - (b.to - b.from))[0]
  return inner(changes.filter((item) => item.from <= position && position < item.to)) ?? inner(changes.filter((item) => item.to === position))
}
export function replyEdit(item: ReviewItem, text: string, author = '', date = new Date()): ReviewEdit | Error {
  if (!text || text.includes('#}') || BLANK_LINE.test(text)) return new Error('Reply must contain text and cannot contain #} or a blank line.')
  // A line break inside the comment could start a block that ends the paragraph, such as a fence.
  const line = text.split(/\r?\n/).map((part) => part.trim()).filter(Boolean).join(' ')
  const insert = `{#${line}#}${attributes(author, date)}`
  // An attribute block wins over a comment at the same brace, so `{#see k=v#}` would become attributes.
  const [probe] = collectReviewItems(`{+x+}${insert}`)
  if (probe?.replies.length !== 1 || probe.replies[0].text !== line) return new Error('Carve would read this reply as attributes, not a comment. Reword it, for example without key=value.')
  return { from: item.to, to: item.to, insert }
}
export interface Suggestion { edit: ReviewEdit; anchor: number; head: number }

/** True when the text holds an unescaped closer, or ends in a backslash that would escape the closer. */
function closesEarly(text: string, sign: '+' | '-' | '='): boolean {
  for (const match of text.matchAll(new RegExp(`(\\\\*)\\${sign}\\}`, 'g'))) if (match[1].length % 2 === 0) return true
  return /(?:^|[^\\])(?:\\\\)*\\$/.test(text)
}

export function suggest(kind: 'delete' | 'replace' | 'insert' | 'comment', source: string, from: number, to: number, author = '', date = new Date()): Suggestion | Error {
  const selected = source.slice(from, to), attr = attributes(author, date)
  // Escaping would change the text once the mark is accepted or rejected, so such selections are refused instead.
  const signs: Array<'+' | '-' | '='> = kind === 'delete' ? ['-'] : kind === 'replace' ? ['-', '+'] : kind === 'insert' ? ['+'] : ['=']
  if (BLANK_LINE.test(selected)) return new Error('A suggestion cannot span a blank line. Select text within one paragraph.')
  if (selected && signs.some((sign) => closesEarly(selected, sign))) return new Error(`The selection contains ${signs.map((sign) => `${sign}}`).join(' or ')} or ends in a backslash, which would end the mark early. Adjust the selection.`)
  let insert: string, anchor: number, head: number
  if (kind === 'delete') { insert = `{-${selected}-}${attr}`; anchor = head = from + insert.length }
  else if (kind === 'replace') { const copy = selected; const left = `{-${selected}-}${attr}{+`; insert = `${left}${copy}+}${attr}`; anchor = from + left.length; head = anchor + copy.length }
  else if (kind === 'insert') { const text = selected ? selected : 'text'; insert = `{+${text}+}${attr}`; anchor = from + 2; head = anchor + text.length }
  else { const left = selected ? `{=${selected}=}{#` : '{#'; insert = `${left}comment#}${attr}`; anchor = from + left.length; head = anchor + 7 }
  const next = source.slice(0, from) + insert + source.slice(to)
  if (!collectReviewItems(next).some((item) => item.from === from)) return new Error('Carve would not read a review mark here, for example inside code.')
  return { edit: { from, to, insert }, anchor, head }
}
