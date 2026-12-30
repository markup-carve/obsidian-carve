import type { CarveMetadata } from './metadata.js'
import { ORIGIN_ATTRIBUTE } from './render.js'

/**
 * The `carve-query` fence: a read-only list of indexed Carve notes. One
 * `key: value` per line; filters combine with AND.
 */
export const QUERY_LANGUAGE = 'carve-query'
// Only boxes renderQueries made: an authored element can carry any class or data attribute.
const definitions = new WeakMap<Element, string>()

type Condition = { key: string; op: 'has' | '=' | '!='; value: string }
export interface CarveQuery {
  tags: string[]
  folders: string[]
  where: Condition[]
  sort: { field: string; descending: boolean } | null
  limit: number | null
  fields: string[]
  /** Null until a `format` line sets it. */
  format: 'list' | 'table' | null
}
export interface QueryRow { path: string; name: string; values: string[] }
export interface QueryResult { columns: string[]; rows: QueryRow[]; format: 'list' | 'table'; errors: string[] }

const WHERE = /^([^\s=!]+)\s*(?:(!?=)\s*(.*))?$/

function addLine(query: CarveQuery, key: string, value: string): string | null {
  switch (key) {
    case 'tag': query.tags.push(value.replace(/^#/, '').toLocaleLowerCase()); return null
    case 'folder': query.folders.push(value.replace(/^\/+|\/+$/g, '')); return null
    case 'where': {
      const match = WHERE.exec(value)
      if (!match) return `where: expected "key", "key = value" or "key != value", got "${value}"`
      query.where.push({ key: match[1], op: (match[2] ?? 'has') as Condition['op'], value: (match[3] ?? '').trim() })
      return null
    }
    case 'sort': {
      const [field, direction = 'asc', ...rest] = value.split(/\s+/)
      if (!field || rest.length || !/^(?:asc|desc)$/i.test(direction)) return `sort: expected "field" or "field asc|desc", got "${value}"`
      query.sort = { field, descending: direction.toLowerCase() === 'desc' }
      return null
    }
    case 'limit':
      if (!/^\d+$/.test(value)) return `limit: expected a whole number, got "${value}"`
      query.limit = Number(value)
      return null
    case 'fields': query.fields = value.split(',').map((field) => field.trim()).filter(Boolean); return null
    case 'format':
      if (value !== 'list' && value !== 'table') return `format: expected "list" or "table", got "${value}"`
      query.format = value
      return null
    default: return `Unknown query key "${key}"`
  }
}

export function parseQuery(text: string): { query: CarveQuery; errors: string[] } {
  const query: CarveQuery = { tags: [], folders: [], where: [], sort: null, limit: null, fields: [], format: null }
  const errors: string[] = []
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.trim()
    if (line === '' || line.startsWith('%')) continue
    const colon = line.indexOf(':')
    const error = colon < 1 ? `expected "key: value"` : addLine(query, line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
    if (error) errors.push(`Line ${index + 1}: ${error}`)
  }
  return { query, errors }
}

const folderOf = (path: string): string => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.crv$/i, '')

function scalars(value: unknown, path = new Set<unknown>()): string[] {
  if (value === null || value === undefined) return []
  // YAML aliases can make a list hold itself; a list repeated by an alias is still listed each time.
  if (Array.isArray(value)) {
    if (path.has(value)) return []
    path.add(value)
    const flat = value.flatMap((item) => scalars(item, path))
    path.delete(value)
    return flat
  }
  if (value instanceof Date) return [value.toISOString().slice(0, 10)]
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return [String(value)]
  try { return [JSON.stringify(value)] } catch { return [] }
}

/** Inline `#tags` and the `tags` or `tag` frontmatter key, lower-cased; a plain string can hold several tags. */
function noteTags(data: CarveMetadata): string[] {
  const listed = [data.properties.tags, data.properties.tag].flatMap((value) => typeof value === 'string' ? value.split(/[,\s]+/).filter(Boolean) : scalars(value))
  return [...data.tags, ...listed].map((tag) => tag.replace(/^#/, '').toLocaleLowerCase())
}

/** The text of `field` for a note: a built-in field first, then a frontmatter key. */
export function fieldValues(path: string, data: CarveMetadata, field: string): string[] {
  switch (field) {
    case 'name': return [nameOf(path)]
    case 'path': return [path]
    case 'folder': return [folderOf(path)]
    case 'tags': return [...new Set(noteTags(data))]
    default: return Object.hasOwn(data.properties, field) ? scalars(data.properties[field]) : []
  }
}

function matches(path: string, data: CarveMetadata, query: CarveQuery): boolean {
  const tags = noteTags(data)
  if (!query.tags.every((tag) => tags.some((own) => own === tag || own.startsWith(`${tag}/`)))) return false
  if (!query.folders.every((folder) => folder === '' || path.startsWith(`${folder}/`))) return false
  // `where` reads frontmatter only, so a key named like a built-in field is still the author's.
  return query.where.every(({ key, op, value }) => {
    const values = Object.hasOwn(data.properties, key) ? scalars(data.properties[key]) : []
    if (op === 'has') return values.length > 0
    const equal = values.includes(value)
    return op === '=' ? equal : !equal
  })
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function runQuery(query: CarveQuery, notes: Iterable<readonly [string, CarveMetadata]>): QueryRow[] {
  const sortField = query.sort?.field ?? 'path'
  const rows = [...notes].filter(([path, data]) => matches(path, data, query)).map(([path, data]) => ({
    path, name: nameOf(path), sortKey: fieldValues(path, data, sortField).join(', '),
    values: query.fields.map((field) => fieldValues(path, data, field).join(', ')),
  }))
  // Notes without the sort key go last in either direction.
  rows.sort((a, b) => (a.sortKey === '') !== (b.sortKey === '') ? (a.sortKey === '' ? 1 : -1)
    : (query.sort?.descending ? -1 : 1) * collator.compare(a.sortKey, b.sortKey) || collator.compare(a.path, b.path))
  return rows.slice(0, query.limit ?? rows.length).map(({ path, name, values }) => ({ path, name, values }))
}

export function evaluateQuery(text: string, notes: Iterable<readonly [string, CarveMetadata]>): QueryResult {
  const { query, errors } = parseQuery(text)
  return { columns: query.fields, rows: errors.length ? [] : runQuery(query, notes), format: query.format ?? (query.fields.length ? 'table' : 'list'), errors }
}

const encodePath = (path: string): string => path.split('/').map((segment) => encodeURIComponent(segment)).join('/')

function noteLink(parent: HTMLElement, row: QueryRow): void {
  parent.createEl('a', { cls: ['carve-wikilink', 'internal-link'], text: row.name, attr: { href: `/${encodePath(row.path)}` } })
}

/** The result as a table or list; links are vault-root wiki links the reading view already wires. */
export function queryElement(result: QueryResult): HTMLElement {
  const box = createDiv({ cls: 'carve-query' })
  if (result.errors.length) {
    for (const error of result.errors) box.createDiv({ cls: 'carve-query-error', text: error })
    return box
  }
  if (!result.rows.length) { box.createDiv({ cls: 'carve-query-empty', text: 'No notes match this query.' }); return box }
  if (result.format === 'list') {
    const list = box.createEl('ul')
    for (const row of result.rows) noteLink(list.createEl('li'), row)
    return box
  }
  const table = box.createEl('table')
  const head = table.createEl('thead').createEl('tr')
  for (const column of ['Note', ...result.columns]) head.createEl('th', { text: column, attr: { scope: 'col' } })
  const body = table.createEl('tbody')
  for (const row of result.rows) {
    const line = body.createEl('tr')
    noteLink(line.createEl('td'), row)
    for (const value of row.values) line.createEl('td', { text: value })
  }
  return box
}

/** Replaces every `carve-query` fence in `root` with its result. */
export function renderQueries(root: HTMLElement, notes: () => Iterable<readonly [string, CarveMetadata]>): void {
  for (const code of Array.from(root.querySelectorAll<HTMLElement>(`pre > code.language-${QUERY_LANGUAGE}`))) {
    const fence = code.parentElement
    if (!fence) continue
    const result = queryElement(evaluateQuery(code.textContent ?? '', notes()))
    definitions.set(result, code.textContent ?? '')
    // Block links, Live split's caret sync and an include's origin all read these.
    for (const name of ['id', 'data-source-line', ORIGIN_ATTRIBUTE]) {
      const value = fence.getAttribute(name) ?? code.getAttribute(name)
      if (value !== null) result.setAttribute(name, value)
    }
    fence.replaceWith(result)
  }
}

/** Re-evaluates rendered results in place, so the rest of the preview keeps its scroll and state. */
export function refreshQueries(root: HTMLElement, notes: () => Iterable<readonly [string, CarveMetadata]>): void {
  for (const box of Array.from(root.querySelectorAll<HTMLElement>('.carve-query'))) {
    const definition = definitions.get(box)
    if (definition !== undefined) box.replaceChildren(...Array.from(queryElement(evaluateQuery(definition, notes())).childNodes))
  }
}
