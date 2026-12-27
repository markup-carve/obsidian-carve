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

test('line changes rebuild the target and leave unchanged lines alone', async () => {
  const { lineChanges } = await import('../dist-test/format.js')
  const apply = (text, changes) => { let out = ''; let at = 0; for (const c of changes) { out += text.slice(at, c.from) + c.insert; at = c.to } return out + text.slice(at) }
  for (const [before, after] of [['# A\nbody\n\n# B\n', '= A\n\nbody\n\n= B\n'], ['x\n', 'x\n'], ['a\nb\nc', 'a\nc'], ['', 'new\n'], ['old\n', ''], ['a\nb\n', 'a\nB\nb\nc\n']]) {
    const changes = lineChanges(before, after)
    assert.equal(apply(before, changes), after, JSON.stringify([before, after]))
  }
  const changes = lineChanges('# A\nbody\n\n# B\n', '= A\n\nbody\n\n= B\n')
  const body = '# A\n'.length
  assert.ok(changes.every((c) => c.to <= body || c.from >= body + 'body\n'.length), 'the unchanged line stays out of every change')
})

test('text after a block opener that Carve does not read refuses the format', () => {
  const message = (line, text) => `Line ${line}: formatting would delete "${text}", which Carve does not read after a block opener. Put attributes on their own line above the block, or remove the text.`
  assert.deepEqual(formatCarve('```js foo\nx\n```\n', options), { ok: false, messages: [message(1, 'foo')] })
  assert.deepEqual(formatCarve('---\ntitle: é\n---\n\né😀\n\n> ::: note "T" extra words\n> x\n> :::\n', options), { ok: false, messages: [message(7, 'extra words')] })
  for (const source of ['```js {#example}\nx\n```\n', '::: note {.wide}\nx\n:::\n']) {
    const result = formatCarve(source, options)
    // An engine that reads these attributes keeps them; one that does not must refuse.
    if (result.ok) assert.match(result.text, /^\{[#.]\w+\}\n/)
    else assert.match(result.messages[0], /^Line 1: formatting would delete "\{[#.]\w+\}"/)
  }
})

test('line changes add and remove the final newline without touching the last line', async () => {
  const { lineChanges } = await import('../dist-test/format.js')
  assert.deepEqual(lineChanges('text', 'text\n'), [{ from: 4, to: 4, insert: '\n' }])
  assert.deepEqual(lineChanges('text\n\n', 'text\n'), [{ from: 5, to: 6, insert: '' }])
  assert.deepEqual(lineChanges('# Hi\n\nlast', '= Hi\n\nlast\n'), [{ from: 0, to: 5, insert: '= Hi\n' }, { from: 10, to: 10, insert: '\n' }])
})

test('unchanged text stays out of a change next to it', async () => {
  const { lineChanges } = await import('../dist-test/format.js')
  assert.deepEqual(lineChanges('# Title\nbody text', '= Title\n\nbody text\n').at(-1), { from: 17, to: 17, insert: '\n' })
  const [, middle] = lineChanges('# Title\nbody\n\n\nok\n', '= Title\n\nbody\n\nok\n')
  assert.ok(middle.from >= '# Title\nbody'.length, 'a shared blank line at the end does not cost the text before it')
  const before = `${'# Heading\n'.repeat(2000)}\nkept paragraph\n`
  const after = `${'= Heading\n\n'.repeat(2000)}kept paragraph\n`
  assert.ok(lineChanges(before, after).every(({ to }) => to <= before.indexOf('kept')))
})

test('a paragraph between many changed lines stays out of the changes', async () => {
  const { lineChanges } = await import('../dist-test/format.js')
  for (const end of ['\n\n# End\n', '']) {
    const before = `${'# Heading\n'.repeat(700)}kept paragraph${end}`, at = before.indexOf('kept')
    const { ok, text } = formatCarve(before, options)
    assert.ok(ok)
    assert.ok(lineChanges(before, text).every(({ from, to }) => to <= at || from >= at + 'kept paragraph'.length), JSON.stringify(end))
  }
})

test('two unrelated blank lines do not anchor a long diff', async () => {
  const { lineChanges } = await import('../dist-test/format.js')
  const rows = '| c | d |\n| c | d |\n'
  const changes = lineChanges(`\n${rows}${'|a|b|\n'.repeat(600)}`.trimEnd(), `${rows}${'| a | b |\n'.repeat(600)}`)
  assert.ok(changes.every(({ from, to }) => to <= 1 || from >= rows.length), JSON.stringify(changes.map(({ from, to }) => [from, to])))
})

test('line changes rebuild random texts', async () => {
  const { lineChanges } = await import('../dist-test/format.js')
  let seed = 5
  const next = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n }
  const text = () => Array.from({ length: next(7) }, () => ['a', 'b', '', 'ab'][next(4)] + (next(5) ? '\n' : '')).join('')
  for (let round = 0; round < 3000; round++) {
    const before = text(), after = text()
    let result = '', at = 0
    for (const { from, to, insert } of lineChanges(before, after)) { assert.ok(from >= at && to >= from && to <= before.length); result += before.slice(at, from) + insert; at = to }
    assert.equal(result + before.slice(at), after, JSON.stringify([before, after]))
  }
})

test('the diff of a reformatted table stays linear in memory and still finds the text after it', async () => {
  const { lineChanges } = await import('../dist-test/format.js')
  const copied = (rows) => {
    const before = `${'|a|b|\n'.repeat(rows)}\nafter\n`, after = `${'| a | b |\n'.repeat(rows)}\nafter\n`
    let total = 0
    const originals = [Array, Int32Array].map((type) => [type.prototype, type.prototype.slice])
    for (const [prototype, slice] of originals) prototype.slice = function (...args) { const out = slice.apply(this, args); total += out.length; return out }
    let changes
    try { changes = lineChanges(before, after) } finally { for (const [prototype, slice] of originals) prototype.slice = slice }
    assert.equal(changes.at(-1).to, '|a|b|\n'.length * rows)
    return total
  }
  assert.ok(copied(2000) < copied(1000) * 2.5)
})
