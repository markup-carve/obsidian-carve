import { parse as parseCarve } from '@markup-carve/carve'
import { isAlias, isMap, isScalar, isSeq, parseDocument, stringify as stringifyYaml, visit, type Scalar } from 'yaml'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import { byteToUtf16 } from './engine.js'
import { frontmatterOf } from './metadata.js'

export type FrontmatterFormat = 'yaml' | 'toml' | 'json'
export type PropertyType = 'text' | 'number' | 'checkbox' | 'date' | 'datetime' | 'list'
export type PropertyValue = string | number | boolean | Array<string | number>
export interface SourceEdit { from: number; to: number; insert: string }

/** The frontmatter body between its fences, as offsets into the note. */
export interface FrontmatterBody { format: FrontmatterFormat; from: number; to: number }

/**
 * One top-level key. `from`/`to` cover the key through its value on the note's
 * text; untouched keys are never re-serialized, so they stay byte-for-byte.
 */
interface Entry { key: string; keyFrom: number; keyTo: number; valueFrom: number; valueTo: number; from: number; to: number; /** A comment sits inside the entry, so rewriting it whole would drop that comment. */ commented: boolean; /** A YAML flow list keeps its style, and with it a trailing comment's place. */ flow?: boolean; /** YAML number tokens as written. */ numbers?: string[]; /** A YAML tag (`!ref`) a rewrite would drop. */ tagged?: boolean }
/** `end` is where a new top-level key goes; `values` is the whole body, parsed. */
interface Parsed { entries: Entry[]; end: number; values: Record<string, unknown> }
interface Located extends Parsed { body: FrontmatterBody; text: string; eol: string }

/** The body's place in the note; an Error when the note has frontmatter that cannot be mapped back to its text. */
export function frontmatterBody(source: string): FrontmatterBody | Error | null {
  if (!source.includes('---')) return null
  const node = frontmatterOf(parseCarve(source, { positions: true }))
  if (!node) return null
  // Carve also reads a block after a blank or attribute line; adding another in front would hide it.
  if (!/^\uFEFF?---/.test(source)) return new Error('The frontmatter does not start the note. Edit it in the source.')
  const end = node.pos ? byteToUtf16(source)(node.pos.endOffset) : -1
  const from = source.indexOf('\n') + 1
  const to = source.lastIndexOf('\n', end - 1) + 1
  // The engine reads the body with its line endings folded; anything else means the offsets are not the body's.
  if (from <= 0 || to < from || source.slice(from, to).replace(/\r\n/g, '\n') !== node.value) return new Error('The frontmatter could not be located in the note. Edit it in the source.')
  if (node.format !== 'yaml' && node.format !== 'toml' && node.format !== 'json') return new Error(`Frontmatter in ${node.format} is edited in the source.`)
  return { format: node.format, from, to }
}

// Only YAML/TOML separation characters: a no-break space can end a plain value.
const trimEnd = (text: string, from: number, to: number): number => { while (to > from && /[ \t\r\n]/.test(text[to - 1])) to--; return to }
const trimLines = (text: string): string => text.replace(/[ \t\r\n]+$/, '')
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

