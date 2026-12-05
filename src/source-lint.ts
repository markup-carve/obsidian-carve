import type { Diagnostic } from '@markup-carve/carve'
import type { Diagnostic as LintDiagnostic } from '@codemirror/lint'
import { byteToUtf16 } from './engine.js'

export function sourceLintDelay(length: number): number { return Math.min(3000, 250 + Math.floor(length / 1000)) }

export function sourceLintDiagnostics(diagnostics: readonly Diagnostic[], source: string): LintDiagnostic[] {
  const relevant = diagnostics.filter((entry) => entry.channel === 'parse' && !entry.code.startsWith('include-') && entry.range)
  // The byte map covers the whole note, so a clean note never builds it.
  if (!relevant.length) return []
  const toUtf16 = byteToUtf16(source)
  return relevant.flatMap((entry): LintDiagnostic[] => {
    if (!entry.range) return []
    let from = toUtf16(entry.range.startOffset)
    let to = Math.max(from, toUtf16(entry.range.endOffset))
    if (from === to && source.length) {
      if (to < source.length) to += (source.codePointAt(to) as number) > 0xffff ? 2 : 1
      else from -= (source.codePointAt(source.length - 2) as number) > 0xffff ? 2 : 1
    }
    const severity = entry.severity === 'error' || entry.severity === 'warning' ? entry.severity : 'info'
    return [{ from, to, severity, message: entry.message }]
  })
}
