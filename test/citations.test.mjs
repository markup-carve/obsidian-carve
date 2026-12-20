import assert from 'node:assert/strict'
import test from 'node:test'
import { citationChoices, citeContext, documentCitationKeys, parseCslJson } from '../dist-test/citations.js'
import { renderCarve } from '../dist-test/render.js'
import { DEFAULT_EXTENSIONS } from '../dist-test/standard-extensions.js'

const library = [
  { id: 'doe2019', author: [{ family: 'Doe', given: 'Jane' }], issued: { 'date-parts': [[2019]] }, title: 'On Things' },
  { id: 'roe2021', author: [{ literal: 'Roe Group' }], issued: { literal: '2021' }, title: 'More Things' },
]
const note = '= Paper\n\nAs shown :cite[smith2020] and :cite[doe2019; roe2021]{locator="p. 4"}, not :cite[nobody].\n\n::: references\n:: smith2020\n: Smith, J. 2020. A Book.\n:::\n'

test('a CSL-JSON library parses, and a bad one says why', () => {
  assert.deepEqual(parseCslJson(JSON.stringify(library)), { entries: library })
  assert.match(parseCslJson('{').error, /^not JSON/)
  assert.deepEqual(parseCslJson('{"id":"x"}'), { entries: [], error: 'expected a JSON array of CSL entries' })
  assert.deepEqual(parseCslJson('[{"id":"a"},{"title":"no id"},{"id":""}]'), { entries: [{ id: 'a' }], error: '2 entries without a string id were skipped' })
})

test('the note\'s own references directive is the pool without a library', () => {
  const html = renderCarve(note, DEFAULT_EXTENSIONS)
  assert.match(html, /<a href="#ref-smith2020" data-cite-key="smith2020">1<\/a>/)
  assert.match(html, /<li id="ref-smith2020">Smith, J\. 2020\. A Book\.<\/li>/)
  assert.doesNotMatch(html, /ref-doe2019/)
})

test('the library resolves the keys the note does not define, after its own entries', () => {
  const html = renderCarve(note, { ...DEFAULT_EXTENSIONS, bibliography: library })
  const items = [...html.matchAll(/<li id="ref-([^"]+)"/g)].map((match) => match[1])
  assert.deepEqual(items, ['smith2020', 'doe2019', 'roe2021'])
  assert.match(html, /Doe, Jane \(2019\)\. On Things\./)
  assert.match(html, /nobody/)
  assert.doesNotMatch(html, /ref-nobody/)
})

test('the citation style setting selects author-date', () => {
  const html = renderCarve('See :cite[doe2019].\n\n::: references\n:::\n', { ...DEFAULT_EXTENSIONS, citationMode: 'author-date', bibliography: library })
  assert.match(html, />Doe 2019</)
})

test('turning citations off leaves the core fallback', () => {
  const html = renderCarve(note, { ...DEFAULT_EXTENSIONS, glossaryAndCitations: false, bibliography: library })
  assert.doesNotMatch(html, /data-cite-key/)
})

test('completion starts after :cite[ and after each ;', () => {
  const at = (text) => citeContext(text, text.length)
  assert.deepEqual(at('See :cite['), { from: 10, to: 10, query: '' })
  assert.deepEqual(at('See :cite[do'), { from: 10, to: 12, query: 'do' })
  assert.deepEqual(at('See :cite[doe2019; ro'), { from: 19, to: 21, query: 'ro' })
  assert.deepEqual(at('See :cite[doe2019;ro'), { from: 18, to: 20, query: 'ro' })
  const editing = 'See :cite[doe2019; roe] now'
  assert.deepEqual(citeContext(editing, 12), { from: 10, to: 17, query: 'do' })
  assert.deepEqual(citeContext(editing, 20), { from: 19, to: 22, query: 'r' })
  const unclosed = 'See :cite[do, then compare.'
  assert.deepEqual(citeContext(unclosed, 12), { from: 10, to: 12, query: 'do' })
  assert.deepEqual(citeContext('See :cite[doe2019. Then', 12), { from: 10, to: 17, query: 'do' })
  assert.deepEqual(citeContext('See :cite[do then', 12), { from: 10, to: 12, query: 'do' })
  assert.deepEqual(citeContext('See :cite[Doe@2000] x', 12), { from: 10, to: 18, query: 'Do' })
  assert.deepEqual(citeContext('See :cite[a; Doe 2000 ; b]', 15), { from: 13, to: 21, query: 'Do' })
  assert.deepEqual(citeContext('See :cite[do, then compare \\] here.', 12), { from: 10, to: 12, query: 'do' })
  assert.deepEqual(citeContext('See :cite[do\\]x] here.', 12), { from: 10, to: 15, query: 'do' })
  assert.equal(at('See :cite[doe2019] and'), null)
  assert.equal(at('See :cit[do'), null)
  assert.equal(at('```\n:cite[do'), null)
})

test('completion offers the note\'s keys first, then the library', () => {
  const keys = documentCitationKeys(note + '\n::: bibliography\n:: [doe2019]{author="Doe" year="2019"}\n: Doe.\n:::\n\n::: other\n:: notakey\n: x\n:::\n')
  assert.deepEqual(keys, ['smith2020', 'doe2019'])
  assert.deepEqual(citationChoices(keys, library), [
    { key: 'smith2020', detail: 'this note' },
    { key: 'doe2019', detail: 'this note' },
    { key: 'roe2021', detail: 'Roe Group 2021: More Things' },
  ])
  assert.deepEqual(citationChoices([], library.slice(0, 1)), [{ key: 'doe2019', detail: 'Doe 2019: On Things' }])
  assert.deepEqual(documentCitationKeys('No pool here.'), [])
})
