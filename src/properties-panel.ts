import { Notice } from 'obsidian'
import type { CarveView } from './main.js'
import { renderPropertyValue } from './reading-decorate.js'
import { dateText, exactDecimal, propertyState, propertyType, propertyValues, removeProperty, renameProperty, setProperty, type PropertyType, type PropertyValue, type SourceEdit } from './properties.js'
import { textInputModal } from './text-input-modal.js'

/** One edit to the note's frontmatter, computed against the buffer as it is now; a refused edit says why. */
function edit(view: CarveView, make: (source: string) => SourceEdit | Error): boolean {
  let failure: Error | null = null
  view.rewriteSource((source) => { const result = make(source); if (result instanceof Error) { failure = result; return [] } return [result] })
  if (failure) new Notice((failure as Error).message)
  else view.redrawInspector()
  return failure === null
}

const EMPTY: Record<PropertyType, PropertyValue> = { text: '', number: 0, checkbox: false, date: '', datetime: '', list: [] }

/** The property as the buffer holds it now, or why a control drawn for an older state must not write it. */
function stillShown(source: string, key: string, type: PropertyType, assigned: string | undefined): Error | null {
  const state = propertyState(source)
  if (state instanceof Error) return state
  if (!Object.hasOwn(state.values, key) || state.inexact.has(key) || propertyType(state.values[key], assigned) !== type) return new Error(`${key} changed in the source. Edit it there.`)
  return null
}

function valueEditor(view: CarveView, parent: HTMLElement, key: string, value: unknown, type: PropertyType, assigned: string | undefined): void {
  // The source may have changed under a held preview; a value that is no longer editable is not overwritten.
  const set = (next: PropertyValue): boolean => edit(view, (source) => stillShown(source, key, type, assigned) ?? setProperty(source, key, next, type))
  const text = value instanceof Date ? dateText(value) : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
  if (type === 'list') {
    // Elements keep their own type, so removing one pill does not turn the numbers around it into text.
    const listOf = (current: unknown): Array<string | number> => Array.isArray(current) ? current.filter((item): item is string | number => typeof item === 'string' || typeof item === 'number')
      : typeof current === 'string' && current ? (key === 'tags' || key === 'tag' ? current.split(/[,\s]+/).filter(Boolean) : [current]) : []
    // The list is read again from the buffer at edit time: a held preview may not have redrawn since the last pill edit.
    const change = (next: (items: Array<string | number>) => Array<string | number>): boolean => edit(view, (source) => {
      const state = propertyState(source)
      if (state instanceof Error) return state
      // The source may have changed under a held preview; a list that is no longer editable is not rewritten.
      const current = state.values[key]
      if (current === undefined || state.inexact.has(key) || propertyType(current, 'multitext') !== 'list') return new Error(`${key} changed in the source. Edit it there.`)
      return setProperty(source, key, next(listOf(current)), type)
    })
    const items = listOf(value)
    const pills = parent.createDiv({ cls: 'carve-property-pills' })
    for (const [position, item] of items.entries()) {
      const pill = pills.createSpan({ cls: 'carve-property-pill', text: key === 'tags' ? `#${String(item).replace(/^#/, '')}` : String(item) })
      // The clicked occurrence, when the list still holds it there; else the first equal one.
      pill.createEl('button', { cls: 'carve-property-remove', text: '×', attr: { 'aria-label': `Remove ${String(item)}` } }).addEventListener('click', () => change((current) => { const at = current[position] === item ? position : current.indexOf(item); return at < 0 ? current : current.filter((_, index) => index !== at) }))
    }
    const input = pills.createEl('input', { type: 'text', attr: { 'aria-label': `Add to ${key}`, placeholder: 'Add' } })
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !input.value.trim()) return
      event.preventDefault()
      const added = input.value.trim().replace(key === 'tags' ? /^#/ : /^$/, '')
      if (change((current) => [...current, added])) input.value = ''
    })
    return
  }
  if (type === 'checkbox') {
    const box = parent.createEl('input', { type: 'checkbox', attr: { 'aria-label': key } })
    box.checked = value === true
    // A refused edit puts the control back, so the row keeps showing what the note holds.
    box.addEventListener('change', () => { if (!set(box.checked)) box.checked = value === true })
    return
  }
  // The picker holds minutes and no offset, so a value with seconds or an offset is edited as text instead of being cut.
  // A picker blanks a value it cannot hold (`2025-02-30`), so only a real calendar day gets one.
  const realTime = (time: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  const realDay = (day: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day)
  const picker = type === 'datetime' ? (!text || (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) && realDay(text.slice(0, 10)) && realTime(text.slice(11))) ? 'datetime-local' : 'text') : type === 'date' && text && !realDay(text) ? 'text' : type
  const input = parent.createEl('input', { type: picker, attr: { 'aria-label': key } })
  input.value = text
  // Committed on change, not per keystroke: every edit redraws the inspector.
  input.addEventListener('change', () => {
    const number = Number(input.value)
    // Past 2^53 the number would be saved rounded.
    if (type === 'number' && !(input.value.trim() && Number.isFinite(number) && exactDecimal(input.value))) { new Notice(`${key} needs a number that can be stored exactly.`); input.value = text; return }
    if (!set(type === 'number' ? number : input.value)) input.value = text
  })
}

