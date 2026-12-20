import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
import { evaluateQuery, parseQuery, renderQueries } from '../dist-test/query.js'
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
