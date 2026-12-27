import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin } from './plugin-host.mjs'

const settled = () => new Promise((resolve) => { setTimeout(resolve) })

/** Holds back each `cachedRead` until the test answers it. */
function holdReads(host) {
  const pending = []
  host.vault.cachedRead = () => new Promise((resolve) => { pending.push(resolve) })
  return pending
}

test('a read that finishes after its note was deleted or renamed does not bring the note back', async () => {
  const host = await loadPlugin({ 'gone.crv': 'a', 'old.crv': 'b' })
  const { index } = host.plugin
  const pending = holdReads(host)
  const old = host.vault.getAbstractFileByPath('old.crv')
  host.vault.trigger('modify', host.vault.getAbstractFileByPath('gone.crv'))
  host.vault.trigger('modify', old)
  host.vault.remove('gone.crv')
  old.move('new.crv')
  host.vault.trigger('rename', old, 'old.crv')
  for (const answer of pending) answer('= Stale')
  await settled()
  assert.deepEqual(index.search('Stale'), ['new.crv'])
})

test('an older read does not replace a newer one', async () => {
  const host = await loadPlugin({ 'note.crv': 'a' })
  const pending = holdReads(host)
  const file = host.vault.getAbstractFileByPath('note.crv')
  host.vault.trigger('modify', file)
  host.vault.trigger('modify', file)
  pending[1]('= New')
  await settled()
  pending[0]('= Old')
  await settled()
  assert.deepEqual(host.plugin.index.get('note.crv').headings.map(({ text }) => text), ['New'])
})

test('a backlink belongs to the note that navigation opens', async () => {
  const { plugin: { index } } = await loadPlugin({ 'A/Page.crv': ':wiki[Note]', 'A/Note.crv': '', 'B/Note.crv': '', 'B/Root.crv': ':wiki[/A/Note]', 'C/Far.crv': ':wiki[Note] :wiki[only%20one]', 'D/Only One.crv': '[[Sub/Deep]]', 'D/Sub/Deep.crv': '' })
  assert.deepEqual(index.backlinks('A/Note.crv'), ['A/Page.crv', 'B/Root.crv'])
  assert.deepEqual(index.backlinks('B/Note.crv'), [])
  assert.deepEqual(index.backlinks('D/Only One.crv'), ['C/Far.crv'])
  assert.deepEqual(index.backlinks('D/Sub/Deep.crv'), ['D/Only One.crv'])
})

test('opening a broken link in a closed CRLF note puts the caret on the link', async () => {
  const host = await loadPlugin({ 'crlf.crv': `${'a\r\n'.repeat(12)}[[X]]` })
  await host.plugin.openCarve('crlf.crv', host.plugin.index.get('crlf.crv').links[0].offset)
  const { state } = host.plugin.app.workspace.active.view.editor
  assert.equal(state.sliceDoc(state.selection.main.head), '[[X]]')
  await host.plugin.openCarve('crlf.crv', 1000)
  assert.equal(host.plugin.app.workspace.active.view.editor.state.selection.main.head, state.doc.length)
})

test('backlinks scan the vault once per name and read a target as navigation does', async () => {
  const pages = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`F${i}/Page.crv`, ':wiki[Note]']))
  const host = await loadPlugin({ ...pages, 'Z/Note.crv': '', 'Y/Coded.crv': ':wiki[Note%23Section]' })
  const { getFiles } = host.vault
  let scans = 0
  host.vault.getFiles = () => { scans++; return getFiles() }
  assert.equal(host.plugin.index.backlinks('Z/Note.crv').length, 31)
  assert.equal(scans, 1)
})
