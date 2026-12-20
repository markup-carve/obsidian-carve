import { PluginSettingTab, Setting, type App, type SettingDefinitionItem } from 'obsidian'
import type CarvePlugin from './main.js'
import type { CarveViewMode } from './carve-view.js'
import { smartQuoteLocales, type CitationMode } from '@markup-carve/carve/extensions'
import type { ExtensionSettings } from './standard-extensions.js'

const VIEW_MODE_LABELS: Record<CarveViewMode, string> = { source: 'Source (editing)', preview: 'Reading', split: 'Live split', visual: 'Visual (experimental)' }
type ToggleExtensionKey = Exclude<keyof ExtensionSettings, 'quoteLocale' | 'citationMode'>
const CITATION_MODES: Record<CitationMode, string> = { numbered: 'Numbered [1]', 'author-date': 'Author-date (Doe 2020)' }
const TEMPLATE_DESC = 'Vault path of a Carve file copied into each new note. :tpl[title], :tpl[date]{format="YYYY-MM-DD"} and :tpl[cursor] are filled in. Leave empty for an empty note.'
const FOLDER_DESC = 'Where Create new note puts the note. Leave empty to follow Obsidian\'s setting. The folder menu always uses the folder you clicked.'
const AUTHOR_DESC = 'Written as author on suggestions, comments, and replies. Leave empty to write no author or time.'
const LIBRARY_DESC = 'Vault path of a CSL-JSON file, such as a Better BibTeX export. :cite[key] resolves against the note\'s own references directive first, then this file. Leave empty for none.'
const isCitationMode = (value: unknown): value is CitationMode => value === 'numbered' || value === 'author-date'
const EXTENSION_GROUPS: ReadonlyArray<{ key: ToggleExtensionKey; name: string; desc: string }> = [
  { key: 'disclosures', name: 'Details and spoilers', desc: 'Render disclosure blocks and hidden inline text.' },
  { key: 'tabsAndCodeGroups', name: 'Tabs and code groups', desc: 'Render interactive switchers for tabbed content.' },
  { key: 'navigation', name: 'Table of contents', desc: 'Fill a ::: toc block with links to the note\'s headings.' },
  { key: 'glossaryAndCitations', name: 'Glossary and citations', desc: 'Link terms and citations to their definitions.' },
  { key: 'listTables', name: 'List tables', desc: 'Render tables authored as nested lists.' },
  { key: 'headingNumbers', name: 'Heading numbers', desc: 'Number sections and update heading cross-references.' },
]

export function isViewMode(value: unknown): value is CarveViewMode { return value === 'preview' || value === 'source' || value === 'split' || value === 'visual' }

