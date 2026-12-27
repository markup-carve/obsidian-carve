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
