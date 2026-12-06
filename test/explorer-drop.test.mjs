import assert from 'node:assert/strict'
import test from 'node:test'
import { explorerDropPaths, explorerDropTarget, explorerDropWiki } from '../dist-test/wiki-convert.js'

test('reads vault paths from a file-explorer drag', () => {
  const data = 'obsidian://open?vault=My%20Vault&file=notes%2FSome%20Note\nobsidian://open?vault=My%20Vault&file=pics%2Fdiagram.png'
  assert.deepEqual(explorerDropPaths(data, 'My Vault'), ['notes/Some Note', 'pics/diagram.png'])
})

test('ignores links to another vault but still claims the drag', () => {
  assert.deepEqual(explorerDropPaths('obsidian://open?vault=Other&file=x', 'Mine'), [])
})

test('other drag data is not an explorer drag', () => {
  assert.equal(explorerDropPaths('[[Note]]', 'Mine'), null)
  assert.equal(explorerDropPaths('https://example.com', 'Mine'), null)
  assert.equal(explorerDropPaths('', 'Mine'), null)
})

test('notes link in the Carve wiki form', () => {
  const link = (linktext) => explorerDropWiki(explorerDropTarget(linktext))
  assert.equal(link('Some Note.md'), ':wiki[Some Note.md]')
  assert.equal(link('Plan.crv'), ':wiki[Plan]')
  assert.equal(link('Guide.v1.crv'), ':wiki[Guide.v1.crv]')
  assert.equal(link('/docs/Guide.crv'), ':wiki[/docs/Guide]')
})

test('a closing bracket in a file name is escaped, not dropped', () => {
  assert.equal(explorerDropWiki(explorerDropTarget('Guide]Bar.crv')), ':wiki[Guide\\]Bar]')
})
