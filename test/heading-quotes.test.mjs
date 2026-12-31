import assert from 'node:assert/strict'
import test from 'node:test'
import { extractMetadata, headingIdFromSource } from '../dist-test/metadata.js'
import { renderCarveSection } from '../dist-test/embed-section.js'
import { CarveSearchModal, loadPlugin, notices } from './plugin-host.mjs'

const note = `= First\n\none\n\n= Don't "stop" -- now\n\ntwo\n`
const spellings = [`Don't "stop" – now`, 'Don’t “stop” – now', 'Don’t "stop" – now', 'Don’t „stop“ – now', 'Don’t «\u00a0stop\u00a0» – now']
const settled = () => new Promise((resolve) => { setTimeout(resolve, 20) })

test('a heading shows its typographic form', () => {
  assert.equal(extractMetadata(note).headings[1].text, 'Don’t “stop” – now')
})

test('straight and curly quotes name the same heading', () => {
  for (const name of spellings) {
    assert.equal(headingIdFromSource(note, name), 'Don-t-stop-now', name)
    assert.match(renderCarveSection(note, name) ?? '', /<p>two<\/p>/, name)
  }
  // The heading spelled exactly as the link comes first.
  const both = `{#curly}\n= Don't\n\n{#straight}\n= Don\\'t\n`
  assert.equal(headingIdFromSource(both, 'Don’t'), 'curly')
  assert.equal(headingIdFromSource(both, `Don't`), 'straight')
  assert.equal(headingIdFromSource(note, 'Do not'), null)
})

test('a link that completion wrote before 0.2.8, without the glyphs, still finds its heading', () => {
  assert.equal(headingIdFromSource(note, 'Dont stop  now'), 'Don-t-stop-now')
  assert.equal(headingIdFromSource(`{#a}\n= Can't\n\n{#b}\n= Cant\n`, 'Cant'), 'b')
  // A character typed as such was in the link.
  assert.equal(headingIdFromSource(`{#a}\n= Don't … go\n`, 'Dont … go'), 'a')
  assert.equal(headingIdFromSource(`{#a}\n= Don't … go\n`, 'Dont  go'), null)
  assert.equal(headingIdFromSource('{#a}\n= a→b\n', 'ab'), null)
  assert.equal(headingIdFromSource('{#a}\n= *Don\'t* `x...`\n', 'Dont x...'), 'a')
})

test('Reading view, a click and the hover preview follow a link written before 0.2.8', async () => {
  const text = `= First\n\n[x](#Dont%20…%20go) [y](#ab)\n\n{#a}\n= a→b\n\n= Don't … go\n`
  const host = await loadPlugin({ 'note.crv': text })
  const view = await host.open('note.crv')
  const scrolled = []
  window.Element.prototype.scrollIntoView = function () { scrolled.push(this.textContent) }
  await view.setState({ mode: 'preview' }, {})
  await settled()
  view.setEphemeralState({ subpath: '#Dont … go' })
  assert.deepEqual(scrolled, ['Don’t … go'])
  scrolled.length = 0
  for (const link of view.contentEl.querySelectorAll('.carve-preview p a')) link.click()
  assert.deepEqual(scrolled, ['Don’t … go'])
  scrolled.length = 0
  const popover = { hoverEl: document.createElement('div') }
  view.hoverPending = popover
  await view.renderHover(popover, host.vault.getAbstractFileByPath('note.crv'), 'note#Dont … go')
  await new Promise((resolve) => { setTimeout(resolve, 340) })
  assert.deepEqual(scrolled, ['Don’t … go'])
})

test('Source, Reading view, embeds and hover find a heading by either quote style', async () => {
  for (const name of spellings) {
    const host = await loadPlugin({ 'note.crv': note, 'root.crv': `a :wiki[note#${name}]{embed} b` })
    const view = await host.open('note.crv')
    await view.setState({ mode: 'source' }, {})
    view.setEphemeralState({ subpath: `#${name}` })
    const { state } = view.editor
    assert.equal(state.doc.lineAt(state.selection.main.head).number, 5, name)

    const scrolled = []
    window.Element.prototype.scrollIntoView = function () { scrolled.push(this.textContent) }
    await view.setState({ mode: 'preview' }, {})
    await settled()
    view.setEphemeralState({ subpath: `#${name}` })
    assert.deepEqual(scrolled, ['Don’t “stop” – now'], name)
    assert.equal(view.contentEl.querySelectorAll('.carve-outline button')[1].textContent, 'Don’t “stop” – now')

    const root = await host.open('root.crv')
    await root.setState({ mode: 'preview' }, {})
    await settled()
    assert.equal(root.contentEl.querySelector('.carve-embed-body')?.textContent.includes('two'), true, name)

    scrolled.length = 0
    const popover = { hoverEl: document.createElement('div') }
    root.hoverPending = popover
    await root.renderHover(popover, host.vault.getAbstractFileByPath('note.crv'), `note#${name}`)
    await new Promise((resolve) => { setTimeout(resolve, 340) })
    assert.deepEqual(scrolled, ['Don’t “stop” – now'], name)
  }
  assert.deepEqual(notices, [])
})

test('link suggestions offer the typographic heading for either quote style', async () => {
  const host = await loadPlugin({ 'note.crv': note, 'root.crv': '' })
  const view = await host.open('root.crv')
  for (const typed of [':wiki[note#Don\'t', ':wiki[note#Don’t', '[[note#Don\'t', '[x](note.crv#Don\'t']) {
    const { EditorState } = await import('@codemirror/state')
    const found = view.wikiCompletions({ state: EditorState.create({ doc: typed }), pos: typed.length })
    assert.deepEqual(found.options.map((option) => option.label), ['Don’t “stop” – now'], typed)
  }
})

test('the heading search finds either quote style and shows the typographic one', async () => {
  const { plugin } = await loadPlugin({ 'note.crv': note })
  const modal = new CarveSearchModal(plugin)
  for (const query of ["Don't", 'Don’t']) assert.deepEqual(modal.getSuggestions(query).map(({ item }) => item.searchable), ['note.crv First Don’t “stop” – now '], query)
})

test('converting an embed names the heading by its id for either quote style', async () => {
  for (const name of spellings) {
    const host = await loadPlugin({ 'note.crv': note, 'root.crv': `![[note#${name}]]\n` })
    host.vault.process = async (file, change) => { host.texts.set(file.path, change(host.texts.get(file.path))) }
    await host.plugin.convertWikiLinks('vault')
    assert.equal(host.texts.get('root.crv'), '{{ note.crv#Don-t-stop-now }}\n', name)
  }
})
