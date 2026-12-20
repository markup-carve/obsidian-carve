import { test } from 'node:test'
import assert from 'node:assert/strict'
import { frontmatterTagEdits, propertyType, removeProperty, renameProperty, setProperty } from '../dist-test/properties.js'
import { extractMetadata } from '../dist-test/metadata.js'

const apply = (source, edit) => { if (edit instanceof Error) throw edit; return source.slice(0, edit.from) + edit.insert + source.slice(edit.to) }
const applyAll = (source, edits) => [...edits].sort((a, b) => b.from - a.from).reduce((text, edit) => apply(text, edit), source)

const yaml = '---\ntitle: "Hi"   # kept\ntags:\n  - a\n  - b\ncount: 3\n---\n\nBody\n'
const toml = '---toml\ntitle = "Hi"\nlist = [\n  "a",\n  "b",\n]\nwhen = 2026-12-20\n\n[extra]\nx = 1\n---\n\nBody\n'
const json = '---json\n{\n  "title": "Hi",\n  "tags": ["a", "b"],\n  "n": 1\n}\n---\n\nBody\n'

test('setting one key leaves every other key byte-for-byte', () => {
  assert.equal(apply(yaml, setProperty(yaml, 'count', 4)), yaml.replace('count: 3', 'count: 4'))
  assert.equal(apply(yaml, setProperty(yaml, 'tags', ['a', 'c'])), yaml.replace('  - b', '  - c'))
  assert.equal(apply(toml, setProperty(toml, 'list', ['z'])), toml.replace('list = [\n  "a",\n  "b",\n]', 'list = [ "z" ]'))
  assert.equal(apply(toml, setProperty(toml, 'when', '2026-12-21', 'date')), toml.replace('2026-12-20', '2026-12-21'))
  assert.equal(apply(json, setProperty(json, 'n', true)), json.replace('"n": 1', '"n": true'))
  for (const [source, format] of [[yaml, 'yaml'], [toml, 'toml'], [json, 'json']]) {
    const next = apply(source, setProperty(source, 'title', 'Other'))
    assert.equal(extractMetadata(next).properties.title, 'Other', format)
    assert.ok(next.endsWith('---\n\nBody\n'))
  }
})

test('adds keys in the frontmatter format, TOML ones before the first table', () => {
  assert.deepEqual(extractMetadata(apply(yaml, setProperty(yaml, 'done', false))).properties.done, false)
  const t = apply(toml, setProperty(toml, 'new key', 'v'))
  assert.match(t, /"new key" = "v"\n\[extra\]/)
  assert.equal(extractMetadata(t).properties['new key'], 'v')
  assert.equal(extractMetadata(t).properties.extra.x, 1)
  assert.deepEqual(extractMetadata(apply(json, setProperty(json, 'more', ['x']))).properties.more, ['x'])
  assert.deepEqual(extractMetadata(apply('---json\n{}\n---\n', setProperty('---json\n{}\n---\n', 'a', 1))).properties, { a: 1 })
  assert.equal(apply('Body\n', setProperty('Body\n', 'status', 'draft')), '---\nstatus: draft\n---\n\nBody\n')
})

test('removes and renames keys', () => {
  assert.equal(apply(yaml, removeProperty(yaml, 'tags')), yaml.replace('tags:\n  - a\n  - b\n', ''))
  assert.equal(apply(toml, removeProperty(toml, 'list')), toml.replace('list = [\n  "a",\n  "b",\n]\n', ''))
  for (const key of ['title', 'tags', 'n']) {
    const next = extractMetadata(apply(json, removeProperty(json, key))).properties
    assert.equal(key in next, false); assert.equal(Object.keys(next).length, 2)
  }
  assert.equal(apply(yaml, renameProperty(yaml, 'count', 'total')), yaml.replace('count:', 'total:'))
  assert.equal(apply(toml, renameProperty(toml, 'title', 'a b')), toml.replace('title =', '"a b" ='))
  assert.equal(apply(json, renameProperty(json, 'n', 'm')), json.replace('"n"', '"m"'))
  assert.ok(renameProperty(yaml, 'count', 'title') instanceof Error)
})

test('refuses frontmatter it cannot splice', () => {
  assert.ok(setProperty('---\na: [1\n---\n', 'a', 1) instanceof Error)
  assert.ok(setProperty('---\n{a: 1}\n---\n', 'a', 2) instanceof Error)
  assert.ok(setProperty('---toml\na.b = 1\n---\n', 'c', 2) instanceof Error)
})

test('renames tags in frontmatter values only', () => {
  const source = '---\ntags:\n  - a\n  - "#a/b"\n  - ab\nother: a\nalso: [a]\n---\n'
  assert.equal(applyAll(source, frontmatterTagEdits(source, 'a', 'z')), source.replace('  - a\n', '  - z\n').replace('"#a/b"', '"#z/b"'))
  assert.equal(applyAll('---\ntags: a, b\n---\n', frontmatterTagEdits('---\ntags: a, b\n---\n', 'b', 'c')), '---\ntags: a, c\n---\n')
  assert.equal(applyAll(json, frontmatterTagEdits(json, 'b', 'c')), json.replace('"b"]', '"c"]'))
  assert.equal(applyAll(toml.replace('list', 'tags'), frontmatterTagEdits(toml.replace('list', 'tags'), 'a', 'q')), toml.replace('list', 'tags').replace('"a"', '"q"'))
})

test('picks an editor per value', () => {
  assert.equal(propertyType(['a']), 'list')
  assert.equal(propertyType(true), 'checkbox')
  assert.equal(propertyType(2), 'number')
  assert.equal(propertyType('2026-12-20'), 'date')
  assert.equal(propertyType('x', 'date'), 'date')
  assert.equal(propertyType('x', 'tags'), 'list')
  assert.equal(propertyType({ a: 1 }), null)
  assert.equal(propertyType(extractMetadata(toml).properties.when), 'date')
})
