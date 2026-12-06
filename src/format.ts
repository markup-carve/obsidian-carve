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
