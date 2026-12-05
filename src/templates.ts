import { parse } from '@markup-carve/carve'
import { mappedNodes } from './engine.js'

export interface TemplateValues {
  title: string
  /** Formats the creation date with a moment-style pattern such as `YYYY-MM-DD`. */
  formatDate: (pattern: string) => string
}
export interface TemplateResult { text: string; cursor: number | null; unknown: string[] }

export const DEFAULT_DATE_FORMAT = 'YYYY-MM-DD'

/** Backslash-escape the punctuation that can open an inline construct (C2-I-010), so a note name stays text. */
export function escapeInline(text: string): string {
  return text.replace(/[\\`*_~^=+{}[\]<$:@#%!|]/g, (character) => `\\${character}`)
}

function plainText(node: unknown): string {
  if (node === null || typeof node !== 'object') return ''
  const record = node as { type?: string; value?: unknown; children?: unknown[] }
  if (record.type === 'text' && typeof record.value === 'string') return record.value
  return (record.children ?? []).map(plainText).join('')
}

/**
 * Fills `:tpl[title]`, `:tpl[date]{format=...}` and `:tpl[cursor]` by their parsed positions,
 * so a placeholder inside code stays as written. Unknown names stay too and are reported.
 */
export function applyTemplate(source: string, values: TemplateValues): TemplateResult {
  const placeholders = mappedNodes(source, parse(source, { positions: true }))
    .filter((entry) => entry.type === 'inline_extension' && (entry.node as { name?: unknown }).name === 'tpl')
  // A placeholder nested in another one is part of the outer one's text.
  const outermost = placeholders.filter((entry) => !placeholders.some((other) => other !== entry && other.start <= entry.start && entry.end <= other.end))
  const unknown: string[] = []
  let text = ''
  let last = 0
  let cursor: number | null = null
  for (const entry of outermost.sort((a, b) => a.start - b.start)) {
    const name = plainText(entry.node).trim()
    const attributes = Object.fromEntries((entry.node as { attrs?: { keyValues?: [string, string][] } }).attrs?.keyValues ?? [])
    let insert: string
    if (name === 'title') insert = escapeInline(values.title)
    else if (name === 'date') insert = escapeInline(values.formatDate(attributes.format || DEFAULT_DATE_FORMAT))
    else if (name === 'cursor') insert = ''
    else { unknown.push(name); continue }
    text += source.slice(last, entry.start)
    if (name === 'cursor' && cursor === null) cursor = text.length
    text += insert
    last = entry.end
  }
  text += source.slice(last)
  return { text, cursor, unknown }
}
