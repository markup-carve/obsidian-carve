import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_EDITOR_CONFIG, editorConfig } from '../dist-test/editor-config.js'

test('reads Obsidian editor settings from the vault config', () => {
  const values = { spellcheck: false, vimMode: true, readableLineLength: false }
  const vault = { getConfig(key) { return values[key] } }
  assert.deepEqual(editorConfig(vault), values)
})

test('falls back to Obsidian defaults without a reader or with odd values', () => {
  assert.deepEqual(editorConfig({}), DEFAULT_EDITOR_CONFIG)
  assert.deepEqual(editorConfig({ getConfig: () => 'yes' }), DEFAULT_EDITOR_CONFIG)
})
