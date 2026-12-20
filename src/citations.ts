import { parse, type Node } from '@markup-carve/carve'
import type { CslEntry } from '@markup-carve/carve/extensions'
import { openFenceBefore } from './fences.js'

/** A CSL-JSON export, such as Better BibTeX writes: an array of entries with a string `id`. */
export function parseCslJson(text: string): { entries: CslEntry[]; error?: string } {
  let data: unknown
  try { data = JSON.parse(text) } catch (error) { return { entries: [], error: `not JSON: ${(error as Error).message}` } }
  if (!Array.isArray(data)) return { entries: [], error: 'expected a JSON array of CSL entries' }
  const entries = data.filter((entry): entry is CslEntry => typeof entry === 'object' && entry !== null && typeof (entry as { id?: unknown }).id === 'string' && (entry as { id: string }).id !== '')
  return entries.length === data.length ? { entries } : { entries, error: `${data.length - entries.length} entries without a string id were skipped` }
}

const POOLS = new Set(['references', 'bibliography'])

function termText(nodes: readonly Node[]): string {
  return nodes.map((node) => 'value' in node && typeof node.value === 'string' ? node.value : 'children' in node && Array.isArray(node.children) ? termText(node.children) : '').join('')
}

/** Keys the note defines itself: the terms of its `references` or `bibliography` directives (C2-X-058). */
export function documentCitationKeys(source: string): string[] {
  if (!source.includes('references') && !source.includes('bibliography')) return []
  const keys: string[] = []
  const visit = (nodes: readonly Node[], inPool: boolean): void => {
    for (const node of nodes) {
      const pool = inPool || (node.type === 'directive' && POOLS.has(node.kind))
      if (pool && node.type === 'definition_term') keys.push(termText(node.children).trim())
      else if ('children' in node && Array.isArray(node.children)) visit(node.children, pool)
    }
  }
  visit(parse(source).children, false)
  return [...new Set(keys.filter(Boolean))]
}

/** Offset of the `]` that closes the citation, skipping escaped brackets; -1 when another `[` or nothing closes it. */
function closingBracket(text: string): number {
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '\\') at++
    else if (text[at] === '[') return -1
    else if (text[at] === ']') return at
  }
  return -1
}

/** The key being typed inside `:cite[...]`, after any `;`-separated keys before it. */
export function citeContext(source: string, head: number): { from: number; to: number; query: string } | null {
  const line = source.slice(source.lastIndexOf('\n', head - 1) + 1, head)
  const match = /:cite\[([^\]\n]*)$/.exec(line)
  if (!match || openFenceBefore(source, head) !== null) return null
  const keys = match[1]
  const last = keys.slice(keys.lastIndexOf(';') + 1)
  const query = last.trimStart()
  // Accepting a key replaces the rest of the key under the caret: up to the next `;` or `]` in a closed
  // citation, and only key characters in an unclosed one, so the prose after it stays.
  const after = source.slice(head, source.indexOf('\n', head) < 0 ? source.length : source.indexOf('\n', head))
  const close = closingBracket(after)
  const rest = close >= 0 ? after.slice(0, close).split(';')[0].trimEnd() : (/^[\p{L}\p{N}_\-:.+/@]*/u.exec(after)?.[0] ?? '').replace(/[.:]+$/, '')
  return { from: head - query.length, to: head + rest.length, query }
}

export interface CitationChoice { key: string; detail: string }

function entryDetail(entry: CslEntry): string {
  const author = entry.author?.[0]
  const name = author?.family ?? author?.literal ?? ''
  const year = entry.issued?.['date-parts']?.[0]?.[0] ?? entry.issued?.literal ?? ''
  return [[name, year].filter((part) => part !== '').join(' '), entry.title ?? ''].filter(Boolean).join(': ')
}

/** The note's own keys first, as the citations transform resolves them first, then the library's. */
export function citationChoices(documentKeys: readonly string[], library: readonly CslEntry[]): CitationChoice[] {
  const own = new Set(documentKeys)
  return [...documentKeys.map((key) => ({ key, detail: 'this note' })), ...library.filter((entry) => !own.has(entry.id)).map((entry) => ({ key: entry.id, detail: entryDetail(entry) }))]
}
