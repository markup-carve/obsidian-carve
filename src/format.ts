import { CarveWriteError, parseWithDiagnostics, write, type WriteOptions } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'
import { splitFrontmatter } from './frontmatter.js'

export type FormatResult = { ok: true; text: string } | { ok: false; messages: string[] }

export function formatCarve(source: string, options: WriteOptions = {}): FormatResult {
  try {
    const { frontmatter, body } = splitFrontmatter(source)
    const parsed = parseWithDiagnostics(body, { extensions: options.extensions })
    const errors = parsed.diagnostics.filter((entry) => entry.channel === 'parse' && entry.severity === 'error')
    if (errors.length) return { ok: false, messages: errors.map((entry) => entry.message) }
    // The tree does not hold these words, so the writer would delete them.
    const unread = parsed.diagnostics.filter((entry) => entry.code === 'fence-title-syntax')
    const toUtf16 = byteToUtf16(unread.length ? body : '')
    const breaks = (text: string): number => text.split('\n').length - 1
    let line = 1 + breaks(frontmatter), counted = 0
    const losses = unread.sort((a, b) => (a.range?.startOffset ?? 0) - (b.range?.startOffset ?? 0)).flatMap(({ range }) => {
      const from = toUtf16(range?.startOffset ?? 0), text = body.slice(from, toUtf16(range?.endOffset ?? 0)).trim()
      line += breaks(body.slice(counted, from))
      counted = from
      return text ? [`Line ${line}: formatting would delete "${text}", which Carve does not read after a block opener. Put attributes on their own line above the block, or remove the text.`] : []
    })
    if (losses.length) return { ok: false, messages: losses }
    return { ok: true, text: frontmatter + write(parsed.tree, options) }
  } catch (error) {
    if (error instanceof CarveWriteError) return { ok: false, messages: error.diagnostics.map((entry) => entry.message) }
    return { ok: false, messages: [error instanceof Error ? error.message : String(error)] }
  }
}

export interface TextChange { from: number; to: number; insert: string }

/** Edits the diff looks ahead before it settles for the best match so far, which bounds its memory. */
const DIFF_WINDOW = 1024

/** Index pairs of the lines with text that occur once in each text, in the longest run that both have in the same order. */
function sharedLines(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const once = (lines: readonly string[]): Map<string, number> => {
    const at = new Map<string, number>()
    lines.forEach((line, index) => at.set(line, at.has(line) ? -1 : index))
    return at
  }
  const inB = once(b)
  type Link = { pair: [number, number]; before?: Link }
  const runs: Link[] = []
  for (const [line, from] of once(a)) {
    const to = inB.get(line) ?? -1
    if (!line.trim() || from < 0 || to < 0) continue
    let low = 0, high = runs.length
    while (low < high) { const middle = (low + high) >> 1; if (runs[middle].pair[1] < to) low = middle + 1; else high = middle }
    runs[low] = { pair: [from, to], before: runs[low - 1] }
  }
  const pairs: Array<[number, number]> = []
  for (let link = runs.at(-1); link; link = link.before) pairs.push(link.pair)
  return pairs.reverse()
}

/** Index pairs of lines kept from `a` to `b` (Myers diff, in windows of DIFF_WINDOW edits). */
function keptLines(a: readonly string[], b: readonly string[], split = true): Array<[number, number]> {
  const kept: Array<[number, number]> = []
  const zero = DIFF_WINDOW + 1
  let same = -1, aEnd = a.length, bEnd = b.length
  for (let ax = 0, by = 0; ax < aEnd && by < bEnd;) {
    const n = aEnd - ax, m = bEnd - by
    const v = new Int32Array(2 * zero + 1)
    const trace: Int32Array[] = []
    // Where the window ends: the far corner, or the furthest point inside the grid, nearest the diagonal.
    let x = 0, y = 0, found = false
    for (let d = 0; d <= DIFF_WINDOW && !found; d++) {
      trace.push(v.slice(zero - d - 1, zero + d + 2))
      x = y = 0
      for (let k = -d; k <= d; k += 2) {
        let atX = k === -d || (k !== d && v[zero + k - 1] < v[zero + k + 1]) ? v[zero + k + 1] : v[zero + k - 1] + 1
        let atY = atX - k
        while (atX < n && atY < m && a[ax + atX] === b[by + atY]) { atX++; atY++ }
        v[zero + k] = atX
        if (atX > n || atY > m) continue
        if (atX + atY > x + y || (atX + atY === x + y && Math.abs(k) < Math.abs(x - y))) { x = atX; y = atY }
        if (atX === n && atY === m) { found = true; break }
      }
    }
    // A window that ends early may skip lines both texts have, so the texts are split at those first.
    if (!found && split) {
      split = false
      const pairs = sharedLines(a, b)
      if (pairs.length > 0) {
        const all: Array<[number, number]> = []
        let fromA = 0, fromB = 0
        for (const [toA, toB] of [...pairs, [a.length, b.length] as [number, number]]) {
          for (const [atA, atB] of keptLines(a.slice(fromA, toA), b.slice(fromB, toB), false)) all.push([fromA + atA, fromB + atB])
          if (toA < a.length) all.push([toA, toB])
          fromA = toA + 1
          fromB = toB + 1
        }
        return all
      }
    }
    // The lines both texts end with are kept before the rest.
    if (!found && same < 0) {
      for (same = 0; same < n && same < m && a[a.length - 1 - same] === b[b.length - 1 - same];) same++
      aEnd -= same
      bEnd -= same
      if (same > 0) continue
    }
    const next = [ax + x, by + y]
    const pairs: Array<[number, number]> = []
    for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
      const row = trace[d], center = d + 1
      const k = x - y
      const previous = k === -d || (k !== d && row[center + k - 1] < row[center + k + 1]) ? k + 1 : k - 1
      const px = d ? row[center + previous] : 0
      const py = d ? px - previous : 0
      while (x > px && y > py) pairs.push([ax + --x, by + --y])
      x = px
      y = py
    }
    for (const pair of pairs.reverse()) kept.push(pair);
    [ax, by] = next
  }
  for (let at = 0; at < same; at++) kept.push([aEnd + at, bEnd + at])
  return kept
}

/** Line-level changes from `before` to `after`, so an editor maps every cursor through only what changed. */
export function lineChanges(before: string, after: string): TextChange[] {
  if (before === after) return []
  // Offsets count one more newline after the last line of each text; a change that reaches it moves off it below.
  const a = before.split('\n')
  const b = after.split('\n')
  const starts = (list: string[]): number[] => { const out = [0]; for (const line of list) out.push(out[out.length - 1] + line.length + 1); return out }
  const as = starts(a)
  const bs = starts(b)
  const padded = `${after}\n`
  const changes: TextChange[] = []
  let ai = 0
  let bi = 0
  for (const [ka, kb] of [...keptLines(a, b), [a.length, b.length] as [number, number]]) {
    if (ka > ai || kb > bi) {
      let from = as[ai], to = as[ka], insert = padded.slice(bs[bi], bs[kb])
      if (to > before.length) {
        to--
        if (from > to || insert === '') { from--; if (insert) insert = `\n${insert}` }
        insert = insert.slice(0, -1)
      }
      let shared = 0
      while (from < to && shared < insert.length && before[from] === insert[shared]) { from++; shared++ }
      changes.push({ from, to, insert: insert.slice(shared) })
    }
    ai = ka + 1
    bi = kb + 1
  }
  return changes
}
