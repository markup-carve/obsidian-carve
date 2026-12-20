import { parse as parseCarve } from '@markup-carve/carve'
import { isMap, isScalar, isSeq, parseDocument, stringify as stringifyYaml, type Scalar } from 'yaml'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import { frontmatterOf } from './metadata.js'

export type FrontmatterFormat = 'yaml' | 'toml' | 'json'
export type PropertyType = 'text' | 'number' | 'checkbox' | 'date' | 'datetime' | 'list'
export type PropertyValue = string | number | boolean | string[]
export interface SourceEdit { from: number; to: number; insert: string }

/** The frontmatter body between its fences, as offsets into the note. */
export interface FrontmatterBody { format: FrontmatterFormat; from: number; to: number }

/**
 * One top-level key. `from`/`to` cover the key through its value on the note's
 * text; untouched keys are never re-serialized, so they stay byte-for-byte.
 */
interface Entry { key: string; keyFrom: number; keyTo: number; valueFrom: number; valueTo: number; from: number; to: number }

export function frontmatterBody(source: string): FrontmatterBody | null {
  if (!source.startsWith('---')) return null
  const node = frontmatterOf(parseCarve(source))
  if (!node) return null
  const from = source.indexOf('\n') + 1
  // The engine reports the body it read; a body that is not the text after the opener cannot be spliced.
  if (from <= 0 || source.slice(from, from + node.value.length) !== node.value) return null
  return { format: node.format as FrontmatterFormat, from, to: from + node.value.length }
}

const trimEnd = (text: string, from: number, to: number): number => { while (to > from && /\s/.test(text[to - 1])) to--; return to }

function yamlEntries(text: string): Entry[] | Error {
  if (!text.trim()) return []
  const document = parseDocument(text)
  if (document.errors.length) return new Error('The YAML frontmatter has errors. Fix it in the source first.')
  const map = document.contents
  if (!isMap(map) || map.flow) return new Error('Only a block YAML mapping can be edited here.')
  const entries: Entry[] = []
  for (const pair of map.items) {
    if (!isScalar(pair.key) || !pair.key.range) return new Error('The frontmatter has a key that is not plain text.')
    const value = pair.value as { range?: [number, number, number] } | null
    const keyFrom = pair.key.range[0], keyTo = pair.key.range[1]
    const valueFrom = value?.range ? value.range[0] : keyTo
    const valueTo = Math.max(keyTo, trimEnd(text, valueFrom, value?.range ? value.range[1] : keyTo))
    entries.push({ key: String(pair.key.value), keyFrom, keyTo, valueFrom, valueTo, from: keyFrom, to: valueTo })
  }
  return entries
}

const TOML_KEY = /^([A-Za-z0-9_-]+|"(?:\\.|[^"\\\n])*"|'[^'\n]*')[ \t]*=/

