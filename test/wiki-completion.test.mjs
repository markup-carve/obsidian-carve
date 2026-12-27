import assert from 'node:assert/strict'
import test from 'node:test'
import { wikiCandidates, wikiContext, wikiInsertion } from '../dist-test/wiki-completion.js'

test('vault candidates use short unique names and preserve non-Carve extensions', () => {
  assert.deepEqual(wikiCandidates([
    { path: 'a/Note.crv', extension: 'crv' }, { path: 'b/Note.crv', extension: 'crv' },
    { path: 'Guide.md', extension: 'md' }, { path: 'assets/chart.svg', extension: 'svg' },
  ]), [
    { path: 'a/Note.crv', label: 'a/Note', insert: 'a/Note' },
    { path: 'b/Note.crv', label: 'b/Note', insert: 'b/Note' },
    { path: 'Guide.md', label: 'Guide.md', insert: 'Guide.md' },
    { path: 'assets/chart.svg', label: 'chart.svg', insert: 'chart.svg' },
  ])
})

test('completion identifies targets and headings after wiki delimiters', () => {
  assert.deepEqual(wikiContext('See ![[Gui', 10), { from: 7, query: 'Gui', embed: true })
  assert.deepEqual(wikiContext('[[Guide.md#Int', 14), { from: 11, query: 'Int', target: 'Guide.md', embed: false })
  assert.deepEqual(wikiContext(':wiki[Gui', 9), { from: 6, query: 'Gui', embed: false })
  assert.deepEqual(wikiContext(':wiki[[draft', 12), { from: 6, query: '[draft', embed: false })
  const escaped = ':wiki[Foo\\]Bar#'
  assert.deepEqual(wikiContext(escaped, escaped.length), { from: escaped.length, query: '', target: 'Foo]Bar', embed: false })
  const nested = ':wiki[[draft]#'
  assert.deepEqual(wikiContext(nested, nested.length), { from: nested.length, query: '', target: '[draft]', embed: false })
  assert.equal(wikiContext('[[Done]]', 8), null)
})

test('completion stays out of inline code, fences, and comments', () => {
  for (const source of ['`[[Bad`', '```\n[[Bad', '{% [[Bad %}', '%% [[Bad']) assert.equal(wikiContext(source, source.length), null, source)
})

test('accepting a completion closes a link only when needed', () => {
  assert.deepEqual(wikiInsertion('[[Gu', 2, 4, 'Guide.md'), { from: 0, to: 4, insert: ':wiki[Guide.md]', cursor: 15 })
  assert.deepEqual(wikiInsertion('[[Gu]]', 2, 4, 'Guide.md'), { from: 0, to: 6, insert: ':wiki[Guide.md]', cursor: 15 })
  assert.deepEqual(wikiInsertion('![[Gu]]', 3, 5, 'Guide'), { from: 0, to: 7, insert: '{{ Guide.crv }}', cursor: 15 })
  assert.deepEqual(wikiInsertion(':wiki[Gu]', 6, 8, 'Guide'), { from: 6, to: 8, insert: 'Guide', cursor: 12 })
  assert.deepEqual(wikiInsertion(':wiki[Foo', 6, 9, 'Foo]Bar'), { from: 6, to: 9, insert: 'Foo\\]Bar]', cursor: 15 })
  assert.deepEqual(wikiInsertion('[[Foo', 2, 5, 'Foo]Bar'), { from: 0, to: 5, insert: ':wiki[Foo\\]Bar]', cursor: 15 })
  assert.deepEqual(wikiInsertion(':wiki[[draft', 6, 12, '[draft]'), { from: 6, to: 12, insert: '\\[draft\\]]', cursor: 16 })
  const escaped = ':wiki[Foo\\]Bar]'
  const edit = wikiInsertion(escaped, 6, 9, 'Baz')
  assert.equal(escaped.slice(0, edit.from) + edit.insert + escaped.slice(edit.to), ':wiki[Baz]')
  const nested = ':wiki[[draft]]'
  const nestedEdit = wikiInsertion(nested, 6, 12, 'Baz')
  assert.equal(nested.slice(0, nestedEdit.from) + nestedEdit.insert + nested.slice(nestedEdit.to), ':wiki[Baz]')
})

