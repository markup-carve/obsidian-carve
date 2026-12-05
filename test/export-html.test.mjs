import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import { buildHtmlDocument, encodePathHref, freeHtmlPath, inlineExportImages, relativeHref, stripExportArtifacts, IMAGE_LIMIT } from '../dist-test/export-html.js'

const root = (html) => { const doc = new Window().document; const el = doc.createElement('article'); el.innerHTML = html; return el }

test('standalone document escapes title and includes its skeleton', () => {
  const html = buildHtmlDocument('A <B> & "C"', '<p>Text</p>')
  assert.match(html, /^<!DOCTYPE html>/)
  assert.match(html, /<meta charset="utf-8">/)
  assert.match(html, /<meta name="viewport"/)
  assert.match(html, /<title>A &lt;B&gt; &amp; &quot;C&quot;<\/title>/)
  assert.match(html, /<article class="carve-export"><p>Text<\/p><\/article>/)
  assert.match(html, /@media print/)
})

test('strips editor artifacts, bookkeeping, and scripts', () => {
  const el = root('<script>alert(1)</script><div class="carve-inline-title">Title</div><pre><code class="language-carve" data-carve-origin="note.crv" contenteditable="true" onclick="bad()">Code</code><button class="copy-code-button">Copy</button></pre><span role="tooltip">Tip</span>')
  stripExportArtifacts(el)
  assert.equal(el.querySelector('script,.copy-code-button,.carve-inline-title,[role="tooltip"]'), null)
  assert.equal(el.querySelector('code').className, 'language-carve')
  assert.equal(el.querySelector('code').getAttribute('data-carve-origin'), null)
  assert.equal(el.querySelector('code').getAttribute('contenteditable'), null)
  assert.equal(el.querySelector('code').getAttribute('onclick'), null)
})

test('inlines small images and counts oversized or unreadable local images', async () => {
  const el = root('<img src="resource:small"><img src="resource:large"><img src="resource:bad"><img src="https://example.com/a.png">')
  const targets = { 'resource:small': { path: 'small.png', mime: 'image/png', size: 2 }, 'resource:large': { path: 'large.png', mime: 'image/png', size: IMAGE_LIMIT + 1 }, 'resource:bad': { path: 'bad.png', mime: 'image/png' } }
  const kept = await inlineExportImages(el, (src) => targets[src] ?? null, async (path) => { if (path === 'bad.png') throw Error('unreadable'); return new Uint8Array([1, 2]).buffer })
  assert.equal(kept, 2)
  assert.equal(el.querySelectorAll('img')[0].getAttribute('src'), 'data:image/png;base64,AQI=')
  assert.equal(el.querySelectorAll('img')[1].getAttribute('src'), 'large.png')
  assert.equal(el.querySelectorAll('img')[2].getAttribute('src'), 'bad.png')
  assert.equal(el.querySelectorAll('img')[3].getAttribute('src'), 'https://example.com/a.png')
})

test('steps to the first free HTML name', () => {
  assert.equal(freeHtmlPath('folder/name.crv', () => false), 'folder/name.html')
  assert.equal(freeHtmlPath('folder/name.crv', (path) => ['folder/name.html', 'folder/name-2.html'].includes(path)), 'folder/name-3.html')
})

test('links and kept images are relative to the exported file', () => {
  assert.equal(relativeHref('note.crv', 'target.crv'), 'target.crv')
  assert.equal(relativeHref('folder/note.crv', 'folder/target.crv'), 'target.crv')
  assert.equal(relativeHref('folder/note.crv', 'target.crv'), '../target.crv')
  assert.equal(relativeHref('a/b/note.crv', 'a/c/pic.png'), '../c/pic.png')
  assert.equal(relativeHref('note.crv', 'img/pic.png'), 'img/pic.png')
  assert.equal(relativeHref('a/note.crv', 'a/a/x.crv'), 'a/x.crv')
})

test('an image kept as a path uses the caller-supplied relative form', async () => {
  const el = root('<img src="pic.png">')
  const kept = await inlineExportImages(el, () => ({ path: 'folder/pic.png', mime: 'image/png', size: IMAGE_LIMIT + 1 }), async () => new ArrayBuffer(0), (path) => `rel:${path}`)
  assert.equal(kept, 1)
  assert.equal(el.querySelector('img').getAttribute('src'), 'rel:folder/pic.png')
})

test('path segments keep reserved characters as part of the name', () => {
  assert.equal(encodePathHref('../a#b/c?d%e f.crv'), '../a%23b/c%3Fd%25e%20f.crv')
  assert.equal(encodePathHref('plain/name.png'), 'plain/name.png')
})
