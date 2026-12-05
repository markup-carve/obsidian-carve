import test from 'node:test'
import assert from 'node:assert/strict'
import { parseWithDiagnostics } from '@markup-carve/carve'
import { sourceLintDelay, sourceLintDiagnostics } from '../dist-test/source-lint.js'

function issue(startOffset, endOffset, severity = 'error', code = 'parse-error', channel = 'parse') {
  return { range: { startOffset, endOffset }, severity, code, channel, message: `${code} message` }
}

test('engine diagnostic ranges count UTF-8 bytes', () => {
  const source = 'Ü ä 😀\n::: note\n'
  const diagnostic = parseWithDiagnostics(source).diagnostics.find((entry) => entry.code === 'unclosed-container-fence')
  assert.ok(diagnostic)
  assert.equal(diagnostic.range.startOffset, Buffer.byteLength('Ü ä 😀\n'))
  assert.notEqual(diagnostic.range.startOffset, source.indexOf(':::'))
  assert.deepEqual(sourceLintDiagnostics([diagnostic], source).map(({ from, to }) => ({ from, to })), [{ from: source.indexOf(':::'), to: source.length - 1 }])
})

test('source lint maps severity and excludes non-parse and include diagnostics', () => {
  const source = 'abcd'
  assert.deepEqual(sourceLintDiagnostics([
    issue(0, 1, 'error'), issue(1, 2, 'warning'), issue(2, 3, 'hint'),
    issue(0, 1, 'error', 'include-missing'), issue(0, 1, 'error', 'other', 'render'),
  ], source), [
    { from: 0, to: 1, severity: 'error', message: 'parse-error message' },
    { from: 1, to: 2, severity: 'warning', message: 'parse-error message' },
    { from: 2, to: 3, severity: 'info', message: 'parse-error message' },
  ])
})

test('empty ranges remain visible and offsets clamp to document end', () => {
  const source = 'Ü😀x'
  assert.deepEqual(sourceLintDiagnostics([
    issue(2, 2), issue(99, 99), issue(0, 99),
  ], source).map(({ from, to }) => ({ from, to })), [
    { from: 1, to: 3 }, { from: source.length - 1, to: source.length }, { from: 0, to: source.length },
  ])
  assert.deepEqual(sourceLintDiagnostics([issue(0, 0)], '').map(({ from, to }) => ({ from, to })), [{ from: 0, to: 0 }])
  assert.deepEqual(sourceLintDiagnostics([issue(2, 2), issue(6, 6)], 'Ü😀').map(({ from, to }) => ({ from, to })), [{ from: 1, to: 3 }, { from: 1, to: 3 }])
})

test('lint delay grows by one millisecond per kilobyte and caps at three seconds', () => {
  assert.equal(sourceLintDelay(0), 250)
  assert.equal(sourceLintDelay(1000), 251)
  assert.equal(sourceLintDelay(3000000), 3000)
})
