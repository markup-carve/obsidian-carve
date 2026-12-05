import { mappedNodes } from './engine.js'
import { openFenceBefore } from './fences.js'

export interface WikiFile { path: string; extension: string }
export interface WikiCandidate { path: string; label: string; insert: string }
export interface WikiContext { from: number; query: string; target?: string; embed: boolean }

export function wikiCandidates(files: readonly WikiFile[]): WikiCandidate[] {
  const spell = (file: WikiFile): string => file.extension === 'crv' ? file.path.slice(0, -4) : file.path
  const counts = new Map<string, number>()
  for (const file of files) { const name = spell(file).split('/').at(-1)!; counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1) }
  return files.map((file) => { const full = spell(file); const name = full.split('/').at(-1)!; const insert = counts.get(name.toLowerCase()) === 1 ? name : full; return { path: file.path, label: insert, insert } })
}

export function wikiContext(source: string, head: number): WikiContext | null {
  const before = source.slice(0, head)
  const lineStart = before.lastIndexOf('\n') + 1
  const open = before.lastIndexOf('[[')
  if (open < lineStart || before.lastIndexOf(']]') > open || openFenceBefore(source, head) !== null) return null
  const inner = source.slice(open + 2, head)
  if (/[\]\n|]/.test(inner) || open > 0 && source[open - 1] === '\\') return null
  // Only the paragraph around the caret is parsed: a code span or comment never crosses a blank line, and fences were checked above.
  const start = Math.max(0, source.lastIndexOf('\n\n', open) + 1)
  const blank = source.indexOf('\n\n', head)
  const block = source.slice(start, blank === -1 ? source.length : blank)
  const at = open - start
  const blocked = mappedNodes(block).some((node) => node.start <= at && node.end > at && /^(?:code|code_span|inline_code|code_block|fenced_code|comment|critic_comment|raw_inline)$/.test(node.type))
  if (blocked) return null
  const hash = inner.indexOf('#')
  const embed = open > 0 && source[open - 1] === '!'
  return hash < 0 ? { from: open + 2, query: inner, embed } : { from: open + 2 + hash + 1, query: inner.slice(hash + 1), target: inner.slice(0, hash), embed }
}

export function wikiInsertion(source: string, from: number, to: number, value: string, heading = false): { from: number; to: number; insert: string; cursor: number } {
  // The rest of the target (or heading) after the caret is replaced too, so completing inside `[[Gu|ide]]` keeps one link.
  const rest = (heading ? /^[^\]|\n]*/ : /^[^\]|#\n]*/).exec(source.slice(to))![0]
  const end = to + rest.length
  const tail = source.slice(end)
  if (tail.startsWith(']]') || tail.startsWith('|') || !heading && tail.startsWith('#')) return { from, to: end, insert: value, cursor: from + value.length + (tail.startsWith(']]') ? 2 : 0) }
  return { from, to: end, insert: `${value}]]`, cursor: from + value.length + 2 }
}
