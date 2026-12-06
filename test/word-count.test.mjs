import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from '@markup-carve/carve'
import { countSegments, formatCount, textSegments } from '../dist-test/word-count.js'

const count = (source, range) => countSegments(textSegments(parse(source), source), source, range)
const tick = '`'

test('markup, link targets and comments stay out of the count', () => {
  const source = '= Title\n\n{=marked=} *bold* {~gone~} [link](https://x.y) #tag\n\n%% hidden comment here\n'
  assert.deepEqual(count(source), { words: 6, characters: 'Titlemarked bold gone link #tag'.length })
})

test('code blocks, math and frontmatter are skipped; inline code counts', () => {
  const fence = tick.repeat(3)
  const source = `---\ntitle: x\n---\nUse ${tick}npm${tick} here $${tick}x^2${tick}\n\n${fence} js\nlet a = 1\n${fence}\n`
  assert.equal(count(source).words, 3)
})

test('words split by inline markup or smart punctuation stay one word', () => {
  assert.equal(count("{*bo*}ld don't\n").words, 2)
})

test('blocks and line breaks separate words', () => {
  assert.equal(count('= One\n\nTwo\nthree\n\n- four\n- five\n\n|= six |= seven |\n').words, 7)
})

test('wiki links count their alias or note name, embeds count nothing', () => {
  assert.equal(count('See [[folder/Some Note]] and [[Other|the alias]] ![[pic.png]]\n').words, 7)
})

test('canonical wiki links count their label or note name', () => {
  assert.equal(count(':wiki[folder/Some Note|the alias] and :wiki[folder/Other]\n').words, 5)
})

test('wiki-shaped code or escaped text counts as written', () => {
  assert.deepEqual(count(`${tick}[[folder/Foo]]${tick}\n`), { words: 2, characters: '[[folder/Foo]]'.length })
  assert.equal(count('x \\[[folder/Foo]]\n').words, 3)
})

test('mentions count as shown', () => {
  assert.deepEqual(count('@alice is here\n'), { words: 3, characters: '@alice is here'.length })
})

test('an embed adds no characters', () => {
  assert.deepEqual(count('![[pic.png]]\n'), { words: 0, characters: 0 })
  assert.equal(count('a![[pic.png]]b\n').words, 2)
})

test('a selection across a wiki link counts its label', () => {
  const source = 'See [[folder/Some Note|alias]] and more\n'
  assert.equal(count(source, { from: source.indexOf('[['), to: source.indexOf(' and') }).words, 1)
})

test('tags and symbols count as shown', () => {
  assert.deepEqual(count('a :smile: #tag\n'), { words: 3, characters: 'a :smile: #tag'.length })
})

test('images and inline math between letters separate words', () => {
  assert.equal(count('a![alt](x.png)b\n').words, 2)
  assert.equal(count(`a$${tick}x${tick}b\n`).words, 2)
})

test('wiki links show their full target without the fragment, or a formatted label', () => {
  assert.equal(count(':wiki[folder/Very Long Note#Part] x\n').words, 5)
  assert.equal(count(':wiki[One|*bold* two]\n').words, 2)
})

test('a selection inside a tag or code span counts only the selected part', () => {
  const tag = 'see #hashtag\n'
  assert.deepEqual(count(tag, { from: tag.indexOf('#'), to: tag.indexOf('#') + 1 }), { words: 0, characters: 1 })
  const code = `x ${tick}alpha${tick} y\n`
  assert.deepEqual(count(code, { from: code.indexOf(tick), to: code.indexOf(tick) + 1 }), { words: 0, characters: 0 })
  assert.deepEqual(count(code, { from: code.indexOf('al'), to: code.indexOf('al') + 2 }), { words: 1, characters: 2 })
})

test('a selection inside a canonical wiki label counts only the selected part', () => {
  const source = ':wiki[Target|the alias] x\n'
  assert.equal(count(source, { from: source.indexOf('alias'), to: source.indexOf(']') }).words, 1)
  assert.equal(count(source, { from: 0, to: source.indexOf('|') }).words, 0)
})

test('abbreviations count their visible key', () => {
  assert.equal(count('*[HTML]: HyperText Markup Language\n\nHTML is here\n').words, 3)
})

test('a selection over the hidden target of a legacy link counts nothing', () => {
  const source = 'See [[folder/Some Note|alias]] and more\n'
  assert.equal(count(source, { from: source.indexOf('folder'), to: source.indexOf('|') }).words, 0)
  assert.equal(count(source, { from: source.indexOf('ali'), to: source.indexOf('ali') + 3 }).words, 1)
})

test('a legacy link with attributes counts its label', () => {
  assert.deepEqual(count('[[A]]{#id} x\n'), { words: 2, characters: 'A x'.length })
})

test('admonition titles and captions count; email autolinks count their text', () => {
  assert.equal(count('::: note "Important title"\nBody\n:::\n').words, 3)
  assert.equal(count('> quote\n^ the caption\n').words, 3)
  assert.deepEqual(count('<user@example.com>\n'), { words: 2, characters: 'user@example.com'.length })
})

test('a selection next to escaped text counts only what it covers', () => {
  const source = 'first \\*escaped\\* last\n'
  assert.deepEqual(count(source, { from: source.indexOf('last'), to: source.indexOf('last') + 4 }), { words: 1, characters: 4 })
  assert.deepEqual(count(source), { words: 3, characters: 'first *escaped* last'.length })
})

test('an unfinished legacy link counts as written', () => {
  assert.deepEqual(count('[[A|]]\n'), { words: 1, characters: '[[A|]]'.length })
})

test('CJK characters count one word each', () => {
  assert.equal(count('日本語 text\n').words, 4)
})

test('a selection counts only the text inside it', () => {
  const source = '= Title\n\nOne *two* three four.\n'
  const from = source.indexOf('two'), to = source.indexOf(' four')
  assert.equal(count(source, { from, to }).words, 2)
  assert.equal(count(source, { from: source.indexOf('hree'), to: source.indexOf('hree') + 2 }).words, 1)
  assert.equal(count(source, { from: 0, to: 0 }).words, 0)
})

test('offsets stay right after non-ASCII text', () => {
  const source = 'Grüße 😀 aus Köln und Bonn\n'
  const from = source.indexOf('und')
  assert.equal(count(source, { from, to: source.length }).words, 2)
})

test('format names words and characters', () => {
  assert.equal(formatCount({ words: 1, characters: 4 }), '1 word · 4 characters')
  assert.equal(formatCount({ words: 1200, characters: 1 }), '1,200 words · 1 character')
})
