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
