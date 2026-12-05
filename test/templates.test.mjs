import assert from 'node:assert/strict'
import test from 'node:test'
import { applyTemplate, escapeInline } from '../dist-test/templates.js'

const values = { title: 'Kickoff', formatDate: (pattern) => pattern.replace('YYYY', '2026').replace('MM', '12').replace('DD', '06') }

test('title, date and cursor are filled in, and the cursor is placed', () => {
  const source = '= :tpl[title]\n\nDate: :tpl[date]{format="YYYY-MM-DD"}\n\n- :tpl[cursor]\n'
  const result = applyTemplate(source, values)
  assert.equal(result.text, '= Kickoff\n\nDate: 2026-12-06\n\n- \n')
  assert.equal(result.cursor, result.text.indexOf('- ') + 2)
  assert.deepEqual(result.unknown, [])
})

test('date without a format uses YYYY-MM-DD', () => {
  assert.equal(applyTemplate(':tpl[date]', values).text, '2026-12-06')
})

test('a placeholder inside code stays as written', () => {
  const source = 'Write `:tpl[title]` for the title.\n\n```\n:tpl[date]\n```\n'
  assert.equal(applyTemplate(source, values).text, source)
})

test('an unknown placeholder stays and is reported', () => {
  const result = applyTemplate('a :tpl[foo] b', values)
  assert.equal(result.text, 'a :tpl[foo] b')
  assert.deepEqual(result.unknown, ['foo'])
  assert.equal(result.cursor, null)
})

test('snippets and includes in the template are copied unchanged', () => {
  const source = '{$proj}: Atlas\n\n= :tpl[title] for {{ $proj }}\n\n{{ parts/footer.crv }}\n'
  assert.equal(applyTemplate(source, values).text, '{$proj}: Atlas\n\n= Kickoff for {{ $proj }}\n\n{{ parts/footer.crv }}\n')
})

test('a note name with markup characters stays text', () => {
  assert.equal(escapeInline('a_b *c* [d]'), 'a\\_b \\*c\\* \\[d\\]')
  assert.equal(applyTemplate('= :tpl[title]', { ...values, title: 'Q4_plan' }).text, '= Q4\\_plan')
})

test('non-ASCII before a placeholder keeps offsets right', () => {
  assert.equal(applyTemplate('Grüße 😀 :tpl[title]!', values).text, 'Grüße 😀 Kickoff!')
})
