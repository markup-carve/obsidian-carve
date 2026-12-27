import assert from 'node:assert/strict'
import test from 'node:test'
import { extractMetadata, extractVaultMetadata } from '../dist-test/metadata.js'
import { brokenLinks, orphanedNotes, outgoingLinks } from '../dist-test/link-audit.js'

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

test('outgoing links cover wiki links, embeds, local links and includes', () => {
  const metadata = extractMetadata(':wiki[child] :wiki[child]{embed} :wiki[missing]\n\n[local](file%20name.crv)\n\n{{ nested.crv }}\n')
  const wiki = (target) => target === 'missing' ? null : 'folder/child.crv'
  const file = (target, source) => target === 'file%20name.crv' ? `${source.slice(0, source.lastIndexOf('/') + 1)}file name.crv` : 'folder/nested.crv'
  assert.deepEqual(outgoingLinks(metadata, 'folder/source.crv', wiki, file, file), [
    { kind: 'Wiki link', target: 'child', path: 'folder/child.crv' },
    { kind: 'Embed', target: 'child', path: 'folder/child.crv' },
    { kind: 'Wiki link', target: 'missing', path: null },
    { kind: 'Local link', target: 'file%20name.crv', path: 'folder/file name.crv' },
    { kind: 'Include', target: 'nested.crv', path: 'folder/nested.crv' },
  ])
})

test('outgoing links collapse repeated destinations of the same kind', () => {
  const metadata = extractMetadata(':wiki[child] and :wiki[child#heading] and :wiki[child]\n\n[one](asset.png) [two](asset.png)\n')
  assert.deepEqual(outgoingLinks(metadata, 'source.crv', (target) => target.startsWith('child') ? 'child.crv' : null, (target) => target, () => null), [
    { kind: 'Wiki link', target: 'child', path: 'child.crv' },
    { kind: 'Local link', target: 'asset.png', path: 'asset.png' },
  ])
})

test('local links and includes can resolve the same spelling differently', () => {
  const metadata = extractMetadata('[child](child)\n\n{{ file%20name.crv }}\n')
  const outgoing = outgoingLinks(metadata, 'folder/source.crv', () => null,
    (target) => target === 'child' ? 'folder/child.crv' : null,
    (target) => target === 'file%20name.crv' ? 'folder/file%20name.crv' : null)
  assert.deepEqual(outgoing, [
    { kind: 'Local link', target: 'child', path: 'folder/child.crv' },
    { kind: 'Include', target: 'file%20name.crv', path: 'folder/file%20name.crv' },
  ])
})

test('link offsets count a CRLF as one character and lines are found in one forward scan', () => {
  assert.deepEqual(extractVaultMetadata(`${'a\r\n'.repeat(12)}[[X]] [[Y]]`).links.map(({ line, offset }) => [line, offset]), [[13, 24], [13, 30]])
  const scans = (links) => {
    const source = '[[A]]\n\n'.repeat(links), original = String.prototype.indexOf
    let count = 0
    String.prototype.indexOf = function (search, ...rest) { if (search === '\n') count++; return original.call(this, search, ...rest) }
    try { extractVaultMetadata(source) } finally { String.prototype.indexOf = original }
    return count
  }
  assert.ok(scans(1000) < scans(500) * 3)
})