function yamlEntries(text: string): Parsed | Error {
  if (!text.trim()) return { entries: [], end: text.length, values: {} }
  const document = parseDocument(text)
  if (document.errors.length) return new Error('The YAML frontmatter has errors. Fix it in the source first.')
  const map = document.contents
  // A block with only comments left is an empty mapping; new keys go after the comments.
  if (map === null) return { entries: [], end: yamlEnd(text), values: {} }
  if (!isMap(map) || map.flow) return new Error('Only a block YAML mapping can be edited here.')
  // An edit rewrites a whole entry, which would drop an anchor another key refers to.
  let linked = false
  visit(document, { Node: (_, node) => { if (isAlias(node) || ('anchor' in node && node.anchor)) linked = true } })
  if (linked) return new Error('The YAML frontmatter uses anchors or aliases. Edit it in the source.')
  const entries: Entry[] = []
  for (const pair of map.items) {
    // A `~` key is null to YAML but the empty string to the parsed map, so the two would not name the same entry.
    if (!isScalar(pair.key) || !pair.key.range || pair.key.value === null) return new Error('The frontmatter has a key that is not plain text.')
    const keyFrom = pair.key.range[0], keyTo = pair.key.range[1]
    if (keyFrom !== text.lastIndexOf('\n', keyFrom - 1) + 1) return new Error('The YAML frontmatter is indented. Edit it in the source.')
    const value = pair.value as { range?: [number, number, number] } | null
    // An empty value's range sits on a following comment; the entry then ends at its colon, so the comment keeps its space.
    const empty = !value?.range || value.range[0] === value.range[1]
    // `title: !!str` puts its tag between the colon and the empty range, where a splice would leave it behind.
    if (empty && pair.value && 'tag' in pair.value && pair.value.tag) return new Error('The YAML frontmatter has a tagged empty value. Edit it in the source.')
    const colon = text.indexOf(':', keyTo) + 1
    // `1:` and `"1":` are two keys to YAML but one property to the editor.
    const raw = pair.key.value
    if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') return new Error('The frontmatter has a key that is not plain text.')
    const name = String(raw)
    if (entries.some((entry) => entry.key === name)) return new Error(`The YAML frontmatter has ${name} twice. Edit it in the source.`)
    const valueFrom = empty ? colon : value.range![0]
    const valueTo = empty ? colon : Math.max(keyTo, trimEnd(text, valueFrom, value.range![1]))
    let commented = Boolean(pair.key.comment)
    // The value's own trailing comment lies after its range and survives a rewrite; any other comment is inside.
    const own = pair.value
    if (own) visit(own, { Node: (_, node) => { if (node.commentBefore || (node !== own && node.comment)) commented = true } })
    // A flow list or block scalar can hold its own comment inside its range: `[a, # note` or `>- # note`.
    if (own && 'comment' in own && own.comment && /(?:^|\s)#/.test(text.slice(valueFrom, valueTo))) commented = true
    // Each number's own token, so digits inside a plain string (`phrase 1`) cannot vouch for it.
    const numbers: string[] = []
    let tagged = false
    if (own) visit(own, { Node: (_, node) => {
      if (node.tag) tagged = true
      if (isScalar(node) && typeof node.value === 'number' && node.range) numbers.push(text.slice(node.range[0], node.range[1]))
    } })
    entries.push({ key: name, keyFrom, keyTo, valueFrom, valueTo, from: keyFrom, to: valueTo, commented, flow: isSeq(own) && own.flow === true, numbers, tagged })
  }
  return { entries, end: yamlEnd(text), values: record(document.toJS()) }
}

/** TOML's date and datetime literals: `T`, `t` or a space between date and time, `Z` or `z` for UTC. */
const TOML_DATE = /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/

/** New keys go before an explicit `...` end of the document. */
function yamlEnd(text: string): number { const terminator = /^\.\.\.(?:[ \t]+#.*)?[ \t]*\r?$/m.exec(text); return terminator ? terminator.index : text.length }

const TOML_KEY = /^([A-Za-z0-9_-]+|"(?:\\.|[^"\\\n])*"|'[^'\n]*')[ \t]*=/

function tomlEntries(text: string): Parsed | Error {
  let values: Record<string, unknown>
  try { values = parseToml(text) } catch { return new Error('The TOML frontmatter has errors. Fix it in the source first.') }
  const entries: Entry[] = []
  const lines = text.split('\n')
  let at = 0
  for (let index = 0; index < lines.length;) {
    const line = lines[index]
    if (/^\s*(?:#[^\n]*)?$/.test(line)) { at += line.length + 1; index++; continue }
    // Every value before here was read whole, so this `[` opens a table, not an array line.
    if (/^\s*\[/.test(line)) return { entries, end: at, values }
    const key = TOML_KEY.exec(line)
    if (!key) return new Error('The TOML frontmatter has a dotted or indented key. Edit it in the source.')
    // A value may run over several lines; one scan finds the line break that ends it outside brackets and strings.
    const length = tomlEntryLength(text.slice(at))
    const span = text.slice(at, at + length)
    let parsed: Record<string, unknown>
    try { parsed = parseToml(span.replace(/\r$/gm, '')) } catch { return new Error('The TOML frontmatter has errors. Fix it in the source first.') }
    const end = index + span.split('\n').length - 1
    const valueFrom = at + key[0].length + (/^[ \t]*/.exec(span.slice(key[0].length))?.[0].length ?? 0)
    // A trailing comment is not part of the value, so a rewrite keeps it.
    const comments = tomlComments(span)
    const trailing = comments.at(-1) ?? -1
    const valueEnd = at + (trailing >= span.lastIndexOf('\n') + 1 ? trailing : span.length)
    const name = Object.keys(parsed)[0] ?? ''
    const valueTo = trimEnd(text, valueFrom, valueEnd)
    // A date or datetime is edited as its literal: a Date drops digits past the millisecond.
    const literal = text.slice(valueFrom, valueTo)
    if (values[name] instanceof Date && /^\d{4}-\d{2}-\d{2}/.test(literal)) values[name] = literal
    entries.push({ key: name, keyFrom: at, keyTo: at + key[1].length, valueFrom, valueTo, from: at, to: trimEnd(text, at, valueEnd), commented: comments.some((start) => start < valueEnd - at) })
    at += span.length + 1
    index = end + 1
  }
  return { entries, end: text.length, values }
}

/** End of a quoted string opening at `index`; a multi-line one may close on up to two extra quotes (`"""a "q""""`). */
function tomlStringEnd(span: string, index: number): number {
  const char = span[index]
  const quote = span.startsWith(char.repeat(3), index) ? char.repeat(3) : char
  let end = index + quote.length
  while (end < span.length && !span.startsWith(quote, end) && (quote.length === 3 || span[end] !== '\n')) end += char === '"' && span[end] === '\\' ? 2 : 1
  end += quote.length
  if (quote.length === 3) for (let extra = 0; extra < 2 && span[end] === char; extra++) end++
  return end
}

/** Length of the entry starting the text: through the line break that ends it outside brackets and strings. */
function tomlEntryLength(text: string): number {
  let depth = 0
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"' || char === "'") { index = tomlStringEnd(text, index) - 1; continue }
    if (char === '#') { const end = text.indexOf('\n', index); if (end < 0) return text.length; index = end - 1; continue }
    if (char === '[' || char === '{') depth++
    else if (char === ']' || char === '}') depth--
    else if (char === '\n' && depth <= 0) return index
  }
  return text.length
}

/** Where each comment in the entry starts; strings, multi-line ones included, are skipped whole. */
function tomlComments(span: string): number[] {
  const starts: number[] = []
  for (let index = 0; index < span.length; index++) {
    const char = span[index]
    if (char === '#') { starts.push(index); index = span.indexOf('\n', index); if (index < 0) break; continue }
    if (char !== '"' && char !== "'") continue
    index = tomlStringEnd(span, index) - 1
  }
  return starts
}

/** End of the JSON value starting at `at`. Strings are skipped whole, so a bracket inside one does not count. */
function jsonValueEnd(text: string, at: number): number {
  let depth = 0
  for (let index = at; index < text.length; index++) {
    const char = text[index]
    if (char === '"') { index++; while (index < text.length && text[index] !== '"') index += text[index] === '\\' ? 2 : 1; if (depth === 0) return index + 1; continue }
    if (char === '{' || char === '[') depth++
    else if (char === '}' || char === ']') { if (depth === 0) return index; if (--depth === 0) return index + 1 }
    else if (depth === 0 && (char === ',' || /\s/.test(char))) return index
  }
  return text.length
}

function jsonEntries(text: string): Parsed | Error {
  let values: unknown
  try { values = JSON.parse(text || '{}') } catch { values = null }
  if (!values || typeof values !== 'object' || Array.isArray(values)) return new Error('The JSON frontmatter is not an object. Fix it in the source first.')
  const entries: Entry[] = []
  let at = text.indexOf('{') + 1
  for (;;) {
    while (/[\s,]/.test(text[at] ?? '')) at++
    if (text[at] !== '"') break
    const keyTo = jsonValueEnd(text, at)
    let valueFrom = text.indexOf(':', keyTo) + 1
    while (/\s/.test(text[valueFrom] ?? '')) valueFrom++
    const valueTo = jsonValueEnd(text, valueFrom)
    const key = JSON.parse(text.slice(at, keyTo)) as string
    // JSON.parse shows the last of two equal keys; an edit would find the first.
    if (entries.some((entry) => entry.key === key)) return new Error(`The JSON frontmatter has ${key} twice. Edit it in the source.`)
    entries.push({ key, keyFrom: at, keyTo, valueFrom, valueTo, from: at, to: valueTo, commented: false })
    at = valueTo
  }
  return { entries, end: text.length, values: record(values) }
}

const tomlKey = (key: string): string => /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)

function serializeValue(format: FrontmatterFormat, value: PropertyValue, type?: PropertyType): string {
  if (format === 'json') return JSON.stringify(value)
  // A date stays a date literal in TOML; YAML's core schema reads it as text either way.
  if (format === 'toml' && (type === 'date' || type === 'datetime') && typeof value === 'string' && TOML_DATE.test(value)) return value
  if (format === 'toml') return stringifyToml({ v: value }).trim().replace(/^v = /, '')
  return trimLines(stringifyYaml(value))
}

function serializeEntry(format: FrontmatterFormat, key: string, value: PropertyValue, type?: PropertyType, flow = false): string {
  if (format === 'json') return `${JSON.stringify(key)}: ${serializeValue(format, value, type)}`
  if (format === 'toml') return `${tomlKey(key)} = ${serializeValue(format, value, type)}`
  if (flow && Array.isArray(value)) return `${trimLines(stringifyYaml({ [key]: null })).replace(/: null$/, '')}: ${trimLines(stringifyYaml(value, { collectionStyle: 'flow', flowCollectionPadding: false }))}`
  // New lists go in block style, the form Obsidian writes.
  return trimLines(stringifyYaml({ [key]: value }))
}

function located(source: string): Located | Error | null {
  const body = frontmatterBody(source)
  if (!body || body instanceof Error) return body
  const text = source.slice(body.from, body.to)
  const parsed = body.format === 'yaml' ? yamlEntries(text) : body.format === 'toml' ? tomlEntries(text) : jsonEntries(text)
  // An empty body has no line break of its own; the opening fence's tells.
  return parsed instanceof Error ? parsed : { ...parsed, body, text, eol: text.includes('\r\n') || (!text.includes('\n') && source.slice(0, body.from).endsWith('\r\n')) ? '\r\n' : '\n' }
}

/** An edit inside the body: offsets move to the note, and new lines follow the note's line endings. */
const inBody = (found: Located, from: number, to: number, insert: string): SourceEdit => ({ from: found.body.from + from, to: found.body.from + to, insert: found.eol === '\n' ? insert : insert.replace(/\n/g, found.eol) })

/** True when a typed number keeps every digit as a JavaScript number. */
export function exactDecimal(text: string): boolean { const key = decimalKey(text.trim()); return key !== null && key === decimalKey(String(Number(text))) && exactNumber(Number(text)) }

/** A decimal as `digits` and `exponent` with zeros trimmed, so `1e3`, `1000` and `1_000` compare equal; null for anything else. */
function decimalKey(token: string): string | null {
  const match = /^([+-]?)(\d[\d_]*)?(?:\.([\d_]*))?(?:[eE]([+-]?\d+))?$/.exec(token)
  if (!match || (!match[2] && !match[3])) return null
  const whole = (match[2] ?? '').replace(/_/g, ''), fraction = (match[3] ?? '').replace(/_/g, '')
  const digits = `${whole}${fraction}`.replace(/^0+/, '')
  if (!digits) return '0'
  const exponent = Number(match[4] ?? 0) + whole.length - (`${whole}${fraction}`.length - digits.length)
  const trimmed = digits.replace(/0+$/, '')
  return `${match[1] === '-' ? '-' : ''}${trimmed}e${exponent}`
}

/**
 * Keys whose numbers did not survive parsing as written (`1e-400`, `0.123456789012345678`):
 * an editor would write the rounded value back, so their rows stay read-only.
 */
function numberTokens(found: Located, entry: Entry): string[] {
  if (entry.numbers) return entry.numbers
  // Strings are blanked so their digits do not count; only a standalone token is a number, not the digits of `v0.1`.
  const raw = found.text.slice(entry.valueFrom, entry.valueTo).replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'[^'\n]*'/g, '""')
  return [...raw.matchAll(/(?:^|[^\w.+-])([+-]?(?:\d[\d_]*)?\.?[\d_]+(?:[eE][+-]?\d+)?)(?![\w.])/g)].map((match) => match[1] ?? '')
}

function inexactKeys(found: Located): Set<string> {
  const keys = new Set<string>()
  for (const entry of found.entries) {
    if (entry.tagged) { keys.add(entry.key); continue }
    const value = found.values[entry.key]
    const numbers = (Array.isArray(value) ? value : [value]).filter((item): item is number => typeof item === 'number')
    if (!numbers.length) continue
    // Each token answers for one number, so an exact `0.1` cannot vouch for a rounded twin.
    const tokens = numberTokens(found, entry)
    // `1.0` or `1_000` would come back as `1` or `1000`, a TOML float as an integer.
    // Only a list is rewritten around untouched numbers; JSON has one number type.
    if (Array.isArray(value) && found.body.format !== 'json' && tokens.some((token) => String(Number(token)) !== token)) { keys.add(entry.key); continue }
    const written = tokens.map(decimalKey)
    if (numbers.some((number) => { const at = written.indexOf(decimalKey(String(number))); if (at < 0) return true; written.splice(at, 1); return false })) keys.add(entry.key)
  }
  return keys
}

/** The editable view of the frontmatter in one parse: its values and the keys whose numbers would be rewritten rounded. */
export function propertyState(source: string): { values: Record<string, unknown>; inexact: Set<string> } | Error {
  const found = located(source)
  if (found instanceof Error) return found
  return found ? { values: found.values, inexact: inexactKeys(found) } : { values: {}, inexact: new Set() }
}

export function inexactProperties(source: string): Set<string> { const state = propertyState(source); return state instanceof Error ? new Set() : state.inexact }

/** The frontmatter's top-level values as the editor sees them, or why it cannot edit them. */
export function propertyValues(source: string): Record<string, unknown> | Error {
  const found = located(source)
  return found instanceof Error ? found : found?.values ?? {}
}

/** Sets `key` to `value`, adding the key (or a YAML frontmatter) when it is missing. */
export function setProperty(source: string, key: string, value: PropertyValue, type?: PropertyType): SourceEdit | Error {
  if (!key.trim()) return new Error('A property needs a name.')
  const found = located(source)
  if (found instanceof Error) return found
  if (!found) {
    // After a byte order mark, and in the note's own line endings.
    const at = source.startsWith('\uFEFF') ? 1 : 0
    const block = `---\n${serializeEntry('yaml', key, value, type)}\n---\n${source.length > at ? '\n' : ''}`
    return { from: at, to: at, insert: source.includes('\r\n') ? block.replace(/\n/g, '\r\n') : block }
  }
  const { body, text, entries } = found
  const entry = entries.find((item) => item.key === key)
  // A bare TOML date stays a date whichever control edits it: other text is refused rather than written as a string.
  if (entry && body.format === 'toml' && TOML_DATE.test(text.slice(entry.valueFrom, entry.valueTo).trim())) {
    if (typeof value !== 'string' || !TOML_DATE.test(value)) return new Error(`${String(value)} is not a TOML date.`)
    type = value.length === 10 ? 'date' : 'datetime'
  }
  // TOML rolls `2026-02-31` over into March instead of refusing it.
  if (body.format === 'toml' && (type === 'date' || type === 'datetime') && typeof value === 'string' && !realDate(value)) return new Error(`${value} is not a calendar date.`)
  if (body.format === 'toml') { try { parseToml(serializeEntry('toml', key, value, type)) } catch { return new Error(`${String(value)} is not a valid ${type ?? 'value'} here.`) } }
  // A quoted TOML string that looks like a date stays a string; only a date literal is written bare.
  if (entry && body.format === 'toml' && /^["']/.test(text.slice(entry.valueFrom))) type = undefined
  if (entry) {
    // A rewrite of the whole entry would drop a comment inside it.
    if (body.format !== 'json' && entry.commented) return new Error(`${key} has comments in its value. Edit it in the source.`)
    if (body.format === 'json') return inBody(found, entry.valueFrom, entry.valueTo, serializeValue('json', value, type))
    // A trailing comment would end up on the last item of a new block list, so a new list is written in flow style.
    const flow = entry.flow || (Array.isArray(value) && body.format === 'yaml' && text.slice(entry.to, text.indexOf('\n', entry.to) >>> 0).includes('#'))
    return inBody(found, entry.from, entry.to, serializeEntry(body.format, key, value, type, flow))
  }
  if (Object.hasOwn(found.values, key)) return new Error(`${key} is a table. Edit it in the source.`)
  if (body.format === 'json') {
    const close = text.lastIndexOf('}')
    if (close < 0) return inBody(found, 0, text.length, `{\n  ${serializeEntry('json', key, value, type)}\n}\n`)
    const last = entries.at(-1)
    const indent = last ? /[ \t]*$/.exec(text.slice(0, last.from))?.[0] ?? '' : '  '
    return last ? inBody(found, last.to, last.to, `,\n${indent}${serializeEntry('json', key, value, type)}`)
      : inBody(found, close, close, `\n  ${serializeEntry('json', key, value, type)}\n`)
  }
  const before = text.slice(0, found.end)
  return inBody(found, found.end, found.end, `${before && !before.endsWith('\n') ? '\n' : ''}${serializeEntry(body.format, key, value, type)}\n`)
}

export function removeProperty(source: string, key: string): SourceEdit | Error {
  const found = located(source)
  if (found instanceof Error) return found
  const entry = found?.entries.find((item) => item.key === key)
  if (!found || !entry) return new Error(`No property ${key}.`)
  const { body, text } = found
  if (body.format === 'json') {
    // Take the comma on one side with the member, so the object stays valid.
    const after = /^\s*,[ \t]*\r?\n?[ \t]*/.exec(text.slice(entry.to))
    if (after) return inBody(found, entry.from, entry.to + after[0].length, '')
    const before = /,\s*$/.exec(text.slice(0, entry.from))
    return inBody(found, before ? before.index : entry.from, entry.to, '')
  }
  const lineEnd = text.indexOf('\n', entry.to)
  return inBody(found, entry.from, lineEnd < 0 ? text.length : lineEnd + 1, '')
}

export function renameProperty(source: string, key: string, name: string): SourceEdit | Error {
  if (!name.trim()) return new Error('A property needs a name.')
  const found = located(source)
  if (found instanceof Error) return found
  const entry = found?.entries.find((item) => item.key === key)
  if (!found || !entry) return new Error(`No property ${key}.`)
  if (Object.hasOwn(found.values, name)) return new Error(`A property ${name} already exists.`)
  const { format } = found.body
  const insert = format === 'json' ? JSON.stringify(name) : format === 'toml' ? tomlKey(name) : stringifyYaml({ [name]: null }).replace(/: null\n$/, '')
  return inBody(found, entry.keyFrom, entry.keyTo, insert)
}

const bare = (tag: string): string => tag.replace(/^#/, '')
/** The renamed form of `tag`, or null when it is neither `from` nor nested under it. */
export function renamedTag(tag: string, from: string, to: string): string | null {
  if (!tag || !from) return null
  if (tag === from) return to
  return tag.startsWith(`${from}/`) ? `${to}${tag.slice(from.length)}` : null
}

/**
 * A tag value with `from` renamed; Obsidian also reads a plain "a, b" string (not a list element) as several tags.
 * A token the rename makes a duplicate is dropped with its delimiter. Null when nothing changes.
 */
function renamedTagText(value: string, from: string, to: string, split: boolean): string | null {
  // A list element is one tag, as the picker and the inspector read it; only a plain string is split.
  const parts = split ? value.split(/(,\s*|\s+)/) : [value]
  const tokens = parts.filter((_, index) => index % 2 === 0).map((part) => { const renamed = renamedTag(bare(part), from, to); return { renamed: renamed !== null, text: renamed === null ? part : `${part.startsWith('#') ? '#' : ''}${renamed}` } })
  if (!tokens.some((token) => token.renamed)) return null
  // Only a tag the rename produced merges with its twin; duplicates that were already there stay.
  const produced = new Set(tokens.filter((token) => token.renamed).map((token) => bare(token.text)))
  const seen = new Set<string>()
  let next = ''
  tokens.forEach((token, index) => {
    const key = bare(token.text)
    if (token.text && produced.has(key) && seen.has(key)) return
    seen.add(key)
    next += (next && index > 0 ? parts[index * 2 - 1] : '') + token.text
  })
  return next
}

/** String tokens that are the value itself or a direct element of its array; comments and nested values are skipped. */
function directStrings(value: string, json: boolean): { at: number; raw: string; text: string; element: boolean }[] {
  const found: { at: number; raw: string; text: string; element: boolean }[] = []
  const open: string[] = []
  for (let index = 0; index < value.length; index++) {
    const char = value[index]
    if (char === '#') { const end = value.indexOf('\n', index); index = end < 0 ? value.length : end; continue }
    if (char === '[' || char === '{') { open.push(char); continue }
    if (char === ']' || char === '}') { open.pop(); continue }
    if (char !== '"' && char !== "'") continue
    // A multi-line TOML string is left alone.
    if (value.startsWith(char.repeat(3), index)) return []
    let end = index + 1
    while (end < value.length && value[end] !== char && value[end] !== '\n') end += char === '"' && value[end] === '\\' ? 2 : 1
    const raw = value.slice(index, end + 1)
    let text: string | null = raw.slice(1, -1)
    // Each format decodes its own escapes: TOML's `\U0000006F`, JSON's `\/`.
    if (char === '"') { try { text = json ? JSON.parse(raw) as string : (parseToml(`v = ${raw}`) as { v: string }).v } catch { text = null } }
    if (text !== null && (open.length === 0 || (open.length === 1 && open[0] === '['))) found.push({ at: index, raw, text, element: open.length === 1 })
    index = end
  }
  return found
}

/** The tag list after the rename when it would hold a tag twice, so the merged list replaces the entry. */
function mergedTags(value: unknown, from: string, to: string): Array<string | number> | null {
  // Other scalars (a year in the list) stay as they are; nested values make the list one the editor does not rewrite.
  // A multi-line string would come back as a block scalar that may not keep its trailing line breaks.
  if (!Array.isArray(value) || !value.every((item): item is string | number => (typeof item === 'string' && !item.includes('\n')) || typeof item === 'number')) return null
  const renamed = value.map((item) => typeof item === 'string' ? renamedTagText(item, from, to, false) ?? item : item)
  const produced = new Set(renamed.filter((item, index) => item !== value[index]).map((item) => bare(String(item))))
  const seen = new Set<string>()
  const merged = renamed.filter((item) => { if (typeof item !== 'string') return true; const key = bare(item); if (produced.has(key) && seen.has(key)) return false; seen.add(key); return true })
  return merged.length < renamed.length ? merged : null
}

/** Edits that rename tag `from` to `to` in the `tags` (or legacy `tag`) frontmatter value; other keys stay untouched. */
export function frontmatterTagEdits(source: string, from: string, to: string): SourceEdit[] {
  const found = located(source)
  if (!found || found instanceof Error) return []
  const { body, text, entries } = found
  const edits: SourceEdit[] = []
  for (const entry of entries.filter((item) => item.key === 'tags' || item.key === 'tag')) {
    // A merge rewrites the whole entry, so an entry with a comment keeps its tokens (and the duplicate) instead.
    // A merge rewrites the whole list, so a list with a rounded number keeps its tokens instead.
    // Numbers and YAML tags (`!custom`) would not keep their spelling through a rewrite of the whole list.
    const raw = text.slice(entry.valueFrom, entry.valueTo)
    const respelled = numberTokens(found, entry).some((token) => String(Number(token)) !== token)
    const merged = entry.commented || entry.tagged || respelled || inexactKeys(found).has(entry.key) || (body.format === 'yaml' && raw.includes('!')) ? null : mergedTags(found.values[entry.key], from, to)
    if (merged) {
      edits.push(body.format === 'json' ? inBody(found, entry.valueFrom, entry.valueTo, JSON.stringify(merged)) : inBody(found, entry.from, entry.to, serializeEntry(body.format, entry.key, merged, undefined, entry.flow)))
      continue
    }
    if (body.format === 'yaml') {
      const document = parseDocument(text)
      const pair = isMap(document.contents) ? document.contents.items.find((item) => isScalar(item.key) && item.key.value === entry.key) : undefined
      const list = isSeq(pair?.value)
      for (const node of isSeq(pair?.value) ? pair.value.items : [pair?.value]) {
        const edit = isScalar(node) ? yamlTagEdit(node, from, to, !list) : null
        if (edit) edits.push(inBody(found, edit.from, edit.to, edit.insert))
      }
      continue
    }
    for (const token of directStrings(text.slice(entry.valueFrom, entry.valueTo), body.format === 'json')) {
      const renamed = renamedTagText(token.text, from, to, !token.element)
      // TOML escapes control characters JSON writes as they are.
      if (renamed !== null) edits.push(inBody(found, entry.valueFrom + token.at, entry.valueFrom + token.at + token.raw.length, body.format === 'json' ? JSON.stringify(renamed) : serializeValue('toml', renamed)))
    }
  }
  return edits
}

function yamlTagEdit(scalar: Scalar, from: string, to: string, split: boolean): SourceEdit | null {
  // A block scalar's range runs over its closing line break, so it is not rewritten.
  if (typeof scalar.value !== 'string' || !scalar.range || scalar.type === 'BLOCK_LITERAL' || scalar.type === 'BLOCK_FOLDED') return null
  const next = renamedTagText(scalar.value, from, to, split)
  if (next === null) return null
  const plain = trimLines(stringifyYaml(next))
  // A line break inside single quotes would need continuation indentation; double quotes escape it.
  const insert = scalar.type === 'QUOTE_SINGLE' && !next.includes('\n') ? `'${next.replaceAll("'", "''")}'` : scalar.type === 'QUOTE_DOUBLE' || plain !== next ? JSON.stringify(next) : next
  return { from: scalar.range[0], to: scalar.range[1], insert }
}

/** A number the parser may already have rounded (past 2^53) cannot be written back as it stood. */
const exactNumber = (value: number): boolean => Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))
const isListValue = (value: unknown): boolean => Array.isArray(value) && value.every((item) => (typeof item === 'string' && !item.includes('\n')) || (typeof item === 'number' && exactNumber(item)))
const ASSIGNED: Record<string, PropertyType> = { multitext: 'list', tags: 'list', aliases: 'list', number: 'number', checkbox: 'checkbox', date: 'date', datetime: 'datetime', text: 'text' }
const FITS: Record<PropertyType, (value: unknown) => boolean> = {
  list: (value) => isListValue(value) || typeof value === 'string',
  number: (value) => typeof value === 'number' && exactNumber(value),
  checkbox: (value) => typeof value === 'boolean',
  date: (value) => typeof value === 'string' || value instanceof Date,
  datetime: (value) => typeof value === 'string' || (value instanceof Date && !dateText(value).includes('.')),
  text: (value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean',
}

/**
 * The editor a value gets: Obsidian's assigned type when the value fits it, else one read from the value.
 * Null for a value no editor can write back unchanged (nested objects, multi-line text): it stays read-only.
 */
export function propertyType(value: unknown, assigned?: string): PropertyType | null {
  if (typeof value === 'string' && value.includes('\n')) return null
  // A TOML local time has no date part, so no date editor can write it back.
  if (value instanceof Date && !/^\d{4}-\d{2}-\d{2}/.test(dateText(value))) return null
  const type = assigned === undefined ? undefined : ASSIGNED[assigned]
  if (type && (value === null || value === undefined || FITS[type](value))) return type
  if (Array.isArray(value)) return isListValue(value) ? 'list' : null
  if (typeof value === 'boolean') return 'checkbox'
  if (typeof value === 'number') return exactNumber(value) ? 'number' : null
  // A TOML local time has no date part and no editor that writes it back as a time.
  // A fraction may have had more digits than a Date keeps, so such a timestamp is not offered for editing.
  if (value instanceof Date) { const text = dateText(value); return text.length === 10 ? 'date' : /^\d{4}-\d{2}-\d{2}T/.test(text) && !text.includes('.') ? 'datetime' : null }
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'date' : /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}/.test(value) ? 'datetime' : 'text'
  return value === null || value === undefined ? 'text' : null
}

function realDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  if (!match) return true
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return day.getUTCMonth() === Number(match[2]) - 1 && day.getUTCDate() === Number(match[3])
}

/** A TOML date (smol-toml's `TomlDate`); its ISO text pads whole seconds with `.000`, which is dropped again. */
export function dateText(value: Date): string { return value.toISOString().replace(/\.000(?=Z|[+-]\d|$)/, '') }
