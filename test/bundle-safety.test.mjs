import assert from 'node:assert/strict'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkBundle, MAX_BUNDLE_BYTES } from '../scripts/check-bundle-safety.mjs'

const directory = mkdtempSync(join(tmpdir(), 'obsidian-carve-bundle-'))
const check = (source) => {
  const path = join(directory, 'main.js')
  writeFileSync(path, source)
  return () => checkBundle(path)
}

test('bundle guard rejects runtime code loaders', () => {
  for (const source of [
    'document.createElement("script")',
    "document.createElement('script')",
    'eval("code")',
    'new Function("code")',
    'import("https://example.test/script.js")',
  ]) assert.throws(check(source), /forbidden runtime code loading/)
  assert.match(check('const safe = true')(), /no runtime code loading found/)
})

test('bundle guard accepts the size limit and rejects one byte over it', () => {
  assert.match(check('x'.repeat(MAX_BUNDLE_BYTES))(), /no runtime code loading found/)
  assert.throws(check('x'.repeat(MAX_BUNDLE_BYTES + 1)), /above the 4500000 byte bundle limit/)
})

test('bundle guard catches 1,000 spacing, quoting, and surrounding-code variants', () => {
  for (let index = 0; index < 1000; index++) {
    const gap = [' ', '\n', '\t', '  '][index % 4]
    const quote = index % 2 ? "'" : '"'
    const calls = [
      `document.createElement${gap}(${gap}${quote}script${quote}${gap})`,
      `eval${gap}(${quote}code${quote})`,
      `new${gap}Function${gap}(${quote}code${quote})`,
      `import${gap}(${quote}https://example.test/script.js${quote})`,
      `import${gap}(${quote}//example.test/script.js${quote})`,
    ]
    const source = `const before${index} = true;\n${calls[index % calls.length]};\nconst after${index} = true;`
    assert.throws(check(source), /forbidden runtime code loading/, `variant ${index}`)
  }
})