/** Editable frontmatter: values by type, keys renamed in place, keys added and removed. */
export function drawProperties(view: CarveView, parent: HTMLElement, shown: Record<string, unknown>, types: Readonly<Record<string, string>>): void {
  // Read from the buffer itself: the rendered metadata shows an empty or broken block as raw text.
  const state = propertyState(view.getViewData())
  if (state instanceof Error) {
    parent.createEl('h3', { text: 'Properties' }); const list = parent.createEl('dl')
    for (const [key, value] of Object.entries(shown)) { list.createEl('dt', { text: key }); renderPropertyValue(list.createEl('dd'), key, value) }
    parent.createEl('p', { cls: 'carve-property-note', text: state.message })
    return
  }
  const { values: properties, inexact } = state
  const entries = Object.entries(properties)
  parent.createEl('h3', { text: 'Properties' })
  const list = parent.createDiv({ cls: 'carve-properties' })
  for (const [key, value] of entries) {
    const row = list.createDiv({ cls: 'carve-property' })
    const type = inexact.has(key) ? null : propertyType(value, types[key.toLowerCase()])
    // A nested, multi-line or rounded value has no editor here; its row is read-only and is edited in the source.
    if (type === null) {
      row.createSpan({ cls: 'carve-property-key', text: key })
      renderPropertyValue(row.createDiv({ cls: 'carve-property-value' }), key, value)
      continue
    }
    const name = row.createEl('input', { type: 'text', cls: 'carve-property-key', attr: { 'aria-label': 'Property name' } })
    name.value = key
    name.addEventListener('change', () => { const next = name.value.trim(); if (!next || next === key || !edit(view, (source) => stillShown(source, key, type, types[key.toLowerCase()]) ?? renameProperty(source, key, next))) name.value = key })
    valueEditor(view, row.createDiv({ cls: 'carve-property-value' }), key, value, type, types[key.toLowerCase()])
    row.createEl('button', { cls: 'carve-property-remove', text: '×', attr: { 'aria-label': `Remove ${key}` } }).addEventListener('click', () => edit(view, (source) => stillShown(source, key, type, types[key.toLowerCase()]) ?? removeProperty(source, key)))
  }
  parent.createEl('button', { cls: 'carve-property-add', text: 'Add property' }).addEventListener('click', () => {
    void textInputModal(view.app, 'Property name').then((answer) => {
      const key = answer?.trim()
      if (!key) return
      const type = propertyType(undefined, types[key.toLowerCase()]) ?? 'text'
      // Checked on the buffer as it is now: a sync may have added the key while the dialog was open.
      edit(view, (source) => { const current = propertyValues(source); return current instanceof Error ? current : Object.hasOwn(current, key) ? new Error(`A property ${key} already exists.`) : setProperty(source, key, EMPTY[type], type) })
    })
  })
}