test('embed completion uses includes only for a standalone legacy embed', () => {
  assert.equal(wikiInsertion('  ![[Pa]]  ', 5, 7, 'Part').insert, '{{ Part.crv }}')
  assert.equal(wikiInsertion('See ![[Pa]]', 7, 9, 'Part').insert, ':wiki[Part]{embed}')
  assert.equal(wikiInsertion('![[Part#He]]', 8, 10, 'Heading', true, 'custom-id').insert, '{{ Part.crv#custom-id }}')
  assert.equal(wikiInsertion('![[Part#He]]', 8, 10, 'Heading', true).insert, ':wiki[Part#Heading]{embed}')
  assert.equal(wikiInsertion('![[My', 3, 5, 'My Note').insert, '{{ "My Note.crv" }}')
  assert.equal(wikiInsertion('![[Pa]]', 3, 5, 'Part', false, undefined, '/shared/Part.crv').insert, '{{ /shared/Part.crv }}')
  assert.equal(wikiInsertion('![[Part#He]]', 8, 10, 'Heading', true, 'custom-id', '/shared/Part.crv').insert, '{{ /shared/Part.crv#custom-id }}')
})

test('completing inside an existing link replaces the rest of its target and keeps the brackets and alias', () => {
  assert.deepEqual(wikiInsertion('[[Guide]]', 2, 4, 'Guide'), { from: 0, to: 9, insert: ':wiki[Guide]', cursor: 12 })
  assert.deepEqual(wikiInsertion('[[Gu|label]]', 2, 4, 'Guide'), { from: 0, to: 12, insert: ':wiki[Guide|label]', cursor: 11 })
  assert.deepEqual(wikiInsertion('[[Gu#Top]]', 2, 4, 'Guide'), { from: 0, to: 10, insert: ':wiki[Guide#Top]', cursor: 11 })
  assert.deepEqual(wikiInsertion('[[Guide#In]]', 8, 10, 'Intro', true), { from: 0, to: 12, insert: ':wiki[Guide#Intro]', cursor: 18 })
  assert.deepEqual(wikiInsertion('[[Guide#Inxx', 8, 10, 'Intro', true), { from: 0, to: 12, insert: ':wiki[Guide#Intro]', cursor: 18 })
})

test('completion preserves an unfinished legacy alias or heading on the same line', () => {
  assert.deepEqual(wikiInsertion('[[Gu|label', 2, 4, 'Guide'), { from: 0, to: 10, insert: ':wiki[Guide|label]', cursor: 11 })
  assert.deepEqual(wikiInsertion('[[Gu#Top', 2, 4, 'Guide'), { from: 0, to: 8, insert: ':wiki[Guide#Top]', cursor: 11 })
  assert.deepEqual(wikiInsertion('[[Gu|label\nnext', 2, 4, 'Guide'), { from: 0, to: 10, insert: ':wiki[Guide|label]', cursor: 11 })
})

test('legacy completion escapes brackets in a retained alias', () => {
  const source = '[[Gu|a[b]]'
  const edit = wikiInsertion(source, 2, 4, 'Guide')
  assert.equal(source.slice(0, edit.from) + edit.insert + source.slice(edit.to), ':wiki[Guide|a\\[b]')
})

test('a tilde run is text, so completion works after it', () => {
  const source = '~~~\n\n:wiki[Pa'
  assert.equal(wikiContext(source, source.length)?.query, 'Pa')
  const fenced = '```\n\n:wiki[Pa'
  assert.equal(wikiContext(fenced, fenced.length), null)
})
