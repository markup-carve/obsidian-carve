// A code fence line, after any quote markers and indent; a tilde run is text in Carve.
const FENCE_LINE = /^(?:[ \t]*>)*[ \t]*(`{3,})(.*)$/

/** Start of the line opening a code fence that is still open at `until`, or null. */
export function openFenceBefore(source: string, until: number): number | null {
  let open: { start: number; length: number } | null = null
  for (let start = 0; start < until;) {
    let end = source.indexOf('\n', start)
    if (end === -1) end = source.length
    const fence = FENCE_LINE.exec(source.slice(start, end))
    if (fence) {
      const run = fence[1]
      const rest = fence[2]
      if (open) { if (run.length >= open.length && rest.trim() === '') open = null }
      else if (!rest.includes('`')) open = { start, length: run.length }
    }
    start = end + 1
  }
  return open?.start ?? null
}
