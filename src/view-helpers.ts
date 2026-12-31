import { FuzzySuggestModal, Menu, Notice, TFile, normalizePath, type FuzzyMatch } from 'obsidian'
import type CarvePlugin from './main.js'
import type { CarveView } from './main.js'
import type { Diagnostic } from '@markup-carve/carve'
import { straightQuotes, type CarveMetadata } from './metadata.js'
import type { IncludeDiagnostic } from './includes.js'
import { renderPropertyValue } from './reading-decorate.js'
import { scrollToElement } from './page-headings.js'
import { outgoingLinks } from './link-audit.js'
import { resolveVaultPath } from './includes.js'
import { safeDecodeURIComponent } from './render.js'
import { drawProperties } from './properties-panel.js'
import { vaultTags } from './vault-lists.js'

interface CarveSearchEntry { path: string; searchable: string }
export function showIssueNotice(issues: readonly Diagnostic[]): void { if (issues.length) new Notice(issues.map((entry) => entry.message).join('\n'), 10000) }
export class CarveSearchModal extends FuzzySuggestModal<CarveSearchEntry> {
  constructor(private plugin: CarvePlugin) { super(plugin.app); this.setPlaceholder('Search Carve files, headings, and tags…') }
  getItems(): CarveSearchEntry[] { return [...this.plugin.index.all()].map(([path, data]) => ({ path, searchable: `${path} ${data.headings.map((heading) => heading.text).join(' ')} ${vaultTags(new Map([[path, data]])).map((tag) => `#${tag}`).join(' ')}` })) }
  // Straight and curly quotes find each other; the list still shows the heading as written.
  getSuggestions(query: string): FuzzyMatch<CarveSearchEntry>[] { return super.getSuggestions(straightQuotes(query)) }
  getItemText(item: CarveSearchEntry): string { return straightQuotes(item.searchable) }
  renderSuggestion(match: FuzzyMatch<CarveSearchEntry>, el: HTMLElement): void { el.createDiv({ text: match.item.path }); el.createDiv({ cls: 'suggestion-note', text: match.item.searchable.slice(match.item.path.length).trim() }) }
  onChooseItem(item: CarveSearchEntry): void { void this.plugin.openCarve(item.path) }
}

export interface AuditEntry { path: string; text: string; note: string; offset?: number }
export class LinkAuditModal extends FuzzySuggestModal<AuditEntry> {
  constructor(private plugin: CarvePlugin, private entries: AuditEntry[], placeholder: string) { super(plugin.app); this.setPlaceholder(placeholder) }
  getItems(): AuditEntry[] { return this.entries }
  getItemText(item: AuditEntry): string { return `${item.text} ${item.note}` }
  renderSuggestion(match: FuzzyMatch<AuditEntry>, el: HTMLElement): void { el.createDiv({ text: match.item.text }); el.createDiv({ cls: 'suggestion-note', text: match.item.note }) }
  onChooseItem(item: AuditEntry): void { void this.plugin.openCarve(item.path, item.offset) }
}

export function drawDiagnostics(parent: HTMLElement, diagnostics: readonly IncludeDiagnostic[], suppressed: number): void {
  if (!diagnostics.length) return
  const box = parent.createDiv({ cls: 'carve-include-diagnostics', attr: { role: 'status', 'aria-live': 'polite', 'aria-label': 'Include warnings' } })
  box.createDiv({ cls: 'carve-include-diagnostics-title', text: `${diagnostics.length} include warning${diagnostics.length === 1 ? '' : 's'}` })
  const list = box.createEl('ul')
  for (const diagnostic of diagnostics) {
    const item = list.createEl('li', { cls: `carve-include-${diagnostic.rule}` })
    item.createSpan({ cls: 'carve-include-diagnostic-where', text: `${diagnostic.file ?? ''}:${diagnostic.line}:${diagnostic.column}` })
    item.createSpan({ cls: 'carve-include-diagnostic-message', text: ` ${diagnostic.message}` })
  }
  if (suppressed > 0) box.createDiv({ cls: 'carve-include-diagnostics-more', text: `${suppressed} further warning${suppressed === 1 ? '' : 's'} not shown.` })
}

export function drawInspector(view: CarveView, parent: HTMLElement, metadata: CarveMetadata): void {
  const properties = Object.entries(metadata.properties)
  if (view.file) drawProperties(view, parent, metadata.properties, view.plugin.propertyTypes)
  else if (properties.length) {
    parent.createEl('h3', { text: 'Properties' }); const list = parent.createEl('dl')
    for (const [key, value] of properties) { list.createEl('dt', { text: key }); renderPropertyValue(list.createEl('dd'), key, value) }
  }
  if (metadata.tags.length) {
    parent.createEl('h3', { text: 'Tags' }); const tags = parent.createDiv({ cls: 'carve-tags' })
    for (const tag of metadata.tags) tags.createSpan({ cls: 'tag', text: `#${tag}` }).addEventListener('contextmenu', (event) => {
      event.preventDefault()
      new Menu().addItem((item) => item.setTitle('Rename tag…').setIcon('pencil').onClick(() => void view.plugin.renameTag(tag))).showAtMouseEvent(event)
    })
  }
  if (metadata.headings.length) {
    parent.createEl('h3', { text: 'Outline' }); const outline = parent.createEl('ul', { cls: 'carve-outline' })
    for (const [index, heading] of metadata.headings.entries()) outline.createEl('li', { cls: `carve-outline-level-${heading.level}` }).createEl('button', { text: heading.text }).addEventListener('click', () => { const target = view.headingElement(index); if (target) scrollToElement(target, { behavior: 'smooth' }) })
  }
  if (view.file) {
    const outgoing = outgoingLinks(metadata, view.file.path,
      (target, source) => view.plugin.resolveWiki(target, source)?.path ?? null,
      (target, source) => view.plugin.resolveWiki(target, source)?.path ?? view.app.metadataCache.getFirstLinkpathDest(safeDecodeURIComponent(target), source)?.path ?? null,
      (target, source) => {
        const path = resolveVaultPath(target, source)
        return path && view.app.vault.getAbstractFileByPath(path) instanceof TFile ? path : null
      })
    if (outgoing.length) {
      parent.createEl('h3', { text: 'Outgoing links' }); const list = parent.createEl('ul', { cls: 'carve-outgoing-links' })
      for (const entry of outgoing) {
        const item = list.createEl('li', { cls: entry.path ? '' : 'is-unresolved' })
        const button = item.createEl('button', { text: `${entry.kind}: ${entry.target}${entry.path ? '' : ' (missing)'}`, attr: entry.path ? {} : { disabled: 'true' } })
        if (entry.path) { const path = entry.path; button.addEventListener('click', () => void view.plugin.openCarve(path)) }
      }
    }
  }
  const backlinks = view.file ? [...new Set([...view.plugin.index.backlinks(view.file.path), ...Object.entries(view.app.metadataCache.resolvedLinks).filter(([source, targets]) => source !== view.file?.path && targets[view.file!.path]).map(([source]) => source)])].sort() : []
  if (backlinks.length) {
    parent.createEl('h3', { text: 'Backlinks' }); const list = parent.createEl('ul', { cls: 'carve-backlinks' })
    for (const path of backlinks) list.createEl('li').createEl('button', { text: path }).addEventListener('click', () => void view.plugin.openCarve(path))
  }
}

/** Paths a link target may name: next to the linking note, then from the vault root; a leading `/` means the root only. */
export function linkCandidates(wanted: string, sourcePath: string): string[] {
  if (wanted.startsWith('/')) return [normalizePath(wanted)]
  const parent = sourcePath.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/')) : ''
  return [normalizePath(`${parent}/${wanted}`), normalizePath(wanted)]
}
