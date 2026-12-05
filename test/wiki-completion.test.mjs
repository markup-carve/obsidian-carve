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
  assert.equal(wikiContext('[[Done]]', 8), null)
})

test('completion stays out of inline code, fences, and comments', () => {
  for (const source of ['`[[Bad`', '```\n[[Bad', '{% [[Bad %}', '%% [[Bad']) assert.equal(wikiContext(source, source.length), null, source)
})

test('accepting a completion closes a link only when needed', () => {
  assert.deepEqual(wikiInsertion('[[Gu', 2, 4, 'Guide.md'), { from: 2, to: 4, insert: 'Guide.md]]', cursor: 12 })
  assert.deepEqual(wikiInsertion('[[Gu]]', 2, 4, 'Guide.md'), { from: 2, to: 4, insert: 'Guide.md', cursor: 12 })
})

test('completing inside an existing link replaces the rest of its target and keeps the brackets and alias', () => {
  assert.deepEqual(wikiInsertion('[[Guide]]', 2, 4, 'Guide'), { from: 2, to: 7, insert: 'Guide', cursor: 9 })
  assert.deepEqual(wikiInsertion('[[Gu|label]]', 2, 4, 'Guide'), { from: 2, to: 4, insert: 'Guide', cursor: 7 })
  assert.deepEqual(wikiInsertion('[[Gu#Top]]', 2, 4, 'Guide'), { from: 2, to: 4, insert: 'Guide', cursor: 7 })
  assert.deepEqual(wikiInsertion('[[Guide#In]]', 8, 10, 'Intro', true), { from: 8, to: 10, insert: 'Intro', cursor: 15 })
  assert.deepEqual(wikiInsertion('[[Guide#Inxx', 8, 10, 'Intro', true), { from: 8, to: 12, insert: 'Intro]]', cursor: 15 })
})
