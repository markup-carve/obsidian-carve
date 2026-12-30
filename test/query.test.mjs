import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
import { evaluateQuery, parseQuery, refreshQueries, renderQueries } from '../dist-test/query.js'
import { extractMetadata } from '../dist-test/metadata.js'
import { renderCarve } from '../dist-test/render.js'

installObsidianDom(new Window())

const vault = new Map([
  ['Projects/Alpha.crv', '---\nstatus: active\ndue: 2026-12-01\ntags: [work]\n---\n= Alpha\n\nStarted.\n'],
  ['Projects/Beta.crv', '---\nstatus: done\ndue: 2026-11-01\ntags: work/client\n---\n= Beta\n\nShipped #release.\n'],
  ['Projects/Old/Gamma.crv', '---\nstatus: active\n---\n= Gamma\n\nNo tag.\n'],
  ['Notes/Delta.crv', '= Delta\n\nPersonal #home.\n'],
])
const notes = [...vault].map(([path, source]) => [path, extractMetadata(source)])
const names = (text) => evaluateQuery(text, notes).rows.map((row) => row.name)

test('tag, folder and frontmatter filters combine with AND', () => {
  assert.deepEqual(names('tag: work'), ['Alpha', 'Beta'])
  assert.deepEqual(names('tag: #work/client'), ['Beta'])
  assert.deepEqual(names('folder: Projects'), ['Alpha', 'Beta', 'Gamma'])
  assert.deepEqual(names('folder: Projects/Old/'), ['Gamma'])
  assert.deepEqual(names('folder: Projects\nwhere: status = active'), ['Alpha', 'Gamma'])
  assert.deepEqual(names('where: status != active'), ['Delta', 'Beta'])
  assert.deepEqual(names('where: due'), ['Alpha', 'Beta'])
  assert.deepEqual(names('tag: work\nwhere: status = active'), ['Alpha'])
  assert.deepEqual(names('tag: nothing'), [])
})

test('sort and limit order the result', () => {
  assert.deepEqual(names('sort: name desc'), ['Gamma', 'Delta', 'Beta', 'Alpha'])
  assert.deepEqual(names('sort: due'), ['Beta', 'Alpha', 'Delta', 'Gamma'])
  assert.deepEqual(names('sort: due desc\nlimit: 1'), ['Alpha'])
  assert.deepEqual(names('limit: 0'), [])
})

test('fields make a table with one column per field', () => {
  const result = evaluateQuery('folder: Projects\nfields: status, tags, folder\nsort: name', notes)
  assert.equal(result.format, 'table')
  assert.deepEqual(result.columns, ['status', 'tags', 'folder'])
  assert.deepEqual(result.rows.map((row) => row.values), [['active', 'work', 'Projects'], ['done', 'release, work/client', 'Projects'], ['active', '', 'Projects/Old']])
})

test('a malformed query reports every bad line and lists nothing', () => {
  const { errors } = parseQuery('tag: a\nlimit: many\nsort: name sideways\ncolour: red\nwhere: = x\nformat: grid\njust text')
  assert.deepEqual(errors, [
    'Line 2: limit: expected a whole number, got "many"',
    'Line 3: sort: expected "field" or "field asc|desc", got "name sideways"',
    'Line 4: Unknown query key "colour"',
    'Line 5: where: expected "key", "key = value" or "key != value", got "= x"',
    'Line 6: format: expected "list" or "table", got "grid"',
    'Line 7: expected "key: value"',
  ])
  assert.deepEqual(evaluateQuery('limit: many', notes).rows, [])
})

test('the Reading view replaces a carve-query fence with linked results', () => {
  const root = document.createElement('div')
  root.innerHTML = renderCarve('= Index\n\n```carve-query\ntag: work\n```\n\n```carve-query\nfields: status\nfolder: Projects/Old\n```\n\n```js\nkept()\n```\n', {})
  renderQueries(root, () => notes)
  const [list, table] = root.querySelectorAll('.carve-query')
  assert.deepEqual([...list.querySelectorAll('li > a.carve-wikilink')].map((link) => [link.textContent, link.getAttribute('href')]), [['Alpha', '/Projects/Alpha.crv'], ['Beta', '/Projects/Beta.crv']])
  assert.equal(table.querySelector('thead').textContent, 'Notestatus')
  assert.equal(table.querySelector('tbody td:last-child').textContent, 'active')
  assert.ok(root.querySelector('code.language-js'))
  assert.equal(root.querySelectorAll('code.language-carve-query').length, 0)
})

