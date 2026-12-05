import { PluginSettingTab, Setting, type App, type SettingDefinitionItem } from 'obsidian'
import type CarvePlugin from './main.js'
import type { CarveViewMode } from './carve-view.js'

const VIEW_MODE_LABELS: Record<CarveViewMode, string> = { source: 'Source (editing)', preview: 'Reading', split: 'Live split', visual: 'Visual (experimental)' }

export function isViewMode(value: unknown): value is CarveViewMode { return value === 'preview' || value === 'source' || value === 'split' || value === 'visual' }

export class CarveSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: CarvePlugin) { super(app, plugin) }
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { name: 'Default view', desc: 'The view a Carve note opens in. A tab that was open before keeps its own view.', control: { type: 'dropdown', key: 'defaultMode', options: VIEW_MODE_LABELS } },
      { name: 'Update Carve links when a file is renamed', control: { type: 'toggle', key: 'updateLinksOnRename' } },
      { name: 'Expand includes in the reading view', desc: 'Replace {{ path }} directives with the file they name, resolved inside this vault. Turn it off to show the directive as written.', control: { type: 'toggle', key: 'includes.enabled' } },
    ]
  }
  getControlValue(key: string): unknown {
    if (key === 'defaultMode') return this.plugin.settings.defaultMode
    if (key === 'updateLinksOnRename') return this.plugin.settings.updateLinksOnRename
    if (key === 'includes.enabled') return this.plugin.settings.includes.enabled
    return undefined
  }
  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === 'defaultMode') { if (isViewMode(value)) { this.plugin.settings.defaultMode = value; await this.plugin.saveSettings() } return }
    if (typeof value !== 'boolean') return
    if (key === 'updateLinksOnRename') this.plugin.settings.updateLinksOnRename = value
    else if (key === 'includes.enabled') this.plugin.settings.includes.enabled = value
    else return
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
    new Setting(this.containerEl).setName('Review author name').setDesc('Written as author on suggestions, comments, and replies. Leave empty to write no author or time.').addText((text) => text.setValue(this.plugin.settings.reviewAuthorName).onChange(async (value) => { this.plugin.settings.reviewAuthorName = value; await this.plugin.saveSettings() }))
    new Setting(this.containerEl)
      .setName('Expand includes in the reading view')
      .setDesc('Replace {{ path }} directives with the file they name, resolved inside this vault. Turn it off to show the directive as written.')
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.includes.enabled).onChange(async (value) => {
        this.plugin.settings.includes.enabled = value
        await this.plugin.saveSettings()
      }))
  }
}
