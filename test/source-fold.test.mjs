import assert from 'node:assert/strict'
import test from 'node:test'
import { foldable } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { sourceFoldRanges, sourceFolding } from '../dist-test/source-fold.js'

test('headings fold through lower levels and stop before peers', () => {
  const source = '= One\n\nBody\n\n## Child\n\nMore\n\n= Two\n\nEnd'
  const headings = sourceFoldRanges(source).filter((range) => range.kind === 'heading')
  assert.equal(headings.length, 3)
  assert.equal(source.slice(headings[0].from, headings[0].to).includes('## Child'), true)
  assert.equal(source.slice(headings[0].from, headings[0].to).includes('= Two'), false)
  assert.equal(source.slice(headings[1].from, headings[1].to).includes('More'), true)
  assert.equal(source.slice(headings[1].from, headings[1].to).includes('= Two'), false)
})

test('heading attributes stay visible and the next heading attributes stay outside the fold', () => {
  const source = '{#first}\n= One\n\nBody\n\n{#second}\n= Two'
  const [first] = sourceFoldRanges(source).filter((range) => range.kind === 'heading')
  assert.equal(first.line, 2)
  assert.equal(source.slice(first.from, first.to).includes('Body'), true)
  assert.equal(source.slice(first.from, first.to).includes('#second'), false)
})

test('code fences, colon containers, and parent list items fold', () => {
  const fence = '`'.repeat(3)
  const source = `${fence}js\nconst x = 1\n${fence}\n\n::: note\nInside\n:::\n\n- Parent\n  - Child\n`
  const ranges = sourceFoldRanges(source)
  assert.equal(ranges.filter((range) => range.kind === 'block').length, 2)
  assert.equal(ranges.filter((range) => range.kind === 'list').length, 1)
  assert.equal(source.slice(ranges.find((range) => range.kind === 'list').from, ranges.find((range) => range.kind === 'list').to).includes('Child'), true)
})

test('attributed and plain block folds begin after the opener', () => {
  for (const opener of ['```js', '::: note']) {
    const closer = opener.startsWith('`') ? '```' : ':::'
    for (const attributes of ['', '{.cls}\n']) {
      const source = `${attributes}${opener}\nInside\n${closer}`
      const [range] = sourceFoldRanges(source).filter((item) => item.kind === 'block')
      assert.equal(range.line, attributes ? 2 : 1, source)
      assert.equal(source.slice(0, range.from), `${attributes}${opener}`, source)
      assert.equal(source.slice(range.from, range.to).includes('Inside'), true, source)
      const state = EditorState.create({ doc: source, extensions: [sourceFolding] })
      assert.deepEqual(foldable(state, state.doc.line(range.line).from), { from: range.from, to: range.to }, source)
    }
  }
})