test('an empty result and an error say so', () => {
  const root = document.createElement('div')
  root.innerHTML = '<pre><code class="language-carve-query">tag: none</code></pre><pre><code class="language-carve-query">bad</code></pre>'
  renderQueries(root, () => notes)
  assert.equal(root.querySelector('.carve-query-empty').textContent, 'No notes match this query.')
  assert.equal(root.querySelector('.carve-query-error').textContent, 'Line 1: expected "key: value"')
})

test('where reads frontmatter only, not the built-in fields', () => {
  const own = [['A.crv', extractMetadata('---\nname: Alice\n---\n= A\n')], ['B.crv', extractMetadata('= B\n\n#inline\n')]]
  assert.deepEqual(evaluateQuery('where: name', own).rows.map((row) => row.path), ['A.crv'])
  assert.deepEqual(evaluateQuery('where: name = Alice', own).rows.map((row) => row.path), ['A.crv'])
  assert.deepEqual(evaluateQuery('where: name = A', own).rows, [])
  assert.deepEqual(evaluateQuery('where: tags', own).rows, [])
})

test('a self-referencing YAML list does not stop other queries', () => {
  const own = [['Loop.crv', extractMetadata('---\ntags: &t [a, *t]\nx: &o {self: *o}\n---\n= L\n')], ['Ok.crv', extractMetadata('---\ntags: [a]\n---\n= O\n')]]
  assert.deepEqual(evaluateQuery('tag: a\nfields: x', own).rows.map((row) => row.path), ['Loop.crv', 'Ok.crv'])
})

test('the result keeps the fence id, source line and origin', () => {
  const root = document.createElement('div')
  root.innerHTML = '<pre id="q" data-source-line="3" data-carve-origin="Sub/Inc.crv"><code class="language-carve-query">tag: work</code></pre>'
  renderQueries(root, () => notes)
  const box = root.querySelector('.carve-query')
  assert.deepEqual(['id', 'data-source-line', 'data-carve-origin'].map((name) => box.getAttribute(name)), ['q', '3', 'Sub/Inc.crv'])
})

test('a list an alias repeats is listed each time', () => {
  const own = [['P.crv', extractMetadata('---\nparts: [&p [red, blue], end, *p]\n---\n= P\n')]]
  assert.deepEqual(evaluateQuery('fields: parts', own).rows[0].values, ['red, blue, end, red, blue'])
})

test('a refresh re-evaluates results in place and keeps the box', () => {
  const root = document.createElement('div')
  root.innerHTML = '<pre id="q"><code class="language-carve-query">tag: work</code></pre><p>after</p>'
  renderQueries(root, () => notes)
  const box = root.querySelector('.carve-query')
  refreshQueries(root, () => notes.slice(0, 1))
  assert.equal(root.querySelector('.carve-query'), box)
  assert.deepEqual([...box.querySelectorAll('a')].map((link) => link.textContent), ['Alpha'])
  assert.equal(box.id, 'q')
})

test('an authored element that looks like a result is never refreshed', () => {
  const root = document.createElement('div')
  root.innerHTML = '<p class="carve-query" data-carve-query="tag: work">Authored text</p>'
  refreshQueries(root, () => notes)
  assert.equal(root.textContent, 'Authored text')
})

test('format counts wherever it stands, and fields alone mean a table', () => {
  assert.equal(evaluateQuery('format: list\nfields: status', notes).format, 'list')
  assert.equal(evaluateQuery('fields: status\nformat: list', notes).format, 'list')
  assert.equal(evaluateQuery('fields: status', notes).format, 'table')
  assert.equal(evaluateQuery('tag: work', notes).format, 'list')
})

test('a plain string of frontmatter tags is split, in tags and in tag', () => {
  const tagged = Object.entries({ 'a.crv': 'tags: work, home', 'b.crv': 'tag: "#work/client"', 'c.crv': 'tags: [work, home]', 'd.crv': 'tags: homework' })
    .map(([path, line]) => [path, extractMetadata(`---\n${line}\n---\n\nText.\n`)])
  assert.deepEqual(evaluateQuery('tag: work', tagged).rows.map((row) => row.path), ['a.crv', 'b.crv', 'c.crv'])
})