export class CarveSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: CarvePlugin) { super(app, plugin) }
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { name: 'Default view', desc: 'The view a Carve note opens in. A tab that was open before keeps its own view.', control: { type: 'dropdown', key: 'defaultMode', options: VIEW_MODE_LABELS } },
      { name: 'Update Carve links when a file is renamed', control: { type: 'toggle', key: 'updateLinksOnRename' } },
      { name: 'Convert pasted HTML', desc: 'Paste rich text from web pages and documents as Carve. Off pastes plain text.', control: { type: 'toggle', key: 'convertPastedHtml' } },
      { name: 'Template for new notes', desc: TEMPLATE_DESC, control: { type: 'file', key: 'templatePath', placeholder: 'templates/note.crv', filter: (file) => file.extension === 'crv' } },
      { name: 'Folder for new notes', desc: FOLDER_DESC, control: { type: 'folder', key: 'newNoteFolder', placeholder: 'notes' } },
      { name: 'Review author name', desc: AUTHOR_DESC, control: { type: 'text', key: 'reviewAuthorName' } },
      { name: 'Expand includes in the reading view', desc: 'Replace {{ path }} directives with the file they name, resolved inside this vault. Turn it off to show the directive as written.', control: { type: 'toggle', key: 'includes.enabled' } },
      ...EXTENSION_GROUPS.map(({ key, name, desc }) => ({ name, desc, control: { type: 'toggle' as const, key: `extensions.${key}` } })),
      { name: 'Quote locale', desc: 'Glyphs used for smart quotation marks.', control: { type: 'dropdown', key: 'extensions.quoteLocale', options: Object.fromEntries(smartQuoteLocales().map((locale) => [locale, locale])) } },
      { name: 'Citation style', desc: 'How :cite[key] renders.', control: { type: 'dropdown', key: 'extensions.citationMode', options: CITATION_MODES } },
      { name: 'Citation library', desc: LIBRARY_DESC, control: { type: 'file', key: 'bibliographyPath', placeholder: 'library.json', filter: (file) => file.extension === 'json' } },
    ]
  }
  getControlValue(key: string): unknown {
    if (key === 'defaultMode') return this.plugin.settings.defaultMode
    if (key === 'updateLinksOnRename') return this.plugin.settings.updateLinksOnRename
    if (key === 'convertPastedHtml') return this.plugin.settings.convertPastedHtml
    if (key === 'includes.enabled') return this.plugin.settings.includes.enabled
    if (key === 'templatePath' || key === 'newNoteFolder' || key === 'reviewAuthorName') return this.plugin.settings[key]
    if (key === 'extensions.quoteLocale') return this.plugin.settings.extensions.quoteLocale
    if (key === 'extensions.citationMode') return this.plugin.settings.extensions.citationMode
    if (key === 'bibliographyPath') return this.plugin.settings.bibliographyPath
    const group = EXTENSION_GROUPS.find((entry) => `extensions.${entry.key}` === key)
    if (group) return this.plugin.settings.extensions[group.key]
    return undefined
  }
  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === 'defaultMode') { if (isViewMode(value)) { this.plugin.settings.defaultMode = value; await this.plugin.saveSettings() } return }
    if (key === 'extensions.quoteLocale') { if (typeof value === 'string' && smartQuoteLocales().includes(value)) { this.plugin.settings.extensions.quoteLocale = value; await this.plugin.saveSettings() } return }
    if (key === 'templatePath' || key === 'newNoteFolder' || key === 'reviewAuthorName') { if (typeof value === 'string') { this.plugin.settings[key] = key === 'reviewAuthorName' ? value : value.trim(); await this.plugin.saveSettings() } return }
    if (key === 'bibliographyPath') { if (typeof value === 'string') { this.plugin.settings.bibliographyPath = value.trim(); await this.plugin.saveSettings() } return }
    if (key === 'extensions.citationMode') { if (isCitationMode(value)) { this.plugin.settings.extensions.citationMode = value; await this.plugin.saveSettings() } return }
    if (typeof value !== 'boolean') return
    if (key === 'updateLinksOnRename') this.plugin.settings.updateLinksOnRename = value
    else if (key === 'convertPastedHtml') this.plugin.settings.convertPastedHtml = value
    else if (key === 'includes.enabled') this.plugin.settings.includes.enabled = value
    else {
      const group = EXTENSION_GROUPS.find((entry) => `extensions.${entry.key}` === key)
      if (!group) return
      this.plugin.settings.extensions[group.key] = value
    }
    await this.plugin.saveSettings()
  }
  display(): void {
    this.containerEl.empty()
    new Setting(this.containerEl)
      .setName('Default view')
      .setDesc('The view a Carve note opens in. A tab that was open before keeps its own view.')
      .addDropdown((dropdown) => dropdown.addOptions(VIEW_MODE_LABELS).setValue(this.plugin.settings.defaultMode).onChange(async (value) => {
        if (!isViewMode(value)) return
        this.plugin.settings.defaultMode = value
        await this.plugin.saveSettings()
      }))
    new Setting(this.containerEl)
      .setName('Update Carve links when a file is renamed')
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.updateLinksOnRename).onChange(async (value) => {
        this.plugin.settings.updateLinksOnRename = value
        await this.plugin.saveSettings()
      }))
    new Setting(this.containerEl)
      .setName('Convert pasted HTML')
      .setDesc('Paste rich text from web pages and documents as Carve. Off pastes plain text.')
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.convertPastedHtml).onChange(async (value) => {
        this.plugin.settings.convertPastedHtml = value
        await this.plugin.saveSettings()
      }))
    new Setting(this.containerEl)
      .setName('Template for new notes')
      .setDesc(TEMPLATE_DESC)
      .addText((text) => text.setPlaceholder('templates/note.crv').setValue(this.plugin.settings.templatePath).onChange(async (value) => {
        this.plugin.settings.templatePath = value.trim()
        await this.plugin.saveSettings()
      }))
    new Setting(this.containerEl)
      .setName('Folder for new notes')
      .setDesc(FOLDER_DESC)
      .addText((text) => text.setPlaceholder('notes').setValue(this.plugin.settings.newNoteFolder).onChange(async (value) => {
        this.plugin.settings.newNoteFolder = value.trim()
        await this.plugin.saveSettings()
      }))
    new Setting(this.containerEl).setName('Review author name').setDesc(AUTHOR_DESC).addText((text) => text.setValue(this.plugin.settings.reviewAuthorName).onChange(async (value) => { this.plugin.settings.reviewAuthorName = value; await this.plugin.saveSettings() }))
    new Setting(this.containerEl)
      .setName('Expand includes in the reading view')
      .setDesc('Replace {{ path }} directives with the file they name, resolved inside this vault. Turn it off to show the directive as written.')
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.includes.enabled).onChange(async (value) => {
        this.plugin.settings.includes.enabled = value
        await this.plugin.saveSettings()
      }))
    for (const { key, name, desc } of EXTENSION_GROUPS) {
      new Setting(this.containerEl).setName(name).setDesc(desc)
        .addToggle((toggle) => toggle.setValue(Boolean(this.plugin.settings.extensions[key])).onChange(async (value) => {
          this.plugin.settings.extensions[key] = value
          await this.plugin.saveSettings()
        }))
    }
    new Setting(this.containerEl).setName('Quote locale').setDesc('Glyphs used for smart quotation marks.')
      .addDropdown((dropdown) => dropdown.addOptions(Object.fromEntries(smartQuoteLocales().map((locale) => [locale, locale])))
        .setValue(this.plugin.settings.extensions.quoteLocale).onChange(async (value) => {
          this.plugin.settings.extensions.quoteLocale = value
          await this.plugin.saveSettings()
        }))
    new Setting(this.containerEl).setName('Citation style').setDesc('How :cite[key] renders.')
      .addDropdown((dropdown) => dropdown.addOptions(CITATION_MODES).setValue(this.plugin.settings.extensions.citationMode).onChange(async (value) => {
        if (!isCitationMode(value)) return
        this.plugin.settings.extensions.citationMode = value
        await this.plugin.saveSettings()
      }))
    new Setting(this.containerEl).setName('Citation library')
      .setDesc(LIBRARY_DESC)
      .addText((text) => text.setPlaceholder('library.json').setValue(this.plugin.settings.bibliographyPath).onChange(async (value) => {
        this.plugin.settings.bibliographyPath = value.trim()
        await this.plugin.saveSettings()
      }))
  }
}
