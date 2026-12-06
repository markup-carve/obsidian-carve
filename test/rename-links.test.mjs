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

test('rename updates ordinary links, definitions, and images without changing surrounding syntax', () => {
  const rewrite = (source, sourcePath, oldPath, newPath) => rewriteRenamedLinks(source, wikilinkMatches(source), sourcePath, oldPath, newPath, () => null, () => null, (target) => resolveVaultPath(target, sourcePath))
  assert.equal(rewrite('[Text](old.crv#S "Title"){.class}', 'notes/note.crv', 'notes/old.crv', 'notes/new.crv'), '[Text](new.crv#S "Title"){.class}')
  assert.equal(rewrite('[Text](old)', 'notes/note.crv', 'notes/old.crv', 'notes/new.crv'), '[Text](new)')
  assert.equal(rewrite('[x](/docs/old.crv)', 'notes/note.crv', 'docs/old.crv', 'archive/new.crv'), '[x](/archive/new.crv)')
  assert.equal(rewrite('[x](../old.crv)', 'notes/sub/note.crv', 'notes/old.crv', 'notes/new.crv'), '[x](../new.crv)')
  assert.equal(rewrite('[x][id]\n\n[id]: old.crv "Title"', 'notes/note.crv', 'notes/old.crv', 'notes/new.crv'), '[x][id]\n\n[id]: new.crv "Title"')
  assert.equal(rewrite('[id]: <old.crv> "Title"', 'notes/note.crv', 'notes/old.crv', 'notes/new.crv'), '[id]: <new.crv> "Title"')
  assert.equal(rewrite('![img](old.png)', 'notes/note.crv', 'notes/old.png', 'notes/img/new.png'), '![img](img/new.png)')
  assert.equal(rewrite('[x](old%20file.crv)', 'notes/note.crv', 'notes/old file.crv', 'notes/new file.crv'), '[x](new%20file.crv)')
  assert.equal(rewrite('[![x](old.crv)](old.crv)', 'notes/note.crv', 'notes/old.crv', 'notes/new.crv'), '[![x](new.crv)](new.crv)')
  assert.equal(rewrite('[x](old.crv)', 'notes/note.crv', 'notes/old.crv', 'notes/new#part.crv'), '[x](new%23part.crv)')
  assert.equal(rewrite('[x](old.crv)', 'notes/note.crv', 'notes/old.crv', 'notes/new).crv'), '[x](new%29.crv)')
  assert.equal(rewrite('[x](old)', 'notes/note.crv', 'notes/old.crv', 'notes/new.v1.crv'), '[x](new.v1.crv)')
})

test('rename leaves URLs and links in code untouched', () => {
  const source = '[url](https://site.test/old.crv) [mail](mailto:old.crv) [fragment](#old.crv) `[x](old.crv)`\n\n```\n[x](old.crv)\n```'
  assert.equal(rewriteRenamedLinks(source, [], 'notes/note.crv', 'notes/old.crv', 'notes/new.crv', () => null, () => null, (target) => resolveVaultPath(target, 'notes/note.crv')), source)
})

test('links in the renamed note resolve from its old folder and rebase from its new folder', () => {
  const source = '[x](old.crv) [y](./old.crv)'
  assert.equal(rewriteRenamedLinks(source, [], 'archive/new.crv', 'notes/old.crv', 'archive/new.crv', () => null, () => null, (target) => resolveVaultPath(target, 'notes/old.crv')), '[x](new.crv) [y](./new.crv)')
})

test('rename follows ordinary links that resolve by vault path or basename', () => {
  const vault = (source, oldPath, newPath) => rewriteRenamedLinks(source, [], 'notes/note.crv', oldPath, newPath, resolverOver([oldPath]), resolverOver([newPath]), (target) => resolveVaultPath(target, 'notes/note.crv'))
  assert.equal(vault('[x](docs/old.crv)', 'docs/old.crv', 'docs/new.crv'), '[x](docs/new.crv)')
  assert.equal(vault('[x](old)', 'docs/old.crv', 'archive/new.crv'), '[x](new)')
})

test('rename edits the destination, not a title or an escaped label', () => {
  const rewrite = (source) => rewriteRenamedLinks(source, [], 'notes/note.crv', 'notes/old.crv', 'notes/new.crv', () => null, () => null, (target) => resolveVaultPath(target, 'notes/note.crv'))
  assert.equal(rewrite('[x](old.crv "see ](old.crv) here")'), '[x](new.crv "see ](old.crv) here")')
  assert.equal(rewrite('[a\\]b]: old.crv'), '[a\\]b]: new.crv')
})

test('rename handles image basenames, alt text with brackets, and escaped destinations', () => {
  const basename = rewriteRenamedLinks('![logo](old.png)', [], 'notes/note.crv', 'assets/old.png', 'assets/new.png', (target) => target === 'old.png' ? 'assets/old.png' : null, (target) => target === 'new.png' ? 'assets/new.png' : null, (target) => resolveVaultPath(target, 'notes/note.crv'))
  assert.equal(basename, '![logo](new.png)')
  const rewrite = (source) => rewriteRenamedLinks(source, [], 'notes/note.crv', 'notes/old.crv', 'notes/new.crv', () => null, () => null, (target) => resolveVaultPath(target, 'notes/note.crv'))
  assert.equal(rewrite('![a \\](old.crv) b](old.crv)'), '![a \\](old.crv) b](new.crv)')
  assert.equal(rewriteRenamedLinks('[x](old\\(name\\).crv)', [], 'notes/note.crv', 'notes/old(name).crv', 'notes/new.crv', () => null, () => null, (target) => resolveVaultPath(target, 'notes/note.crv')), '[x](new.crv)')
})

test('an extensionless link names a .crv note, not an extensionless file', () => {
  assert.equal(rewriteRenamedLinks('[x](old)', [], 'notes/note.crv', 'notes/old', 'notes/new', () => null, () => null, (target) => resolveVaultPath(target, 'notes/note.crv')), '[x](old)')
})
