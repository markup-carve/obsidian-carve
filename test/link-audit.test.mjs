import assert from 'node:assert/strict'
import test from 'node:test'
import { extractMetadata } from '../dist-test/metadata.js'
import { brokenLinks, orphanedNotes } from '../dist-test/link-audit.js'

const vault = (notes) => new Map(Object.entries(notes).map(([path, source]) => [path, extractMetadata(source)]))
const exact = (paths) => (target, source) => { const dir = source.includes('/') ? source.slice(0, source.lastIndexOf('/') + 1) : ''; return paths.includes(dir + target) ? dir + target : null }
const resolver = (paths) => (target) => {
  const name = target.split('#')[0]
  const path = name.endsWith('.crv') ? name : `${name}.crv`
  return paths.includes(path) ? path : null
}

test('links carry their line and source offset', () => {
  const source = '= Ünïcode\n\nSee :wiki[b] and\n:wiki[c]\n'
  const [first, second] = extractMetadata(source).links
  assert.deepEqual([first.line, source.slice(first.offset, first.offset + 6)], [3, ':wiki['])
  assert.deepEqual([second.line, second.offset], [4, source.indexOf(':wiki[c]')])
})

test('broken links are listed by note and line', () => {
  const entries = vault({ 'b.crv': 'x :wiki[gone]\n', 'a.crv': ':wiki[b]\n\n:wiki[missing]\n\n:wiki[b#Heading]\n' })
  const broken = brokenLinks(entries, resolver(['a.crv', 'b.crv']))
  assert.deepEqual(broken.map(({ path, line, target }) => [path, line, target]), [['a.crv', 3, 'missing'], ['b.crv', 1, 'gone']])
})

test('an embed that does not resolve is broken too', () => {
  const broken = brokenLinks(vault({ 'a.crv': ':wiki[nope]{embed}\n' }), resolver(['a.crv']))
  assert.deepEqual(broken.map((link) => [link.target, link.embed]), [['nope', true]])
})

test('orphans: no incoming link, self links do not count, outside links do', () => {
  const entries = vault({ 'a.crv': ':wiki[b]\n', 'b.crv': ':wiki[b]\n', 'c.crv': ':wiki[c]\n', 'd.crv': 'text\n', 'e.crv': 'text\n' })
  const orphans = orphanedNotes(entries, resolver(['a.crv', 'b.crv', 'c.crv', 'd.crv', 'e.crv']), () => null, (path) => path === 'e.crv')
  assert.deepEqual(orphans, ['a.crv', 'c.crv', 'd.crv'])
})

test('an embed counts as an incoming link', () => {
  assert.deepEqual(orphanedNotes(vault({ 'a.crv': ':wiki[b]{embed}\n', 'b.crv': 'x\n' }), resolver(['a.crv', 'b.crv']), () => null, () => false), ['a.crv'])
})

test('links and reference links are references; unused definitions, URLs and fragments are not', () => {
  const { references, includes } = extractMetadata('See [B](b.crv) and [D][d] and [web](https://example.com) and [top](#top).\n\n[d]: <d%20e.crv#part>\n\n[unused]: u.crv\n\n{{ c.crv }}\n')
  assert.deepEqual([references.sort(), includes], [['b.crv', 'd%20e.crv'], ['c.crv']])
})

test('a note reached by an ordinary link or an include is not an orphan', () => {
  const entries = vault({ 'a.crv': '[B](b.crv)\n\n{{ c.crv }}\n', 'b.crv': 'x\n', 'c.crv': 'y\n' })
  assert.deepEqual(orphanedNotes(entries, resolver(['a.crv', 'b.crv', 'c.crv']), exact(['a.crv', 'b.crv', 'c.crv']), () => false), ['a.crv'])
})

test('an include resolves exactly, without an added extension', () => {
  const entries = vault({ 'f/source.crv': '{{ child }}\n', 'f/child.crv': 'x\n' })
  const paths = ['f/source.crv', 'f/child.crv']
  assert.deepEqual(orphanedNotes(entries, resolver(paths), exact(paths), () => false), ['f/child.crv', 'f/source.crv'])
})