function tomlEntries(text: string): Entry[] | Error {
  const entries: Entry[] = []
  const lines = text.split('\n')
  let at = 0
  for (let index = 0; index < lines.length;) {
    const line = lines[index]
    if (/^\s*(?:#.*)?$/.test(line)) { at += line.length + 1; index++; continue }
    if (/^\s*\[/.test(line)) break
    const key = TOML_KEY.exec(line)
    if (!key) return new Error('The TOML frontmatter has a dotted or indented key. Edit it in the source.')
    // A value may run over several lines; it ends at the first line that completes it.
    let end = index, parsed: Record<string, unknown> | null = null
    for (; end < lines.length; end++) { try { parsed = parseToml(lines.slice(index, end + 1).join('\n')); break } catch { /* the value continues */ } }
    if (!parsed) return new Error('The TOML frontmatter has errors. Fix it in the source first.')
    const name = Object.keys(parsed)[0] ?? ''
    const span = lines.slice(index, end + 1).join('\n')
    const valueFrom = at + key[0].length + (/^[ \t]*/.exec(span.slice(key[0].length))?.[0].length ?? 0)
    entries.push({ key: name, keyFrom: at, keyTo: at + key[1].length, valueFrom, valueTo: trimEnd(text, valueFrom, at + span.length), from: at, to: trimEnd(text, at, at + span.length) })
    at += span.length + 1
    index = end + 1
  }
  return entries
}

/** End of the JSON value starting at `at`, or -1. Strings are skipped whole, so a bracket inside one does not count. */
function jsonValueEnd(text: string, at: number): number {
  let depth = 0
  for (let index = at; index < text.length; index++) {
    const char = text[index]
    if (char === '"') { index++; while (index < text.length && text[index] !== '"') index += text[index] === '\\' ? 2 : 1; if (depth === 0) return index + 1; continue }
    if (char === '{' || char === '[') depth++
    else if (char === '}' || char === ']') { if (depth === 0) return index; if (--depth === 0) return index + 1 }
    else if (depth === 0 && (char === ',' || /\s/.test(char))) return index
  }
  return depth === 0 ? text.length : -1
}

function jsonEntries(text: string): Entry[] | Error {
  try { const value: unknown = JSON.parse(text || '{}'); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error() } catch { return new Error('The JSON frontmatter is not an object. Fix it in the source first.') }
  const entries: Entry[] = []
  let at = text.indexOf('{') + 1
  for (;;) {
    while (/[\s,]/.test(text[at] ?? '')) at++
    if (text[at] !== '"') break
    const keyTo = jsonValueEnd(text, at)
    const colon = text.indexOf(':', keyTo)
    let valueFrom = colon + 1
    while (/\s/.test(text[valueFrom] ?? '')) valueFrom++
    const valueTo = jsonValueEnd(text, valueFrom)
    entries.push({ key: JSON.parse(text.slice(at, keyTo)) as string, keyFrom: at, keyTo, valueFrom, valueTo, from: at, to: valueTo })
    at = valueTo
  }
  return entries
}

function entriesOf(text: string, format: FrontmatterFormat): Entry[] | Error {
  return format === 'yaml' ? yamlEntries(text) : format === 'toml' ? tomlEntries(text) : jsonEntries(text)
}

const tomlKey = (key: string): string => /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)

function serializeValue(format: FrontmatterFormat, value: PropertyValue, type?: PropertyType): string {
  if (format === 'json') return JSON.stringify(value)
  // A date stays a date literal in TOML; YAML's core schema reads it as text either way.
  if (format === 'toml' && (type === 'date' || type === 'datetime') && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/.test(value)) return value
  if (format === 'toml') return stringifyToml({ v: value }).trim().replace(/^v = /, '')
  return stringifyYaml(value).trimEnd()
}

function serializeEntry(format: FrontmatterFormat, key: string, value: PropertyValue, type?: PropertyType): string {
  if (format === 'json') return `${JSON.stringify(key)}: ${serializeValue(format, value, type)}`
  if (format === 'toml') return `${tomlKey(key)} = ${serializeValue(format, value, type)}`
  // Lists go in block style, the form Obsidian writes.
  return stringifyYaml({ [key]: value }).trimEnd()
}

function located(source: string): { body: FrontmatterBody; text: string; entries: Entry[] } | Error | null {
  const body = frontmatterBody(source)
  if (!body) return null
  const text = source.slice(body.from, body.to)
  const entries = entriesOf(text, body.format)
  return entries instanceof Error ? entries : { body, text, entries }
}

/** Why this note's frontmatter cannot be edited key by key, or null when it can. */
export function frontmatterProblem(source: string): string | null { const found = located(source); return found instanceof Error ? found.message : null }

/** Sets `key` to `value`, adding the key (or a YAML frontmatter) when it is missing. */
export function setProperty(source: string, key: string, value: PropertyValue, type?: PropertyType): SourceEdit | Error {
  if (!key.trim()) return new Error('A property needs a name.')
  const found = located(source)
  if (found instanceof Error) return found
  if (!found) return { from: 0, to: 0, insert: `---\n${serializeEntry('yaml', key, value, type)}\n---\n${source ? '\n' : ''}` }
  const { body, text, entries } = found
  const entry = entries.find((item) => item.key === key)
  if (entry) {
    if (body.format === 'json') return { from: body.from + entry.valueFrom, to: body.from + entry.valueTo, insert: serializeValue('json', value, type) }
    return { from: body.from + entry.from, to: body.from + entry.to, insert: serializeEntry(body.format, key, value, type) }
  }
  if (body.format === 'json') {
    const close = text.lastIndexOf('}')
    if (close < 0) return { from: body.from, to: body.to, insert: `{\n  ${serializeEntry('json', key, value, type)}\n}\n` }
    const last = entries.at(-1)
    const indent = last ? /[ \t]*$/.exec(text.slice(0, last.from))?.[0] ?? '' : '  '
    return last ? { from: body.from + last.to, to: body.from + last.to, insert: `,\n${indent}${serializeEntry('json', key, value, type)}` }
      : { from: body.from + close, to: body.from + close, insert: `\n  ${serializeEntry('json', key, value, type)}\n` }
  }
  // A TOML key after a table header would belong to that table.
  const table = body.format === 'toml' ? /^[ \t]*\[/m.exec(text) : null
  const at = table ? table.index : text.length
  const before = text.slice(0, at)
  return { from: body.from + at, to: body.from + at, insert: `${before && !before.endsWith('\n') ? '\n' : ''}${serializeEntry(body.format, key, value, type)}\n` }
}

export function removeProperty(source: string, key: string): SourceEdit | Error {
  const found = located(source)
  if (found instanceof Error) return found
  const entry = found?.entries.find((item) => item.key === key)
  if (!found || !entry) return new Error(`No property ${key}.`)
  const { body, text } = found
  if (body.format === 'json') {
    // Take the comma on one side with the member, so the object stays valid.
    const after = /^\s*,/.exec(text.slice(entry.to))
    if (after) return { from: body.from + entry.from, to: body.from + entry.to + after[0].length + (/^[ \t]*\n?[ \t]*/.exec(text.slice(entry.to + after[0].length))?.[0].length ?? 0), insert: '' }
    const before = /,\s*$/.exec(text.slice(0, entry.from))
    return { from: body.from + (before ? before.index : entry.from), to: body.from + entry.to, insert: '' }
  }
  const lineEnd = text.indexOf('\n', entry.to)
  return { from: body.from + entry.from, to: body.from + (lineEnd < 0 ? text.length : lineEnd + 1), insert: '' }
}

export function renameProperty(source: string, key: string, name: string): SourceEdit | Error {
  if (!name.trim()) return new Error('A property needs a name.')
  const found = located(source)
  if (found instanceof Error) return found
  const entry = found?.entries.find((item) => item.key === key)
  if (!found || !entry) return new Error(`No property ${key}.`)
  if (found.entries.some((item) => item.key === name)) return new Error(`A property ${name} already exists.`)
  const { body } = found
  const insert = body.format === 'json' ? JSON.stringify(name) : body.format === 'toml' ? tomlKey(name) : stringifyYaml({ [name]: null }).replace(/: null\n$/, '')
  return { from: body.from + entry.keyFrom, to: body.from + entry.keyTo, insert }
}

const bare = (tag: string): string => tag.replace(/^#/, '')
/** The renamed form of `tag`, or null when it is neither `from` nor nested under it. */
export function renamedTag(tag: string, from: string, to: string): string | null {
  if (tag === from) return to
  return tag.startsWith(`${from}/`) ? `${to}${tag.slice(from.length)}` : null
}

/** Edits that rename tag `from` to `to` in the `tags` (or legacy `tag`) frontmatter value; other keys stay untouched. */
export function frontmatterTagEdits(source: string, from: string, to: string): SourceEdit[] {
  const found = located(source)
  if (!found || found instanceof Error) return []
  const { body, text, entries } = found
  const edits: SourceEdit[] = []
  for (const entry of entries.filter((item) => item.key === 'tags' || item.key === 'tag')) {
    if (body.format === 'yaml') {
      const document = parseDocument(text)
      const pair = isMap(document.contents) ? document.contents.items.find((item) => isScalar(item.key) && item.key.value === entry.key) : undefined
      const scalars: Scalar[] = []
      for (const node of isSeq(pair?.value) ? pair.value.items : [pair?.value]) if (isScalar(node)) scalars.push(node)
      for (const scalar of scalars) {
        const edit = yamlTagEdit(scalar, from, to)
        if (edit) edits.push({ from: body.from + edit.from, to: body.from + edit.to, insert: edit.insert })
      }
      continue
    }
    const value = text.slice(entry.valueFrom, entry.valueTo)
    for (const match of value.matchAll(/"(?:\\.|[^"\\\n])*"|'[^'\n]*'/g)) {
      const raw = match[0]
      const decoded = raw.startsWith('"') ? JSON.parse(raw) as string : raw.slice(1, -1)
      const renamed = renamedTag(bare(decoded), from, to)
      if (renamed === null) continue
      const start = body.from + entry.valueFrom + match.index
      edits.push({ from: start, to: start + raw.length, insert: JSON.stringify(`${decoded.startsWith('#') ? '#' : ''}${renamed}`) })
    }
  }
  return edits
}

function yamlTagEdit(scalar: Scalar, from: string, to: string): SourceEdit | null {
  if (typeof scalar.value !== 'string' || !scalar.range) return null
  const value = scalar.value
  // Obsidian also reads a plain "a, b" string as several tags.
  const parts = value.split(/(,\s*|\s+)/)
  let changed = false
  const next = parts.map((part, index) => {
    if (index % 2 === 1) return part
    const renamed = renamedTag(bare(part), from, to)
    if (renamed === null) return part
    changed = true
    return `${part.startsWith('#') ? '#' : ''}${renamed}`
  }).join('')
  if (!changed) return null
  const plain = stringifyYaml(next).trimEnd()
  const insert = scalar.type === 'QUOTE_SINGLE' ? `'${next.replaceAll("'", "''")}'` : scalar.type === 'QUOTE_DOUBLE' || plain !== next ? JSON.stringify(next) : next
  return { from: scalar.range[0], to: scalar.range[1], insert }
}

/** The kind of editor a value gets: Obsidian's assigned type when it is known, else one read from the value. */
export function propertyType(value: unknown, assigned?: string): PropertyType | null {
  if (assigned === 'multitext' || assigned === 'tags' || assigned === 'aliases') return 'list'
  if (assigned === 'number' || assigned === 'checkbox' || assigned === 'date' || assigned === 'datetime' || assigned === 'text') return assigned
  if (Array.isArray(value)) return value.every((item) => typeof item === 'string' || typeof item === 'number') ? 'list' : null
  if (typeof value === 'boolean') return 'checkbox'
  if (typeof value === 'number') return 'number'
  if (value instanceof Date) return dateText(value).length === 10 ? 'date' : 'datetime'
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'date' : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? 'datetime' : 'text'
  return value === null || value === undefined ? 'text' : null
}

/** A TOML date (smol-toml's `TomlDate`) prints with the precision it was written with. */
export function dateText(value: Date): string { return value.toISOString() }
