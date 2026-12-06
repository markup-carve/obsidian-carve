import { parse } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'
import { frontmatterOf } from './metadata.js'

export function splitFrontmatter(source: string): { frontmatter: string; body: string } {
  // The engine decides which openers and closers count, so the split matches the reading view.
  if (!source.startsWith('---')) return { frontmatter: '', body: source }
  const end = frontmatterOf(parse(source, { positions: true }))?.pos?.endOffset
  if (end === undefined) return { frontmatter: '', body: source }
  const at = byteToUtf16(source)(end)
  const split = at + (/^(?:\r\n?|\n)/.exec(source.slice(at))?.[0].length ?? 0)
  return { frontmatter: source.slice(0, split), body: source.slice(split) }
}
