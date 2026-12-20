import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'

const bundled = await build({
  entryPoints: ['src/settings.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'obsidian-settings', setup(build) {
    build.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'mock' }))
    build.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin } }\nexport class Setting {}' }))
  } }],
})
const { CarveSettingTab } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)

function tab() {
  const plugin = { saves: 0, settings: { defaultMode: 'source', updateLinksOnRename: true, convertPastedHtml: true, reviewAuthorName: '', templatePath: '', newNoteFolder: '', bibliographyPath: '', includes: { enabled: true }, extensions: { quoteLocale: 'en', citationMode: 'numbered' } }, async saveSettings() { this.saves++ } }
  return { plugin, tab: new CarveSettingTab({}, plugin) }
}

// Obsidian 1.13+ renders only these definitions; display() is never called while they exist.
test('every text setting is in the declarative definitions', () => {
  const keys = tab().tab.getSettingDefinitions().map((item) => item.control?.key)
  for (const key of ['templatePath', 'newNoteFolder', 'reviewAuthorName', 'bibliographyPath']) assert.ok(keys.includes(key), key)
})

test('text settings read and save through the control API', async () => {
  const { plugin, tab: settings } = tab()
  await settings.setControlValue('templatePath', ' templates/note.crv ')
  await settings.setControlValue('newNoteFolder', 'notes ')
  await settings.setControlValue('reviewAuthorName', 'Ada ')
  assert.deepEqual([plugin.settings.templatePath, plugin.settings.newNoteFolder, plugin.settings.reviewAuthorName], ['templates/note.crv', 'notes', 'Ada '])
  assert.equal(settings.getControlValue('newNoteFolder'), 'notes')
  assert.equal(plugin.saves, 3)
  await settings.setControlValue('templatePath', 42)
  assert.equal(plugin.saves, 3)
})
