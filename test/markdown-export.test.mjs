import assert from 'node:assert/strict'
import test from 'node:test'
import { spoiler, wikilinks } from '@markup-carve/carve/extensions'
import { flattenDocument } from '../dist-test/flatten.js'
import { exportMarkdown } from '../dist-test/markdown-export.js'

const extensions = wikilinks().extensions

test('wiki links keep targets, labels, headings, extensions, and embeds', () => {
  const result = exportMarkdown(':wiki[Note] :wiki[Note|Label] :wiki[Note#Heading] :wiki[Note.crv] :wiki[Note]{embed}\n', extensions)
  assert.equal(result.markdown, '[[Note.crv]] [[Note.crv|Label]] [[Note.crv#Heading]] [[Note.crv]] ![[Note.crv]]\n')
  assert.deepEqual(result.losses, [])
})

test('callouts keep kind, optional title, and quoted body', () => {
  const result = exportMarkdown('::: note "Title"\nBody\n:::\n\n::: warning\nSecond body\n:::\n', extensions)
  assert.match(result.markdown, /^> \[!note\] Title\n>\n> Body/m)
  assert.match(result.markdown, /^> \[!warning\]\n>\n> Second body/m)
  assert.deepEqual(result.losses, [])
})

test('includes are expanded before Markdown conversion', async () => {
  const gateway = { mtime: (path) => path === 'part.crv' ? 1 : null, read: async () => '= Included\n\nChild body.\n' }
  const flattened = await flattenDocument('Start.\n\n{{ part.crv }}\n', { sourcePath: 'note.crv', gateway })
  const result = exportMarkdown(flattened.text, extensions)
  assert.match(result.markdown, /# Included/)
  assert.match(result.markdown, /Child body\./)
  assert.doesNotMatch(result.markdown, /\{\{/)
  assert.deepEqual(result.losses, [])
})

test('included links, images, and reference definitions keep their file targets', async () => {
  const child = '[Link](page.crv) ![Diagram](figure.png) [Reference][asset]\n\n[asset]: ../shared/chart.png\n'
  const gateway = { mtime: (path) => path === 'book/sub/child.crv' ? 1 : null, read: async () => child }
  const flattened = await flattenDocument('{{ sub/child.crv }}\n', { sourcePath: 'book/main.crv', gateway })
  const result = exportMarkdown(flattened.text, extensions, flattened.destinationLosses)
  assert.match(result.markdown, /\[Link\]\(sub\/page\.crv\)/)
  assert.match(result.markdown, /!\[Diagram\]\(sub\/figure\.png\)/)
  assert.match(result.markdown, /\[Reference\]\(shared\/chart\.png\)/)
  assert.deepEqual(result.losses, [])
})

test('included absolute destinations stay put and unresolvable paths are losses', async () => {
  const child = '[Web](https://example.com/a) [Anchor](#part) ![Root](/img.png) [Bad](../../../outside.png)\n'
  const gateway = { mtime: (path) => path === 'book/sub/child.crv' ? 1 : null, read: async () => child }
  const flattened = await flattenDocument('{{ sub/child.crv }}\n', { sourcePath: 'book/main.crv', gateway })
  const result = exportMarkdown(flattened.text, extensions, flattened.destinationLosses)
  assert.match(result.markdown, /\[Web\]\(https:\/\/example\.com\/a\)/)
  assert.match(result.markdown, /\[Anchor\]\(#part\)/)
  assert.match(result.markdown, /!\[Root\]\(\/img\.png\)/)
  assert.ok(result.losses.some((loss) => loss.includes('destination could not be rebased: ../../../outside.png')))
})

test('YAML frontmatter stays YAML and TOML is converted', () => {
  assert.match(exportMarkdown('---\ntitle: Note\n---\n\nText.\n', extensions).markdown, /^---\ntitle: Note\n---/)
  const toml = exportMarkdown('---toml\ntitle = "Note"\n---\n\nText.\n', extensions)
  assert.match(toml.markdown, /^---\ntitle: Note\n---/)
  assert.deepEqual(toml.losses, [])
  const json = exportMarkdown('---json\n{"title":"Note"}\n---\n\nText.\n', extensions)
  assert.match(json.markdown, /^---\ntitle: Note\n---/)
  assert.deepEqual(json.losses, [])
  const invalid = exportMarkdown('---toml\ntitle = [\n---\n\nText.\n', extensions)
  assert.match(invalid.markdown, /^---toml/)
  assert.ok(invalid.losses.some((loss) => loss.includes('could not be converted')))
})

test('an extension without a Markdown form is named as a loss', () => {
  const result = exportMarkdown(':spoiler[secret]\n', [...extensions, ...spoiler().extensions])
  assert.ok(result.losses.some((loss) => loss.includes('extension semantics')))
})

test('plain Markdown-compatible text has no losses', () => {
  const result = exportMarkdown('= Heading\n\nPlain *strong* text.\n', extensions)
  assert.match(result.markdown, /^# Heading/)
  assert.deepEqual(result.losses, [])
})

test('block attributes and review markup are reported', () => {
  const result = exportMarkdown('{#custom}\n= Heading\n\n{+added+}\n', extensions)
  assert.ok(result.losses.some((loss) => loss.includes('block attributes')))
  assert.ok(result.losses.some((loss) => loss.includes('review markup')))
})

test('inline attributes are losses except the handled wiki embed attribute', () => {
  const result = exportMarkdown('[foo]{#anchor .tag k=v} :wiki[Note]{embed}\n', extensions)
  assert.ok(result.losses.some((loss) => loss.includes('span at line 1: Dropped inline attributes in Markdown')))
  assert.ok(result.markdown.includes('![[Note.crv]]'))
  assert.equal(result.losses.length, 1)
})

test('inline and block Carve comments survive as hidden Obsidian comments', () => {
  const result = exportMarkdown('Before {% private %} after.\n\n%%%\nfirst\nsecond\n%%%\n', extensions)
  assert.match(result.markdown, /Before %%private%% after\./)
  assert.match(result.markdown, /%%\nfirst\nsecond\n%%/)
  assert.deepEqual(result.losses, [])
})

test('comments that cannot be placed are reported', () => {
  const result = exportMarkdown('[label {% private %}](note.crv)\n', extensions)
  assert.ok(result.losses.some((loss) => loss.includes('comment could not be placed')))
})

test('all supported constructs together report zero losses', async () => {
  const gateway = { mtime: (path) => path === 'book/sub/child.crv' ? 1 : null, read: async () => '[Link](page.crv) ![Diagram](figure.png) [Reference][asset]\n\n[asset]: ../shared/chart.png\n' }
  const source = '---toml\ntitle = "Note"\n---\n\n= Heading\n\nPlain *strong* text. :wiki[Note] :wiki[Note|Label] :wiki[Note#Heading] :wiki[Note.crv] :wiki[Note]{embed} {% private %}\n\n::: note "Title"\nBody\n:::\n\n::: warning\nSecond body\n:::\n\n%%%\nhidden block\n%%%\n\n{{ sub/child.crv }}\n'
  const flattened = await flattenDocument(source, { sourcePath: 'book/main.crv', gateway, renderOptions: { extensions } })
  const result = exportMarkdown(flattened.text, extensions, flattened.destinationLosses)
  assert.match(result.markdown, /sub\/figure\.png/)
  assert.match(result.markdown, /shared\/chart\.png/)
  assert.match(result.markdown, /%%\nhidden block\n%%/)
  assert.deepEqual(result.losses, [])
})

test('a heading link within the note stays fragment-only and TOML comments are reported', () => {
  assert.equal(exportMarkdown('See :wiki[#Intro].\n', extensions).markdown, 'See [[#Intro]].\n')
  const toml = exportMarkdown('---toml\n# Keep this note\ntitle = "T"\n---\nBody\n', extensions)
  assert.ok(toml.losses.some((loss) => loss.includes('TOML comments')), JSON.stringify(toml.losses))
  assert.match(toml.markdown, /^---\ntitle: T\n---/)
})
