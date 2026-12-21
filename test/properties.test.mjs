import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exactDecimal, frontmatterTagEdits, inexactProperties, propertyType, propertyValues, removeProperty, renameProperty, setProperty } from '../dist-test/properties.js'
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

test('keeps CRLF and BOM notes in one frontmatter block', () => {
  const crlf = '---\r\na: 1\r\nb: 2\r\n---\r\n\r\nBody'
  assert.equal(apply(crlf, setProperty(crlf, 'c', 3)), '---\r\na: 1\r\nb: 2\r\nc: 3\r\n---\r\n\r\nBody')
  assert.equal(apply(crlf, removeProperty(crlf, 'a')), '---\r\nb: 2\r\n---\r\n\r\nBody')
  const bom = '\uFEFF---\na: 1\n---\n\nBody'
  assert.equal(apply(bom, setProperty(bom, 'a', 2)), '\uFEFF---\na: 2\n---\n\nBody')
})

test('TOML: tables, nested arrays and multi-line strings stay intact', () => {
  const nested = '---toml\nm = [\n  [1, 2],\n]\ns = """\n[x]\n"""\n---\n'
  const next = apply(nested, setProperty(nested, 'k', 'v'))
  assert.equal(JSON.stringify(extractMetadata(next).properties), JSON.stringify({ m: [[1, 2]], s: '[x]\n', k: 'v' }))
  const table = '---toml\na = 1\n[title]\nx = 2\n---\n'
  assert.ok(renameProperty(table, 'a', 'title') instanceof Error)
  assert.ok(setProperty(table, 'title', 'x') instanceof Error)
  assert.ok(setProperty('---toml\na = 1\na = 2\n---\n', 'b', 1) instanceof Error)
})

test('YAML shapes that a splice would break are read-only', () => {
  assert.ok(propertyValues('---\n  a: A\n  b: B\n---\n') instanceof Error)
  assert.ok(propertyValues('---\na: &base Hello\nb: *base\n---\n') instanceof Error)
  assert.deepEqual(propertyValues('---\n---\n\nBody'), {})
  assert.deepEqual(propertyValues('Body'), {})
})

test('tag edits: block scalars, comments, delimited strings, merges', () => {
  const block = '---\ntags: >-\n  old\n---\nBody'
  assert.deepEqual(frontmatterTagEdits(block, 'old', 'new'), [])
  const comment = '---toml\ntags = ["old"] # "old"\nnested = { tags = "old" }\n---\n'
  assert.equal(applyAll(comment, frontmatterTagEdits(comment, 'old', 'new')), comment.replace('["old"]', '["new"]'))
  for (const source of ['---json\n{"tags": "old, other"}\n---\n', '---toml\ntags = "old, other"\n---\n']) assert.match(applyAll(source, frontmatterTagEdits(source, 'old', 'new')), /"new, other"/)
  const merge = '---\ntags: [old, new, x]\n---\n'
  assert.deepEqual(extractMetadata(applyAll(merge, frontmatterTagEdits(merge, 'old', 'new'))).properties.tags, ['new', 'x'])
  const mergeJson = '---json\n{"tags": ["old", "new"], "a": 1}\n---\n'
  assert.deepEqual(extractMetadata(applyAll(mergeJson, frontmatterTagEdits(mergeJson, 'old', 'new'))).properties, { tags: ['new'], a: 1 })
})

test('nested and multi-line values stay read-only whatever the assigned type', () => {
  assert.equal(propertyType({ a: 1 }, 'text'), null)
  assert.equal(propertyType([{ a: 1 }], 'multitext'), null)
  assert.equal(propertyType('one\ntwo'), null)
  assert.equal(propertyType('abc', 'number'), 'text')
  assert.equal(propertyType(undefined, 'checkbox'), 'checkbox')
  assert.deepEqual(extractMetadata(apply('---\nn: [1, 2]\n---\n', setProperty('---\nn: [1, 2]\n---\n', 'n', [1]))).properties.n, [1])
})

