import { CarveWriteError, parseWithDiagnostics, write, type WriteOptions } from '@markup-carve/carve'
import { splitFrontmatter } from './frontmatter.js'

export type FormatResult = { ok: true; text: string } | { ok: false; messages: string[] }

export function formatCarve(source: string, options: WriteOptions = {}): FormatResult {
  try {
    const { frontmatter, body } = splitFrontmatter(source)
    const parsed = parseWithDiagnostics(body, { extensions: options.extensions })
    const errors = parsed.diagnostics.filter((entry) => entry.channel === 'parse' && entry.severity === 'error')
    if (errors.length) return { ok: false, messages: errors.map((entry) => entry.message) }
    return { ok: true, text: frontmatter + write(parsed.document, options) }
  } catch (error) {
    if (error instanceof CarveWriteError) return { ok: false, messages: error.diagnostics.map((entry) => entry.message) }
    return { ok: false, messages: [error instanceof Error ? error.message : String(error)] }
  }
}

export interface TextChange { from: number; to: number; insert: string }

/** Line-level changes from `before` to `after` (Myers diff), so an editor maps every cursor through only what changed. */
export function lineChanges(before: string, after: string): TextChange[] {
  if (before === after) return []
  const a = before.split('\n')
  const b = after.split('\n')
  const max = a.length + b.length
  const offset = max + 1
  const v = new Array<number>(2 * max + 3).fill(0)
  const trace: number[][] = []
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1
      let y = x - k
      while (x < a.length && y < b.length && a[x] === b[y]) { x++; y++ }
      v[offset + k] = x
      if (x >= a.length && y >= b.length) { trace.push(v.slice()); break outer }
    }
  }
  // Walk back through the trace to list kept line pairs, then turn the gaps between them into changes.
  const kept: Array<[number, number]> = []
  let x = a.length
  let y = b.length
  for (let d = trace.length - 2; d >= 0 && (x > 0 || y > 0); d--) {
    const row = trace[d]
    const k = x - y
    const prev = k === -d || (k !== d && row[offset + k - 1] < row[offset + k + 1]) ? k + 1 : k - 1
    const px = row[offset + prev]
    const py = px - prev
    while (x > px && y > py) { kept.push([x - 1, y - 1]); x--; y-- }
    if (d > 0) { x = px; y = py }
  }
  kept.reverse()
  const starts = (lines: string[]): number[] => { const out = [0]; for (const line of lines) out.push(out[out.length - 1] + line.length + 1); return out }
  const as = starts(a)
  const bs = starts(b)
  const changes: TextChange[] = []
  let ai = 0
  let bi = 0
  for (const [ka, kb] of [...kept, [a.length, b.length] as [number, number]]) {
    if (ka > ai || kb > bi) {
      const from = Math.min(as[ai], before.length)
      const to = Math.min(as[ka], before.length)
      const insert = after.slice(Math.min(bs[bi], after.length), Math.min(bs[kb], after.length))
      changes.push({ from, to, insert })
    }
    ai = ka + 1
    bi = kb + 1
  }
  return changes
}
