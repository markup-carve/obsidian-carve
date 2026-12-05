import test from 'node:test'
import assert from 'node:assert/strict'
import { wikilinkMatches } from '../dist-test/render.js'
import { rewriteRenamedLinks } from '../dist-test/rename-links.js'
import { resolveVaultPath } from '../dist-test/includes.js'

// A resolver over a fixed path list: the source-relative path first, then the vault root, then a unique basename.
function resolverOver(paths) {
  return (target, sourcePath) => {
    const wanted = /\.[a-z0-9]+$/i.test(target) ? target : `${target}.crv`
    const parent = sourcePath.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/')) : ''
    const candidates = wanted.startsWith('/') ? [wanted.slice(1)] : [parent ? `${parent}/${wanted}` : wanted, wanted]
    for (const candidate of candidates) if (paths.includes(candidate)) return candidate
    if (wanted.startsWith('/')) return null
    const found = paths.filter((path) => path.endsWith('.crv') && path.split('/').at(-1) === wanted.split('/').at(-1))
    return found.length === 1 ? found[0] : null
  }
}

function rename(source, oldPath, newPath, others = []) {
  const before = resolverOver([oldPath, ...others])
  const after = resolverOver([newPath, ...others])
  return rewriteRenamedLinks(source, wikilinkMatches(source), 'notes/note.crv', oldPath, newPath, before, after)
}

test('rename preserves path form, extension, heading, alias, and embeds', () => {
  const source = '[[docs/old#Heading|Alias]] ![[docs/old.crv]] `[[docs/old]]`'
  assert.equal(rename(source, 'docs/old.crv', 'archive/new.crv'), ':wiki[archive/new#Heading|Alias] :wiki[archive/new.crv]{embed} `[[docs/old]]`')
})

test('renaming a legacy link escapes brackets in its retained label', () => {
  assert.equal(rename('[[old|a[b]]', 'notes/old.crv', 'notes/new.crv'), ':wiki[new|a\\[b]')
})

test('rename leaves an ambiguous basename alone', () => {
  assert.equal(rename('[[old]]', 'docs/old.crv', 'docs/new.crv', ['other/old.crv']), '[[old]]')
})

test('rename keeps a bare name bare, and the extension when the link wrote it', () => {
  assert.equal(rename('[[old]] [[old.crv#Top]] [[elsewhere]]', 'notes/old.crv', 'notes/new.crv', ['notes/elsewhere.crv']), ':wiki[new] :wiki[new.crv#Top] [[elsewhere]]')
})

test('rename to another file type spells out the new extension', () => {
  assert.equal(rename('[[old]]', 'notes/old.crv', 'notes/new.md'), ':wiki[new.md]')
})

test('rename falls back to the full path when the short name is taken', () => {
  assert.equal(rename('[[old]]', 'docs/old.crv', 'docs/new.crv', ['other/new.crv']), ':wiki[docs/new]')
})

test('rename writes a vault-root path when a relative one would open a different file', () => {
  // `notes/archive/new.crv` shadows `archive/new` from `notes/note.crv`.
  assert.equal(rename('[[docs/old]]', 'docs/old.crv', 'archive/new.crv', ['notes/archive/new.crv']), ':wiki[/archive/new]')
})

test('rename keeps .crv when the new name has a dot of its own', () => {
  assert.equal(rename('[[old]]', 'notes/old.crv', 'notes/new.v1.crv'), ':wiki[new.v1.crv]')
})

test('rename leaves a link alone when no form reaches the renamed file', () => {
  const source = '[[old]]'
  const before = resolverOver(['notes/old.crv'])
  assert.equal(rewriteRenamedLinks(source, wikilinkMatches(source), 'notes/note.crv', 'notes/old.crv', 'notes/new.crv', before, () => 'other.crv'), '[[old]]')
})

test('rename replaces the target, not an earlier character that looks like it', () => {
  assert.equal(rename('![[!]] [[!|!]]', 'notes/!.crv', 'notes/new.crv'), ':wiki[new]{embed} :wiki[new|!]')
})

test('rename reports one edit per link target', async () => {
  const { renamedLinkEdits } = await import('../dist-test/rename-links.js')
  const source = '[[old]] keep [[old#H|x]]'
  const before = resolverOver(['notes/old.crv']); const after = resolverOver(['notes/new.crv'])
  assert.deepEqual(renamedLinkEdits(source, wikilinkMatches(source), 'notes/note.crv', 'notes/old.crv', 'notes/new.crv', before, after), [{ from: 0, to: 7, insert: ':wiki[new]' }, { from: 13, to: 24, insert: ':wiki[new#H|x]' }])
})

test('rename updates parsed include paths and keeps selectors, spacing, and path style', () => {
  const rewrite = (source, sourcePath, oldPath, newPath) => rewriteRenamedLinks(source, wikilinkMatches(source), sourcePath, oldPath, newPath, () => null, () => null, (target) => resolveVaultPath(target, sourcePath))
  assert.equal(rewrite('{{ old.crv }}\n', 'notes/note.crv', 'notes/old.crv', 'notes/new.crv'), '{{ new.crv }}\n')
  assert.equal(rewrite('  {{  ../old.crv#id  }}  \n', 'notes/note.crv', 'old.crv', 'new.crv'), '  {{  ../new.crv#id  }}  \n')
  assert.equal(rewrite('{{ /dir/old.crv }}\n', 'notes/note.crv', 'dir/old.crv', 'other/new.crv'), '{{ /other/new.crv }}\n')
  assert.equal(rewrite('{{ "Old Note.crv"#id }}\n', 'notes/note.crv', 'notes/Old Note.crv', 'notes/New Note.crv'), '{{ "New Note.crv"#id }}\n')
  const literal = '`{{ old.crv }}`\n\n```\n{{ old.crv }}\n```\n'
  assert.equal(rewrite(literal, 'notes/note.crv', 'notes/old.crv', 'notes/new.crv'), literal)
})

test('rename writes a standalone legacy embed as an include', () => {
  const source = '![[old]]\n![[old#Heading]]\n'
  const before = resolverOver(['notes/old.crv'])
  const after = resolverOver(['notes/new.crv'])
  assert.equal(rewriteRenamedLinks(source, wikilinkMatches(source), 'notes/note.crv', 'notes/old.crv', 'notes/new.crv', before, after, () => null, (heading) => heading === 'Heading' ? 'heading-id' : null), '{{ new.crv }}\n{{ new.crv#heading-id }}\n')
})
