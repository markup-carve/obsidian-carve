import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin } from './plugin-host.mjs'

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })
const click = (link, keys = {}) => link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ...keys }))

const body = `[[note#Two words]] [[note#Two words|alias]] :wiki[note#Two words|canonical] :wiki[note.crv#Two words|extension]
[[note#Two-words|id]] [[/folder/note#Two words|root]] [markdown](note.crv#Two%20words) [[note#Über uns|umlaut]] [[note#Deep one|deep]] [[note#Quoted|quoted]] x[^a]

[^a]: [[note#Two words|footnote]]

[[note]] [[note#Nowhere|nowhere]] [[other#Two words|other]] [query](note.crv?x#Two%20words)

= Two words

== Über uns

=== Deep one

> = Quoted
`
const files = { 'folder/note.crv': body, 'folder/other.crv': '= Two words\n' }
const leads = { note: 'Two words', alias: 'Two words', canonical: 'Two words', extension: 'Two words', id: 'Two words', root: 'Two words', markdown: 'Two words', umlaut: 'Über uns', deep: 'Deep one', quoted: 'Quoted', footnote: 'Two words' }
const links = (root) => Array.from(root.querySelectorAll('a[href]:not([role])'))

test('an exported link that names its own note leads to the heading on the page', async () => {
  const host = await loadPlugin(files)
  await (await host.open('folder/note.crv')).exportHtml()
  const page = new DOMParser().parseFromString(host.texts.get('folder/note.html'), 'text/html')
  const found = links(page).filter((link) => link.getAttribute('href').startsWith('#'))
  const headingOf = (link) => {
    const target = page.getElementById(decodeURIComponent(link.getAttribute('href').slice(1)))
    return (target?.querySelector('h1,h2,h3') ?? target)?.textContent
  }
  assert.deepEqual(Object.fromEntries(found.map((link) => [link.textContent, headingOf(link)])), leads)
  assert.deepEqual(links(page).filter((link) => !found.includes(link)).map((link) => link.getAttribute('href')).sort(), ['note.crv', 'note.crv#Nowhere', 'note.crv?x#Two%20words', 'other.crv#Two%20words'])
})

test('an embedded note that names itself leads into the embed, another note to its file', async () => {
  const host = await loadPlugin({
    'note.crv': '= Here\n\n![[child]]\n\n{{ part.crv }}\n\n[[child#Here|to child]]\n',
    'child.crv': '= Here\n\n[[child#Here|own]] [[note#Here|up]]\n', 'part.crv': '= In part\n\n[[note#Here|root]] [[part#In part|part]]\n',
  })
  await (await host.open('note.crv')).exportHtml()
  const page = new DOMParser().parseFromString(host.texts.get('note.html'), 'text/html')
  assert.deepEqual(Object.fromEntries(links(page).map((link) => [link.textContent, link.getAttribute('href')])), { own: '#Here-2', up: 'note.crv#Here', root: '#Here', part: 'part.crv#In%20part', 'to child': 'child.crv#Here' })
  assert.ok(page.getElementById('Here-2').closest('.carve-embed-body'))
})

