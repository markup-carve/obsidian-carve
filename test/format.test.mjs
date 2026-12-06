import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, write } from '@markup-carve/carve'
import { wikilinks } from '@markup-carve/carve/extensions'
import { formatCarve } from '../dist-test/format.js'
import { splitFrontmatter } from '../dist-test/frontmatter.js'
import { previewExtensions } from '../dist-test/render.js'

const options = { extensions: previewExtensions().extensions }

test('frontmatter bytes stay unchanged while the body is formatted', () => {
  const frontmatter = '--- toml\r\ntitle = "Café"\r\n---\r\n'
  const source = `${frontmatter}# Heading\n`
  assert.equal(splitFrontmatter(source).frontmatter, frontmatter)
  assert.deepEqual(formatCarve(source, options), { ok: true, text: `${frontmatter}= Heading\n` })
})

test('formatting twice has the same result as formatting once', () => {
  const first = formatCarve('# Heading\n\nBody /with emphasis/.\n', options)
  assert.equal(first.ok, true)
  assert.deepEqual(formatCarve(first.text, options), first)
})

test('wiki links, includes, and enabled standard extensions survive', () => {
  const source = '# Heading\n\n:wiki[X|Label]\n\n{{ part.crv }}\n\n::: details "More"\nBody\n:::\n'
  const result = formatCarve(source, options)
  assert.equal(result.ok, true)
  assert.match(result.text, /:wiki\[X\|Label\]/)
  assert.match(result.text, /\{\{ part\.crv \}\}/)
  assert.match(result.text, /::: details "More"/)
  assert.deepEqual(parse(result.text, options), parse(source, options))
})

test('writer refusals return their diagnostic messages', () => {
  const wiki = wikilinks().extensions[0]
  let serial = 0
  // A changing extension tree makes the real writer refuse its round-trip check.
  const changingExtension = { ...wiki, transform: (claim) => ({ ...wiki.transform(claim), props: { target: String(++serial) } }) }
  const result = formatCarve(':wiki[X]\n', { extensions: [changingExtension] })
  assert.equal(result.ok, false)
  assert.ok(result.messages.some((message) => message.includes('cannot spell')))
})

test('parse errors return their diagnostic messages', () => {
  const result = formatCarve('::: div\nhello\n', options)
  assert.equal(result.ok, false)
  assert.ok(result.messages.some((message) => message.includes('no closer')))
})

test('already canonical documents stay unchanged', () => {
  const source = '= Heading\n\nBody.\n'
  assert.equal(write(parse(source, options), options), source)
  assert.deepEqual(formatCarve(source, options), { ok: true, text: source })
})
