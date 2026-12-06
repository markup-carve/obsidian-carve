import assert from 'node:assert/strict'
import test from 'node:test'
import { EditorState } from '@codemirror/state'
import { pasteRanges, startPasteRange, stopPasteRange } from '../dist-test/source-paste-range.js'

test('pending paste selection follows edits before, inside, and after it', () => {
  let state = EditorState.create({ doc: 'aa TARGET zz', extensions: [pasteRanges] })
  state = state.update({ effects: startPasteRange.of({ id: 1, from: 3, to: 9 }) }).state
  state = state.update({ changes: { from: 0, insert: 'pre ' } }).state
  state = state.update({ changes: { from: 10, insert: '!' } }).state
  state = state.update({ changes: { from: state.doc.length, insert: ' tail' } }).state
  const range = state.field(pasteRanges).get(1)
  assert.deepEqual(range, { from: 7, to: 14, deleted: false })
  state = state.update({ changes: { from: range.from, to: range.to, insert: '![image](/a.png)' }, effects: stopPasteRange.of(1) }).state
  assert.equal(state.doc.toString(), 'pre aa ![image](/a.png) zz tail')
  assert.equal(state.field(pasteRanges).size, 0)
})

test('fully deleted pending selection inserts at mapped caret without overwriting edits', () => {
  let state = EditorState.create({ doc: 'aa TARGET zz', extensions: [pasteRanges] })
  state = state.update({ effects: startPasteRange.of({ id: 1, from: 3, to: 9 }) }).state
  state = state.update({ changes: { from: 3, to: 9 } }).state
  state = state.update({ changes: { from: 0, insert: 'pre ' } }).state
  const range = state.field(pasteRanges).get(1)
  assert.deepEqual(range, { from: 7, to: 7, deleted: true })
  state = state.update({ changes: { from: range.from, to: range.to, insert: '![image](/a.png)' } }).state
  assert.equal(state.doc.toString(), 'pre aa ![image](/a.png) zz')
})

test('pending pastes have independent ranges', () => {
  let state = EditorState.create({ doc: 'one two three', extensions: [pasteRanges] })
  state = state.update({ effects: [startPasteRange.of({ id: 1, from: 0, to: 3 }), startPasteRange.of({ id: 2, from: 8, to: 13 })] }).state
  state = state.update({ changes: { from: 4, insert: 'new ' } }).state
  assert.deepEqual(state.field(pasteRanges).get(1), { from: 0, to: 3, deleted: false })
  assert.deepEqual(state.field(pasteRanges).get(2), { from: 12, to: 17, deleted: false })
  state = state.update({ effects: stopPasteRange.of(1) }).state
  assert.equal(state.field(pasteRanges).has(1), false)
  assert.equal(state.field(pasteRanges).has(2), true)
})
