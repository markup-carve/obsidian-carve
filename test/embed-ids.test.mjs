import assert from 'node:assert/strict'
import test from 'node:test'
import { separateEmbedIds } from '../dist-test/export-html.js'
import { loadPlugin } from './plugin-host.mjs'

// The embeds come first, so the first element with a shared id is not the note's own.
const files = {
  'inner.crv': '= Same\n\ninner[^1] [up](#Same)\n\n[^1]: inner note\n',
  'embed.crv': ':wiki[inner]{embed}\n\n= Same\n\nembed[^1] [up](#Same)\n\n[^1]: embed note\n',
  'root.crv': ':wiki[embed]{embed}\n\n{#start}\n= Start\n\n[down](#Same) [ä](#Ä)\n\n= Same\n\nroot[^1]\n\n= Ä\n\n[^1]: root note\n',
}

/** The text a heading, footnote or reference belongs to: `inner`, `embed` or `root`. */
const owner = (element) => (element.closest('.carve-embed-body') ?? element.ownerDocument.body).querySelectorAll('.carve-embed-body').length
const depthOf = (element) => { let depth = 0; for (let box = element.closest('.carve-embed-body'); box; box = box.parentElement.closest('.carve-embed-body')) depth++; return depth }

test('exported HTML keeps every #link inside the note or embed that wrote it', async () => {
  for (const command of ['exportHtml', 'copyHtml']) {
    const host = await loadPlugin(files)
    let copied = ''
    globalThis.navigator ??= {} // Node 20 has none
    Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copied = text }, write: async ([item]) => { copied = await (await item.getType('text/html')).text() } } })
    window.ClipboardItem = class { constructor(parts) { this.parts = parts } async getType(type) { return this.parts[type] } }
    globalThis.ClipboardItem = window.ClipboardItem
    await (await host.open('root.crv'))[command]()
    const page = new DOMParser().parseFromString(command === 'exportHtml' ? host.texts.get('root.html') : copied, 'text/html')
    const ids = Array.from(page.querySelectorAll('[id]'), (item) => item.id)
    assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), [], command)
    const links = Array.from(page.querySelectorAll('a[href^="#"]'))
    assert.equal(links.length, 10)
    for (const link of links) {
      const target = page.getElementById(decodeURIComponent(link.getAttribute('href').slice(1)))
      assert.ok(target, link.outerHTML)
      assert.equal(depthOf(target), depthOf(link), link.outerHTML)
      assert.equal(owner(target), owner(link), link.outerHTML)
    }
    // Ids of the note itself are what other pages link to.
    for (const id of ['start', 'Same', 'fn1', 'fnref1']) assert.equal(depthOf(page.getElementById(id)), 0, id)
  }
})

test('a link in the slides goes to the heading of the note, not of an embed', async () => {
  const host = await loadPlugin(files)
  const view = await host.open('root.crv')
  await view.present()
  const slides = host.plugin.app.workspace.getLeavesOfType('carve-present')[0].view
  const own = Array.from(slides.contentEl.querySelectorAll('.slides a')).find((link) => link.textContent === 'down')
  own.click()
  // The embed is slide 0, Start is 1 and Same is 2.
  assert.deepEqual(slides.deck.shown, [2])
  Array.from(slides.contentEl.querySelectorAll('.carve-embed-body a')).find((link) => link.textContent === 'up').click()
  assert.deepEqual(slides.deck.shown, [2, 0])
})

test('every attribute that names ids follows a renamed one', async () => {
  const names = ['aria-describedby', 'aria-labelledby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'aria-details', 'aria-errormessage', 'aria-flowto', 'for', 'headers', 'list', 'form', 'itemref']
  const root = document.createElement('div')
  root.innerHTML = `<p id="X"></p><div class="carve-embed-body"><p id="X"></p>${names.map((name) => `<i ${name}="X other"></i>`).join('')}</div>`
  separateEmbedIds(root)
  for (const name of names) assert.equal(root.querySelector(`[${name}]`).getAttribute(name), 'X-2 other', name)
})

test('ids that many embeds share are separated in linear time', () => {
  const lookups = (embeds) => {
    const root = document.createElement('div')
    root.innerHTML = '<p id="X"></p><p id="X-3"></p>' + '<div class="carve-embed-body"><p id="X"></p><a href="#X"></a></div>'.repeat(embeds)
    const { has } = Set.prototype
    let count = 0
    Set.prototype.has = function (value) { count++; return has.call(this, value) }
    try { separateEmbedIds(root) } finally { Set.prototype.has = has }
    const ids = Array.from(root.querySelectorAll('.carve-embed-body p'), (item) => item.id)
    assert.deepEqual(ids, ['X-2', ...Array.from({ length: embeds - 1 }, (_, index) => `X-${index + 4}`)])
    assert.deepEqual(Array.from(root.querySelectorAll('a'), (item) => item.getAttribute('href')), ids.map((id) => `#${id}`))
    return count
  }
  const few = lookups(50), many = lookups(200)
  assert.ok(many < 5 * few, `${few} lookups for 50 embeds, ${many} for 200`)
})
