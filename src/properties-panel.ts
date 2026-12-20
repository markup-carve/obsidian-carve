import { Notice } from 'obsidian'
import type { CarveView } from './main.js'
import { renderPropertyValue } from './reading-decorate.js'
import { dateText, frontmatterProblem, propertyType, removeProperty, renameProperty, setProperty, type PropertyType, type PropertyValue, type SourceEdit } from './properties.js'
import { textInputModal } from './text-input-modal.js'

/** One edit to the note's frontmatter, computed against the buffer as it is now; a refused edit says why. */
function edit(view: CarveView, make: (source: string) => SourceEdit | Error): void {
  let failure: Error | null = null
  view.rewriteSource((source) => { const result = make(source); if (result instanceof Error) { failure = result; return [] } return [result] })
  if (failure) new Notice((failure as Error).message)
}

const EMPTY: Record<PropertyType, PropertyValue> = { text: '', number: 0, checkbox: false, date: '', datetime: '', list: [] }

function valueEditor(view: CarveView, parent: HTMLElement, key: string, value: unknown, type: PropertyType): void {
  const set = (next: PropertyValue): void => edit(view, (source) => setProperty(source, key, next, type))
  const text = value instanceof Date ? dateText(value) : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
  if (type === 'list') {
    const items = Array.isArray(value) ? value.map(String) : text ? [text] : []
    const pills = parent.createDiv({ cls: 'carve-property-pills' })
    items.forEach((item, index) => {
      const pill = pills.createSpan({ cls: 'carve-property-pill', text: key === 'tags' ? `#${item.replace(/^#/, '')}` : item })
      pill.createEl('button', { cls: 'carve-property-remove', text: '×', attr: { 'aria-label': `Remove ${item}` } }).addEventListener('click', () => set(items.filter((_, at) => at !== index)))
    })
    const input = pills.createEl('input', { type: 'text', attr: { 'aria-label': `Add to ${key}`, placeholder: 'Add' } })
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && input.value.trim()) { event.preventDefault(); set([...items, input.value.trim().replace(key === 'tags' ? /^#/ : /^$/, '')]) } })
    return
  }
  if (type === 'checkbox') {
    const box = parent.createEl('input', { type: 'checkbox', attr: { 'aria-label': key } })
    box.checked = value === true
    box.addEventListener('change', () => set(box.checked))
    return
  }
  const input = parent.createEl('input', { type: type === 'datetime' ? 'datetime-local' : type, attr: { 'aria-label': key } })
  input.value = type === 'datetime' ? text.slice(0, 16) : text
  // Committed on change, not per keystroke: every edit redraws the inspector.
  input.addEventListener('change', () => {
    if (type !== 'number') { set(input.value); return }
    const number = Number(input.value)
    if (input.value.trim() && Number.isFinite(number)) set(number); else new Notice(`${key} needs a number.`)
  })
}

/** Editable frontmatter: values by type, keys renamed in place, keys added and removed. */
export function drawProperties(view: CarveView, parent: HTMLElement, properties: Record<string, unknown>, types: Readonly<Record<string, string>>): void {
  const entries = Object.entries(properties)
  const problem = frontmatterProblem(view.getViewData())
  if (problem) {
    parent.createEl('h3', { text: 'Properties' }); const list = parent.createEl('dl')
    for (const [key, value] of entries) { list.createEl('dt', { text: key }); renderPropertyValue(list.createEl('dd'), key, value) }
    parent.createEl('p', { cls: 'carve-property-note', text: problem })
    return
  }
  parent.createEl('h3', { text: 'Properties' })
  const list = parent.createDiv({ cls: 'carve-properties' })
  for (const [key, value] of entries) {
    const row = list.createDiv({ cls: 'carve-property' })
    const name = row.createEl('input', { type: 'text', cls: 'carve-property-key', attr: { 'aria-label': 'Property name' } })
    name.value = key
    name.addEventListener('change', () => { const next = name.value.trim(); if (next && next !== key) edit(view, (source) => renameProperty(source, key, next)); else name.value = key })
    const cell = row.createDiv({ cls: 'carve-property-value' })
    const type = propertyType(value, types[key])
    // A nested table or object has no editor here; it stays as text and is edited in the source.
    if (type === null) renderPropertyValue(cell, key, value)
    else valueEditor(view, cell, key, value, type)
    row.createEl('button', { cls: 'carve-property-remove', text: '×', attr: { 'aria-label': `Remove ${key}` } }).addEventListener('click', () => edit(view, (source) => removeProperty(source, key)))
  }
  parent.createEl('button', { cls: 'carve-property-add', text: 'Add property' }).addEventListener('click', () => {
    void textInputModal(view.app, 'Property name').then((answer) => {
      const key = answer?.trim()
      if (!key) return
      if (key in properties) { new Notice(`A property ${key} already exists.`); return }
      const type = propertyType(undefined, types[key]) ?? 'text'
      edit(view, (source) => setProperty(source, key, EMPTY[type], type))
    })
  })
}
