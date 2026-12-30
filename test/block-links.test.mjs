import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from '@markup-carve/carve'
import { blockLink, blockLinkEdit } from '../dist-test/block-links.js'
import { extractMetadata, headingIdFromSource } from '../dist-test/metadata.js'
import { linkFragmentContext, linkFragmentInsertion } from '../dist-test/wiki-completion.js'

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
  const titled = '[x](Note.crv#qu "title")'
  const head = titled.indexOf('qu') + 2
  const insert = linkFragmentInsertion(titled, head - 2, head, 'id')
  assert.equal(titled.slice(0, insert.from) + insert.insert + titled.slice(insert.to), '[x](Note.crv#id "title")')
  const singleTitle = "[x](Note.crv#qu 'title')"
  const singleHead = singleTitle.indexOf('qu') + 2
  const singleInsert = linkFragmentInsertion(singleTitle, singleHead - 2, singleHead, 'id')
  assert.equal(singleTitle.slice(0, singleInsert.from) + singleInsert.insert + singleTitle.slice(singleInsert.to), "[x](Note.crv#id 'title')")
})

test('frontmatter is never edited and task markers stay intact', () => {
  const source = '---\ntitle: Note\n---\n\nBody.\n'
  assert.equal(blockLinkEdit(source, source.indexOf('title')), null)
  const task = '- [ ] task\n'
  const { target, result } = edited(task, task.indexOf('task') + 1)
  assert.equal(extractMetadata(result).blocks[0].id, target.id)
  assert.equal(parse(result).children[0].children[0].task.mark, ' ')
  assert.equal(parse(result).children[0].children[0].children[0].children[0].value, 'task')
  const item = edited('-{#item-id} item\n', 13)
  assert.notEqual(item.target.id, 'item-id')
  assert.equal(extractMetadata(item.result).blocks.length, 2)
})

test('a child gets its own id and inline ids reserve names', () => {
  const list = '{#list}\n- first\n- second\n'
  const child = edited(list, list.indexOf('second') + 1)
  assert.notEqual(child.target.id, 'list')
  assert.ok(extractMetadata(child.result).blocks.some(({ id }) => id === child.target.id))
  const inline = '*foo*{#foo}\n\nFoo\n'
  assert.equal(edited(inline, inline.lastIndexOf('Foo') + 1).target.id, 'foo-2')
})

test('copy link keeps one list item for every marker and task state', () => {
  for (const source of ['- [!] work', '- [/] work', '- [_] work', '- [>] work', '. work', 'a. work', 'ii) work', '- - work', '> - [ ] work', '-{#item} work', '-{title="a>b"} work', '-{title="a}>b"} work', '[^1]: work\n\nx[^1]', '[^a>b]: work\n\nx[^a>b]']) {
    const { target, result } = edited(source, source.indexOf('work') + 1)
    assert.equal(result.match(/work/g).length, 2, source)
    const block = extractMetadata(result).blocks.find(({ id }) => id === target.id)
    assert.equal(block?.label, 'work', result)
    assert.equal(result.split('\n')[1].includes('>'), source.startsWith('>'), result)
  }
})

test('a parenthesis in the file name stays inside the link', () => {
  const link = blockLink('Note 1).crv', { id: 'para', label: 'para' })
  assert.equal(link, '[para](/Note%201%29.crv#para)')
})
