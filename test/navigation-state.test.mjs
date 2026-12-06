import assert from 'node:assert/strict'
import test from 'node:test'
import { clampSelection, missingWikiPath, readPosition } from '../dist-test/navigation-state.js'

test('missing wiki links use Obsidian new-note folder for bare names', () => {
  assert.equal(missingWikiPath('Missing', 'books/chapter.crv', 'inbox'), 'inbox/Missing.crv')
  assert.equal(missingWikiPath('Missing.crv#part', 'books/chapter.crv', 'inbox'), 'inbox/Missing.crv')
  assert.equal(missingWikiPath('Missing', 'books/chapter.crv', '/'), 'Missing.crv')
})

test('path targets resolve beside the source or from vault root', () => {
  assert.equal(missingWikiPath('folder/Missing', 'books/chapter.crv', 'inbox'), 'books/folder/Missing.crv')
  assert.equal(missingWikiPath('/folder/Missing', 'books/chapter.crv', 'inbox'), 'folder/Missing.crv')
  assert.equal(missingWikiPath('../Missing', 'books/chapter.crv', 'inbox'), 'Missing.crv')
  assert.equal(missingWikiPath('../../Missing', 'books/chapter.crv', 'inbox'), null)
})

test('other extensions and empty targets are left to Obsidian', () => {
  assert.equal(missingWikiPath('file.pdf', 'books/chapter.crv', 'inbox'), null)
  assert.equal(missingWikiPath(' ', 'books/chapter.crv', 'inbox'), null)
})

test('stored selection is clamped to the current document', () => {
  assert.deepEqual(clampSelection(40, -2, 12), { anchor: 12, head: 0 })
  assert.deepEqual(clampSelection(2.8, Number.NaN, 12), { anchor: 2, head: 0 })
  assert.deepEqual(readPosition({ anchor: 3, head: 4, editorScroll: 50, previewScroll: 60 }), { anchor: 3, head: 4, editorScroll: 50, previewScroll: 60 })
  assert.equal(readPosition({ anchor: '3', head: 4 }), null)
})
