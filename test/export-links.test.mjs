import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin } from './plugin-host.mjs'

test('HTML export keeps link queries and SVG fragments apart from the file name', async () => {
  const embedded = await loadPlugin({ 'note.crv': '![[child]]', 'child.crv': '![icon](image.svg#icon)', 'image.svg': '<svg/>' })
  await (await embedded.open('note.crv')).exportHtml()
  assert.match(embedded.texts.get('note.html'), /<img src="data:image\/svg\+xml;base64,PHN2Zy8\+#icon"/)
  const host = await loadPlugin({ 'note.crv': '[open](Other.crv?mode=1#hi) [odd](What%3F.crv#a?b) ![icon](image.svg#icon)', 'Other.crv': 'x', 'What?.crv': 'y', 'image.svg': '<svg/>' })
  const view = await host.open('note.crv')
  await view.exportHtml()
  const html = host.texts.get('note.html')
  assert.match(html, /<a href="Other\.crv\?mode=1#hi">open<\/a>/)
  assert.match(html, /<a href="What%3F\.crv#a\?b">odd<\/a>/)
  assert.match(html, /<img src="data:image\/svg\+xml;base64,PHN2Zy8\+#icon"/)
})

test('exported links that name a heading by its text lead to that heading', async () => {
  const note = (name, more = '') => `= Two words\n\n[own](#Two%20words) :wiki[#Two words]\n\n= ${name}\n\n[text](#${encodeURIComponent(name)}) [id](#Two-words) [none](#Nowhere%20else)\n${more}`
  const host = await loadPlugin({
    'note.crv': note('Über "uns"', '\n{#picked}\n= Own *id*\n\n[a](#Own%20id) [b](#Two%20words)\n\n= Two words\n\n:wiki[child]{embed}\n\n{{ part.crv }}\n'),
    'child.crv': note('Only “here”'), 'part.crv': '= In the part\n\n[c](#In%20the%20part)\n',
  })
  await (await host.open('note.crv')).exportHtml()
  const page = new DOMParser().parseFromString(host.texts.get('note.html'), 'text/html')
  const embed = page.querySelector('.carve-embed-body')
  const led = Array.from(page.querySelectorAll('a[href^="#"]'), (link) => {
    const target = page.getElementById(decodeURIComponent(link.getAttribute('href').slice(1)))
    assert.equal(target ? embed.contains(target) : false, target ? embed.contains(link) : false, link.outerHTML)
    return [link.textContent, target?.querySelector('h1').textContent ?? null]
  })
  const links = (name) => [['own', 'Two words'], ['#Two words', 'Two words'], ['text', name], ['id', 'Two words'], ['none', null]]
  assert.deepEqual(led, [...links('Über “uns”'), ['a', 'Own id'], ['b', 'Two words'], ...links('Only “here”'), ['c', 'In the part']])
  assert.match(host.texts.get('note.html'), /<a href="#Two-words">own<\/a>/)
})

test('the lookup of many heading texts finds what the single one finds', async () => {
  const { headingByText, headingsByText } = await import('../dist-test/metadata.js')
  const names = ['a', '"a"', '“a”', '„a“', "'a'", '‘a’', 'b', '"b"', '']
  let seed = 7
  const pick = () => names[(seed = (seed * 48271) % 2147483647) % names.length]
  for (let round = 0; round < 500; round++) {
    const headings = Array.from({ length: round % 6 }, (_, index) => ({ index, text: pick(), ...(index % 2 ? { oldText: pick() } : {}) }))
    const find = headingsByText(headings)
    for (const name of names) assert.equal(find(name), headingByText(headings, name), `${name} in ${JSON.stringify(headings)}`)
  }
})
