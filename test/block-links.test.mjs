import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from '@markup-carve/carve'
import { blockLink, blockLinkEdit } from '../dist-test/block-links.js'
import { extractMetadata, headingIdFromSource } from '../dist-test/metadata.js'
import { linkFragmentContext } from '../dist-test/wiki-completion.js'

function edited(source, at) {
  const target = blockLinkEdit(source, at)
  assert.ok(target)
  const result = target.change ? source.slice(0, target.change.from) + target.change.insert + source.slice(target.change.from) : source
  return { target, result }
}

test('authored block ids are indexed inside containers and headings take lookup priority', () => {
  const source = '{#intro}\n= Heading\n\n{#para}\nText.\n\n> {#quoted}\n> Quote.\n'
  const data = extractMetadata(source)
  assert.deepEqual(data.blocks.map(({ id }) => id), ['intro', 'para', 'quoted'])
  assert.equal(headingIdFromSource(source, 'para'), 'para')
  assert.equal(data.blocks.find(({ id }) => id === 'quoted').line, 7)
  assert.equal(headingIdFromSource('{#custom}\n= foo\n\n{#foo}\nBar.\n', 'foo'), 'foo')
})

test('copy link adds a parsed block id at the caret for paragraphs, lists, and quotes', () => {
  for (const [source, word] of [['Text.\n', 'Text'], ['- item\n', 'item'], ['> quote\n', 'quote']]) {
    const { target, result } = edited(source, source.indexOf(word) + 1)
    assert.equal(extractMetadata(result).blocks[0].id, target.id)
    assert.ok(parse(result).children.length)
  }
})

test('copy link reuses an authored id and avoids generated heading ids', () => {
  const existing = edited('{#stable}\nText.\n', 11)
  assert.equal(existing.target.id, 'stable')
  assert.equal(existing.target.change, undefined)
  const source = '= repeat\n\nRepeat\n'
  const added = edited(source, source.lastIndexOf('Repeat') + 1)
  assert.equal(added.target.id, 'repeat-2')
  assert.equal(blockLink('folder/My Note.crv', added.target), '[Repeat](/folder/My%20Note.crv#repeat-2)')
  assert.equal(blockLink('Note.crv', added.target), '[Repeat](/Note.crv#repeat-2)')
})

test('standard link fragment completion recognizes Carve destinations only', () => {
  const source = 'See [text](folder/Note.crv#qu'
  assert.deepEqual(linkFragmentContext(source, source.length), { from: source.length - 2, query: 'qu', target: 'folder/Note.crv' })
  assert.equal(linkFragmentContext('[text](Note.md#qu', 17), null)
  assert.equal(linkFragmentContext('`[text](Note.crv#qu`', 19), null)
  const encoded = '[x](50%2520off.crv#'
  assert.equal(linkFragmentContext(encoded, encoded.length).target, '50%2520off.crv')
})

test('frontmatter is never edited and task markers stay intact', () => {
  const source = '---\ntitle: Note\n---\n\nBody.\n'
  assert.equal(blockLinkEdit(source, source.indexOf('title')), null)
  const task = '- [ ] task\n'
  const { target, result } = edited(task, task.indexOf('task') + 1)
  assert.equal(extractMetadata(result).blocks[0].id, target.id)
  assert.equal(parse(result).children[0].children[0].task.mark, ' ')
  assert.equal(parse(result).children[0].children[0].children[0].children[0].value, 'task')
  const existing = edited('-{#item-id} item\n', 13)
  assert.equal(existing.target.id, 'item-id')
  assert.equal(existing.target.change, undefined)
})