test('Reading view and the previews scroll to a heading of their own note', async () => {
  const host = await loadPlugin(files)
  const view = await host.open('folder/note.crv')
  const jumps = [], opened = []
  window.Element.prototype.scrollIntoView = function () { jumps.push((this.matches('section') ? this.firstElementChild : this).textContent) }
  view.app.workspace.openLinkText = async (target) => { opened.push(target) }
  host.plugin.openWikiLink = async (target) => { opened.push(target) }
  await view.setState({ mode: 'preview' }, {})
  await wait(20)
  const page = view.contentEl.querySelector('.carve-document')
  for (const link of links(page)) click(link)
  assert.deepEqual(jumps.splice(0).sort(), Object.values(leads).sort())
  assert.deepEqual(opened.splice(0), ['note', 'note#Nowhere', 'other#Two%20words', 'note.crv?x.crv#Two words'])

  click(links(page)[0], { ctrlKey: true })
  assert.deepEqual([jumps, opened.splice(0)], [[], ['note#Two%20words']], 'a new tab still opens')

  view.hoverFootnote({ relatedTarget: null }, page.querySelector('a[role="doc-noteref"]'))
  click(view.hoverPending.hoverEl.querySelector('a'))
  assert.deepEqual(jumps.splice(0), ['Two words'], 'a footnote preview')

  const other = await host.open('folder/other.crv')
  const popover = { hoverEl: document.createElement('div') }
  other.hoverPending = popover
  await other.renderHover(popover, host.vault.getAbstractFileByPath('folder/note.crv'), 'note')
  click(links(popover.hoverEl)[0])
  assert.deepEqual([jumps, opened], [['Two words'], []], 'the preview of another note')
})

test('a slide link that names its own note goes to the slide', async () => {
  const host = await loadPlugin({ 'note.crv': '[[note#Two words]]\n\n= One\n\n= Two words\n' })
  const view = await host.open('note.crv')
  await view.present()
  const slides = host.plugin.app.workspace.getLeavesOfType('carve-present')[0].view
  click(slides.contentEl.querySelector('a.carve-wikilink'))
  assert.deepEqual(slides.deck.shown, [2])
  const opened = []
  host.plugin.openWikiLink = async (target) => { opened.push(target) }
  click(slides.contentEl.querySelector('a.carve-wikilink'), { ctrlKey: true })
  assert.deepEqual([slides.deck.shown, opened], [[2], ['note#Two%20words']], 'a new tab opens the note')
  const reveal = []
  slides.contentEl.querySelector('.slides').addEventListener('click', () => reveal.push('followed'))
  click(slides.contentEl.querySelector('a.carve-wikilink'), { ctrlKey: true })
  assert.deepEqual(reveal, [], 'the deck does not follow it')
})

test('the path of a link decides whether it names its own note', async () => {
  const text = '= Here\n\n[dot](./note.crv#Here) [[./note#Here|wiki]] [up](../y/note.crv#Here) [[y/note#Here|other]]\n'
  const host = await loadPlugin({ 'x/note.crv': text, 'y/note.crv': '= Here\n', 'a b.crv': '= Here\n\n[own](a%20b.crv#Here) [other](a%2520b.crv#Here)\n', 'a%20b.crv': '= Here\n' })
  const local = async (path) => {
    await (await host.open(path)).exportHtml()
    const page = new DOMParser().parseFromString(host.texts.get(path.replace('.crv', '.html')), 'text/html')
    return Object.fromEntries(links(page).map((link) => [link.textContent, link.getAttribute('href')]))
  }
  assert.deepEqual(await local('x/note.crv'), { dot: '#Here', wiki: '#Here', up: '../y/note.crv#Here', other: '../y/note.crv#Here' })
  assert.deepEqual(await local('a b.crv'), { own: '#Here', other: 'a%2520b.crv#Here' })
})

test('an embed in a footnote preview leads to its own heading', async () => {
  const host = await loadPlugin({ 'note.crv': 'x[^a]\n\n[^a]: ![[child]]\n', 'child.crv': '= Here\n\n[[child#Here|own]]\n' })
  const view = await host.open('note.crv')
  const jumps = [], opened = []
  window.Element.prototype.scrollIntoView = function () { jumps.push((this.matches('section') ? this.firstElementChild : this).textContent) }
  host.plugin.openWikiLink = async (target) => { opened.push(target) }
  await view.setState({ mode: 'preview' }, {})
  await wait(20)
  const page = view.contentEl.querySelector('.carve-document')
  view.hoverFootnote({ relatedTarget: null }, page.querySelector('a[role="doc-noteref"]'))
  click(view.hoverPending.hoverEl.querySelector('a.carve-wikilink'))
  assert.deepEqual([jumps, opened], [['Here'], []])
})