test('review round 2: CRLF TOML, comments, empty JSON, YAML terminator, datetimes', () => {
  const crlfToml = '---toml\r\na = 42\r\nb = "keep"\r\n---\r\n'
  assert.equal(apply(crlfToml, setProperty(crlfToml, 'a', 1)), crlfToml.replace('a = 42', 'a = 1'))
  const commented = '---\ntitle: # description\nnext: 1\n---\n'
  assert.equal(apply(commented, setProperty(commented, 'title', 'Hello')), '---\ntitle: Hello # description\nnext: 1\n---\n')
  assert.deepEqual(extractMetadata(apply('---json\n---\n', setProperty('---json\n---\n', 'a', 1))).properties, { a: 1 })
  const terminated = '---\na: 1\n...\n---\n'
  assert.deepEqual(propertyValues(apply(terminated, setProperty(terminated, 'b', 2))), { a: 1, b: 2 })
  const offset = '---toml\nat = 2026-01-01T10:00:23+01:00\n---\n'
  assert.equal(apply(offset, setProperty(offset, 'at', '2026-01-02T10:00:23+01:00', 'datetime')), offset.replace('01T', '02T'))
})

test('review round 2: tag merges keep comments and merge delimited strings', () => {
  const toml = '---toml\ntags = ["old", "new"] # keep this\n---\n'
  assert.match(applyAll(toml, frontmatterTagEdits(toml, 'old', 'new')), /# keep this/)
  const yaml = '---\ntags: old, new\n---\n'
  assert.equal(applyAll(yaml, frontmatterTagEdits(yaml, 'old', 'new')), '---\ntags: new\n---\n')
  const three = '---\ntags: a, old, new, b\n---\n'
  assert.equal(applyAll(three, frontmatterTagEdits(three, 'old', 'new')), '---\ntags: a, new, b\n---\n')
})

test('review round 3: unrelated duplicates, comments, terminators, JSON twins, TOML literals', () => {
  assert.deepEqual(frontmatterTagEdits('---\ntags: x, x\n---\n', 'old', 'new'), [])
  assert.deepEqual(frontmatterTagEdits('---\ntags: [x, x]\n---\n', 'old', 'new'), [])
  const keep = '---\ntags: [x, x, old, new]\n---\n'
  assert.deepEqual(extractMetadata(applyAll(keep, frontmatterTagEdits(keep, 'old', 'new'))).properties.tags, ['x', 'x', 'new'])
  const header = '---\ntags: # important\n  - old\n  - new\n---\n'
  assert.match(applyAll(header, frontmatterTagEdits(header, 'old', 'new')), /# important/)
  const toml = '---toml\ncount = 3 # manually verified\ns = "a # b"\n---\n'
  assert.equal(apply(toml, setProperty(toml, 'count', 4)), toml.replace('count = 3', 'count = 4'))
  assert.equal(apply(toml, setProperty(toml, 's', 'c')), toml.replace('"a # b"', '"c"'))
  const terminated = '---\na: 1\n... # end\n---\n'
  assert.deepEqual(propertyValues(apply(terminated, setProperty(terminated, 'b', 2))), { a: 1, b: 2 })
  assert.ok(propertyValues('---json\n{"name": 1, "name": 2}\n---\n') instanceof Error)
  assert.ok(setProperty('---toml\nat = 2026-01-01T10:00:23Z\n---\n', 'at', '2026-01-30T25:00:00', 'datetime') instanceof Error)
})

test('review round 4: unknown formats, comments in entries, key twins, CRLF TOML comments, local times', () => {
  assert.ok(propertyValues('---JSON\n{"tags": ["old", "new"]}\n---\n') instanceof Error)
  assert.deepEqual(frontmatterTagEdits('---JSON\n{"tags": ["old", "new"]}\n---\n', 'old', 'new'), [])
  assert.ok(setProperty('---\ntags:\n  - old # Important\n---\n', 'tags', ['old', 'x']) instanceof Error)
  assert.ok(propertyValues('---\n1: first\n"1": second\n---\n') instanceof Error)
  const crlf = '---toml\r\n# comment\r\na = 1\r\n---\r\n'
  assert.equal(apply(crlf, setProperty(crlf, 'a', 2)), crlf.replace('a = 1', 'a = 2'))
  assert.equal(propertyType(extractMetadata('---toml\nwhen = 04:32:00\n---\n').properties.when), null)
})

test('review round 5: BOM notes, parsed YAML comments, null keys, atomic list tags, comment-only YAML', () => {
  const bom = '\uFEFF# Heading\r\n'
  const next = apply(bom, setProperty(bom, 'a', 1))
  assert.equal(next, '\uFEFF---\r\na: 1\r\n---\r\n\r\n# Heading\r\n')
  assert.equal(extractMetadata(next).headings.length, 1)
  const apostrophe = "---\ntags:\n  - bob's # don't change this\n  - old\n  - new\n---\n"
  assert.match(applyAll(apostrophe, frontmatterTagEdits(apostrophe, 'old', 'new')), /# don't change this/)
  const hash = '---\nlang: C#\nurl: https://example.com/doc#topic\ncount: 3 # kept\n---\n'
  assert.equal(apply(hash, setProperty(hash, 'lang', 'Go')), hash.replace('C#', 'Go'))
  assert.equal(apply(hash, setProperty(hash, 'count', 4)), hash.replace('count: 3', 'count: 4'))
  assert.ok(propertyValues('---\n~: original\n---\n') instanceof Error)
  const phrase = '---\ntags: ["old project", other, old]\n---\n'
  assert.equal(applyAll(phrase, frontmatterTagEdits(phrase, 'old', 'new')), '---\ntags: ["old project", other, new]\n---\n')
  assert.equal(applyAll(phrase, frontmatterTagEdits(phrase, 'old project', 'p')), '---\ntags: ["p", other, old]\n---\n')
  const commentOnly = '---\n# just a note\n---\n'
  assert.deepEqual(propertyValues(commentOnly), {})
  assert.deepEqual(propertyValues(apply(commentOnly, setProperty(commentOnly, 'a', 1))), { a: 1 })
})

test('review round 6: comments inside values, rounded numbers, multi-line elements, tagged empties', () => {
  const toml = '---toml\ntags = [\n  "old", # important\n  "new"\n] # list\n---\n'
  assert.match(applyAll(toml, frontmatterTagEdits(toml, 'old', 'new')), /# important/)
  assert.ok(setProperty(toml, 'tags', ['x']) instanceof Error)
  const flow = '---\ntags: [old, new, # important\n]\n---\n'
  assert.match(applyAll(flow, frontmatterTagEdits(flow, 'old', 'new')), /# important/)
  assert.ok(setProperty('---\ntitle: >- # important\n  Hello\n---\n', 'title', 'x') instanceof Error)
  assert.equal(propertyType([9007199254740993, 'x']), null)
  assert.equal(propertyType(9007199254740993), null)
  assert.equal(propertyType(['a\nb\n\n', 'x']), null)
  assert.ok(propertyValues('---\ntitle: !!str\n---\n') instanceof Error)
})

test('review round 7: frontmatter after a blank line, long multi-line TOML, trailing quotes', () => {
  assert.ok(setProperty('\n---yaml\ntitle: Hello\n---\n', 'a', 1) instanceof Error)
  const long = `---toml\ndescription = """\n${'line\n'.repeat(4000)}"""\nnext = 1\n---\n`
  const started = performance.now()
  assert.equal(propertyValues(long).next, 1)
  assert.ok(performance.now() - started < 1000)
  const quotes = '---toml\na = """This is a "quote"""" # keep me\n---\n'
  assert.equal(apply(quotes, setProperty(quotes, 'a', 'x')), '---toml\na = "x" # keep me\n---\n')
})

test('review round 8: CRLF empty frontmatter, fractional TOML timestamps', () => {
  const empty = '---\r\n---\r\nBody'
  assert.equal(apply(empty, setProperty(empty, 'a', 1)), '---\r\na: 1\r\n---\r\nBody')
  assert.equal(propertyType(extractMetadata('---toml\nat = 2026-01-01T12:23:34.123456+12:00\n---\n').properties.at), null)
})

test('review round 9: multi-line single quotes, TOML datetimes, no-break spaces', () => {
  const quoted = "---\ntags: 'old\n\n  other'\n---\n"
  const renamed = applyAll(quoted, frontmatterTagEdits(quoted, 'old', 'new'))
  assert.equal(extractMetadata(renamed).properties.tags, 'new\nother')
  const toml = '---toml\nat = 2026-01-01T10:00:23Z\n---\n'
  assert.equal(propertyType(extractMetadata(toml).properties.at), 'datetime')
  assert.equal(propertyType(extractMetadata(toml).properties.at, 'datetime'), 'datetime')
  assert.equal(propertyType(extractMetadata('---toml\nat = 2026-01-01T10:00:23.5Z\n---\n').properties.at, 'datetime'), null)
  const nbsp = '---\ntitle: Hello\u00a0\nnext: 1\n---\n'
  assert.deepEqual(propertyValues(apply(nbsp, setProperty(nbsp, 'title', ''))), { title: '', next: 1 })
})

test('review round 10: TOML sub-millisecond literals, flow lists with comments, impossible days', () => {
  const toml = '---toml\nat = 2026-01-01T10:00:23.000123+01:00\n---\n'
  assert.equal(propertyValues(toml).at, '2026-01-01T10:00:23.000123+01:00')
  assert.equal(apply(toml, setProperty(toml, 'at', '2026-01-02T10:00:23.000123+01:00', 'datetime')), toml.replace('01T', '02T'))
  const flow = '---\ntags: [old] # keep\nnext: 1\n---\n'
  const added = apply(flow, setProperty(flow, 'tags', ['old', 'x']))
  assert.equal(added, '---\ntags: [old, x] # keep\nnext: 1\n---\n')
  assert.ok(!(setProperty(added, 'tags', ['old']) instanceof Error))
})

test('review round 11: TOML datetime spellings keep their type', () => {
  for (const literal of ['2026-01-01 10:00:23Z', '2026-01-01t10:00:23z']) {
    const toml = `---toml\nwhen = ${literal}\n---\n`
    const value = propertyValues(toml).when
    assert.equal(propertyType(value), 'datetime', literal)
    const next = apply(toml, setProperty(toml, 'when', value.replace('01-01', '01-02'), 'datetime'))
    assert.ok(extractMetadata(next).properties.when instanceof Date, literal)
  }
})

test('review round 12: quoted TOML dates, rounded numbers, TOML escapes', () => {
  const quoted = '---toml\nrelease = "2026-01-01"\n---\n'
  assert.equal(apply(quoted, setProperty(quoted, 'release', '2026-01-02', 'date')), quoted.replace('01"', '02"'))
  const bare = '---toml\nrelease = 2026-01-01\n---\n'
  assert.equal(apply(bare, setProperty(bare, 'release', '2026-01-02', 'date')), bare.replace('01-01', '01-02'))
  assert.deepEqual([...inexactProperties('---json\n{"nums": [1e-400, 0.123456789012345678, "x"], "ok": [1, 0.5], "n": 3}\n---\n')], ['nums'])
  const escaped = '---toml\ntags = ["\\U0000006Fld", "x"]\n---\n'
  assert.equal(applyAll(escaped, frontmatterTagEdits(escaped, 'old', 'new')), '---toml\ntags = ["new", "x"]\n---\n')
})

test('review round 13: per-token precision, mixed-list merges, JSON escapes, inherited names', () => {
  assert.deepEqual([...inexactProperties('---json\n{"a": [1e-400, "x"], "b": [0.10000000000000001], "c": [1e3, 1000, "10"], "d": -2.5e-3}\n---\n')], ['a', 'b'])
  assert.deepEqual([...inexactProperties('---toml\na = 1_000\nb = [ 0.5, "x1" ]\n---\n')], [])
  const mixed = '---\ntags: [old, new, 2026]\n---\n'
  assert.deepEqual(extractMetadata(applyAll(mixed, frontmatterTagEdits(mixed, 'old', 'new'))).properties.tags, ['new', 2026])
  const json = '---json\n{"tags": ["old\\/child"]}\n---\n'
  assert.deepEqual(extractMetadata(applyAll(json, frontmatterTagEdits(json, 'old', 'new'))).properties.tags, ['new/child'])
  assert.ok(!(setProperty('Body', 'constructor', 'x') instanceof Error))
  assert.ok(!(renameProperty('---\na: 1\n---\n', 'a', 'toString') instanceof Error))
})

test('review round 14: rounded numbers stay out of tag merges and number edits', () => {
  assert.deepEqual([...inexactProperties('---\nn: [0.1, 0.10000000000000001]\n---\n')], ['n'])
  const merge = '---\ntags: [old, new, 0.10000000000000001]\n---\n'
  assert.match(applyAll(merge, frontmatterTagEdits(merge, 'old', 'new')), /0\.10000000000000001/)
  assert.equal(exactDecimal('0.5'), true)
  assert.equal(exactDecimal('9007199254740993'), false)
  assert.equal(exactDecimal('0.10000000000000001'), false)
  assert.equal(exactDecimal('abc'), false)
})

test('review round 15: string digits, trailing comments, local times', () => {
  const merge = '---\ntags: [old, new, v0.1, 0.10000000000000001]\n---\n'
  assert.deepEqual([...inexactProperties(merge)], ['tags'])
  assert.match(applyAll(merge, frontmatterTagEdits(merge, 'old', 'new')), /0\.10000000000000001/)
  const once = applyAll('---\ntags: old # keep\n---\n', [setProperty('---\ntags: old # keep\n---\n', 'tags', ['old', 'b'], 'list')])
  assert.equal(once, '---\ntags: [old, b] # keep\n---\n')
  assert.ok(!(setProperty(once, 'tags', ['old', 'b', 'c'], 'list') instanceof Error))
  const time = propertyValues('---toml\nwhen = 04:32:00\n---\n').when
  assert.equal(propertyType(time, 'date'), null)
  assert.equal(propertyType(time, 'datetime'), null)
})

test('review round 16: YAML number tokens, multi-line tags', () => {
  assert.deepEqual([...inexactProperties('---\ntags: [old, new, phrase 1, 1.000000000000000001]\n---\n')], ['tags'])
  assert.deepEqual([...inexactProperties('---\nn: 0.10000000000000001\nm: 0.5\n---\n')], ['n'])
  const multi = '---\ntags:\n  - old\n  - new\n  - "a\\n\\n"\n---\n'
  assert.equal(propertyValues(applyAll(multi, frontmatterTagEdits(multi, 'old', 'new'))).tags[2], 'a\n\n')
})

test('review round 17: TOML refuses impossible calendar days', () => {
  assert.ok(setProperty('---toml\nwhen = 2026-01-01T10:00:00Z\n---\n', 'when', '2026-02-31T10:00:00Z', 'datetime') instanceof Error)
  assert.ok(setProperty('---toml\nday = 2026-01-01\n---\n', 'day', '2026-02-30', 'date') instanceof Error)
  assert.ok(!(setProperty('---toml\nday = 2026-01-01\n---\n', 'day', '2028-02-29', 'date') instanceof Error))
})

test('review round 18: TOML tag escapes, bare TOML dates stay dates', () => {
  const toml = '---toml\ntags = ["old/\\u007F"]\n---\n'
  assert.deepEqual(propertyValues(applyAll(toml, frontmatterTagEdits(toml, 'old', 'new'))).tags, ['new/\u007F'])
  assert.ok(setProperty('---toml\nwhen = 2026-01-01T10:00:00Z\n---\n', 'when', '2026-01-01T9:00:00Z', 'datetime') instanceof Error)
  assert.ok(!(setProperty('---toml\nwhen = "x"\n---\n', 'when', 'later', 'datetime') instanceof Error))
})

test('review round 19: TOML multi-line strings do not vouch for numbers', () => {
  assert.deepEqual([...inexactProperties('---toml\ntags = ["old", "new", 0.10000000000000001, """\n0.1"""]\n---\n')], ['tags'])
})

test('review round 20: a bare TOML date assigned text stays a date', () => {
  const source = '---toml\nrelease = 2026-02-02\n---\n'
  assert.equal(applyAll(source, [setProperty(source, 'release', '2026-02-03', 'text')]), '---toml\nrelease = 2026-02-03\n---\n')
  assert.ok(setProperty(source, 'release', 'soon', 'text') instanceof Error)
})

test('review round 21: a tag merge keeps numbers and YAML tags as written', () => {
  const toml = '---toml\ntags = ["old", "new", 1.0]\n---\n'
  assert.match(applyAll(toml, frontmatterTagEdits(toml, 'old', 'new')), /1\.0/)
  const yaml = '---\ntags: [old, new, !custom x]\n---\n'
  assert.match(applyAll(yaml, frontmatterTagEdits(yaml, 'old', 'new')), /!custom x/)
})

test('review round 22: respelled numbers and YAML tags are read-only', () => {
  assert.deepEqual([...inexactProperties('---toml\nvalues = [1.0, 2.0]\nn = 3\n---\n')], ['values'])
  assert.deepEqual([...inexactProperties('---\nitems: [!ref post, other]\nplain: [a]\n---\n')], ['items'])
})

test('review round 23: tagged collections and hex numbers keep their spelling in a merge', () => {
  const yaml = '---\ntags: !custom [old, new]\n---\n'
  assert.match(applyAll(yaml, frontmatterTagEdits(yaml, 'old', 'new')), /!custom/)
  const toml = '---toml\ntags = ["old", "new", 0x10]\n---\n'
  assert.match(applyAll(toml, frontmatterTagEdits(toml, 'old', 'new')), /0x10/)
})

test('review round 25: unsafe integers are refused', () => {
  assert.equal(exactDecimal('1000000000000000100'), false)
})
