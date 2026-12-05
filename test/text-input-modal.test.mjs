import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'

const window = new Window()
installObsidianDom(window)
const dialogs = []
const bundled = await build({
  entryPoints: ['src/text-input-modal.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'obsidian-modal', setup(build) {
    build.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'mock' }))
    build.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `export class Modal {
      constructor() { this.titleEl = { setText() {} }; this.contentEl = document.createElement('div') }
      open() { dialogs.push(this); this.onOpen() }
      close() { this.onClose() }
    }` }))
  } }],
})
const source = bundled.outputFiles[0].text.replace('dialogs.push(this)', 'globalThis.__carveDialogs.push(this)')
globalThis.__carveDialogs = dialogs
const { textInputModal } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

test('text input accepts Enter and returns the edited value', async () => {
  const result = textInputModal({}, 'Link URL', 'old')
  const dialog = dialogs.at(-1)
  const input = dialog.contentEl.querySelector('input')
  assert.equal(input.value, 'old')
  input.value = 'new'
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  assert.equal(await result, 'new')
})

test('text input cancels on close and accepts the OK button', async () => {
  const canceled = textInputModal({}, 'Name', 'initial')
  dialogs.at(-1).close()
  assert.equal(await canceled, null)
  const accepted = textInputModal({}, 'Name', 'initial')
  dialogs.at(-1).contentEl.querySelector('.mod-cta').click()
  assert.equal(await accepted, 'initial')
})
