import assert from 'node:assert/strict'
import test from 'node:test'
import Prism from 'prismjs'
import 'prismjs/components/prism-typescript.js'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
installObsidianDom(new Window())
import { withCarveGrammar } from '../dist-test/highlight.js'
import { HIGHLIGHT_DEBOUNCE_MS, HIGHLIGHT_FULL_CONTEXT, HIGHLIGHT_MARGIN, carveHighlighting, carveTokenRanges, highlightWindow } from '../dist-test/syntax.js'
import { openFenceBefore } from '../dist-test/fences.js'

const prism = await withCarveGrammar(Prism)

/** Classes on the range that covers `needle` (its `nth` occurrence), or ''. */
function classesAt(source, needle, nth = 0) {
  let at = -1
  for (let index = 0; index <= nth; index++) at = source.indexOf(needle, at + 1)
  assert.notEqual(at, -1, `${JSON.stringify(needle)} not in source`)
  const ranges = carveTokenRanges(source, prism).filter((range) => range.from <= at && range.to >= at + needle.length)
  return ranges.map((range) => range.className).join(' ')
}

const has = (source, needle, token, nth = 0) => assert.match(classesAt(source, needle, nth), new RegExp(`carve-tok-${token}(?: |$)`), `${JSON.stringify(needle)} in ${JSON.stringify(source)} is not ${token}`)
const lacks = (source, needle, token, nth = 0) => assert.doesNotMatch(classesAt(source, needle, nth), new RegExp(`carve-tok-${token}(?: |$)`), `${JSON.stringify(needle)} in ${JSON.stringify(source)} is ${token}`)

test('published grammar scopes exact arrows and leaves refused operator runs plain', () => {
  const arrows = ['-->', '--->', '<--', '<---', '<-->', '<--->', '==>', '===>', '<==', '<===', '<==>', '<===>']
  for (const arrow of arrows) has(`a ${arrow} b`, arrow, 'typography')
  for (const plain of ['<=>', '<->', '!==', '<----', '!------>']) lacks(`a ${plain} b`, plain, 'typography')
  has('a >-- b', '--', 'typography')
  has('a >--> b', '-->', 'typography')
  has('a -==> b', '==>', 'typography')
  for (const source of ['{=a ---><=}', '{-a --->--}', '{*a --->=} b*}']) has(source, '--->', 'typography')
  lacks('{=a ---><=}', '<=', 'typography')
})

test('Source tokens cover marks, list markers and braced edits', () => {
  for (const [source, token] of [['{=mark=}', 'highlight'], ['{~strike~}', 'forced-strike'], ['{^sup^}', 'superscript'], ['{,sub,}', 'subscript'], ['{+ins+}', 'inserted'], ['{-del-}', 'deleted'], ['{% comment %}', 'comment']]) has(source, source, token)
  has('. item', '. ', 'list')
  has('  . nested', '  . ', 'list')
  has('1. item', '1. ', 'list')
})

test('a first-line --- opens front matter; a later *** is a thematic break', () => {
  // Only stars make a thematic break in 0.2 (C2-B-159); a later `---` is text.
  const source = '---\ntitle: x\n---\n\nIntro\n\n***\n\nafter the break\n'
  has(source, 'title', 'front-matter')
  lacks(source, 'after the break', 'front-matter')
  lacks(source, 'after the break', 'property')
  has(source, '***', 'thematic-break')
  lacks('Intro\n\n---\n\nafter\n', 'after', 'front-matter')
})

test('a first-line --- without a closer is front matter to the end (markup-carve/carve#5016)', () => {
  const source = '---\ntitle: x\n\nBody\n'
  has(source, 'title', 'front-matter')
  has(source, 'Body', 'front-matter')
  lacks(source, '---', 'thematic-break')
})

test('braced cell alignment is table alignment (markup-carve/carve#5091)', () => {
  const source = '|={>} Qty |={~} Name |\n|{> .num} 12 | x |\n'
  has(source, '>', 'table-alignment')
  has(source, '~', 'table-alignment')
  has(source, '>', 'table-alignment', 1)
  has(source, '.num', 'class-name')
})


test('a shorter fence does not close a longer one', () => {
  const source = '```` js\n```\nstill code\n````\n\n*out*\n'
  has(source, 'still code', 'code-block')
  has(source, '*out*', 'bold')
})

test('Source highlights registered fence languages and leaves unknown bodies plain', () => {
  const source = '```ts\nexport function add(a: number): number {\n  return a + 1\n}\n```\n'
  assert.match(classesAt(source, 'export'), /carve-lang-keyword/)
  assert.match(classesAt(source, 'add'), /carve-lang-function/)
  has(source, '```', 'punctuation')
  lacks(source, '```', 'keyword')
  const unknown = '```unregistered-language\nexport function add() {}\n```\n'
  has(unknown, 'export', 'code-block')
  assert.doesNotMatch(classesAt(unknown, 'export'), /carve-lang-/)
  const quote = '> ```ts\n> const x = 1\n> ```\n'
  assert.match(classesAt(quote, 'const'), /carve-lang-keyword/)
  const list = '- item\n\n  ```ts\n  const x = 1\n  ```\n'
  assert.match(classesAt(list, 'const'), /carve-lang-keyword/)
  assert.match(classesAt('```ts\nconst x = 1\n', 'const'), /carve-lang-keyword/)
  assert.match(classesAt('- ```ts\n  const x = 1\n  ```\n', 'const'), /carve-lang-keyword/)
  const consecutive = '```ts\nconst a = 1\n```   \n\n```\nconst b = 2\n```\n'
  assert.match(classesAt(consecutive, 'const'), /carve-lang-keyword/)
  assert.doesNotMatch(classesAt(consecutive, 'const', 1), /carve-lang-/)
  const withInfo = '```ts {#x .foo} =abc\nconst x = 1\n```\n'
  assert.doesNotMatch(classesAt(withInfo, '=abc'), /carve-lang-/)
  assert.match(classesAt(withInfo, 'const'), /carve-lang-keyword/)
  const separateLists = '- ```ts\n  const x = 1\n\n- ```\n  const y = 2\n  ```\n'
  assert.match(classesAt(separateLists, 'const'), /carve-lang-keyword/)
  assert.doesNotMatch(classesAt(separateLists, 'const', 1), /carve-lang-/)
  const multilineQuote = '> ```ts\n> /* start\n> still comment */\n> const x = 1\n> ```\n'
  assert.match(classesAt(multilineQuote, 'still comment'), /carve-lang-comment/)
  assert.match(classesAt(multilineQuote, 'const'), /carve-lang-keyword/)
  const listInfo = '- item\n\n  ```ts {#x .foo}\n  const x = 1\n  ```\n'
  assert.match(classesAt(listInfo, 'const'), /carve-lang-keyword/)
  assert.doesNotMatch(classesAt(listInfo, '#x'), /carve-lang-/)
  assert.match(classesAt('- item\n\n  ``` ts\n  const x = 1\n  ```\n', 'const'), /carve-lang-keyword/)
  assert.match(classesAt('> ```js\n> #!/usr/bin/env node\n> ```\n', '#!/usr/bin/env node'), /carve-lang-comment/)
  assert.match(classesAt('- item\n\n  ```js\n  #!/usr/bin/env node\n  ```\n', '#!/usr/bin/env node'), /carve-lang-comment/)
  // A lone carriage return ends no line in Carve, so this is inline code.
  assert.doesNotMatch(classesAt('```ts\rconst x = 1\r```\r', 'const'), /carve-lang-/)
  const titled = '```ts "Title" =true\nconst x = 1\n```\n'
  assert.doesNotMatch(classesAt(titled, 'true'), /carve-lang-/)
  assert.match(classesAt(titled, 'const'), /carve-lang-keyword/)
  assert.match(classesAt('- ```js\n  #!/usr/bin/env node\n  ```\n', '#!/usr/bin/env node'), /carve-lang-comment/)
  assert.match(classesAt('>   ```js\n>   #!/usr/bin/env node\n>   ```\n', '#!/usr/bin/env node'), /carve-lang-comment/)
})

test('a fence and a heading inside a quote or a list item keep their context', () => {
  has('> ```\n> *code*\n> ```\n', '*code*', 'code-block')
  lacks('> ```\n> *code*\n> ```\n', '*code*', 'bold')
  has('- item\n\n  ```\n  *code*\n  ```\n', '*code*', 'code-block')
})

test('a table needs its closing pipe', () => {
  lacks('| a | b\n', 'a', 'table')
})

test('escapes and intraword delimiters stay literal', () => {
  lacks('\\*not bold\\*\n', 'not bold', 'bold')
  lacks('a*b*c\n', 'b', 'bold')
  lacks('snake_case_name\n', 'case', 'underline')
})

test('comments, mark, super and subscript, definitions and CriticMarkup are recognized', () => {
  has('a %% hidden %% b\n', 'hidden', 'comment')
  has('%%%\nblock\n%%%\n', 'block', 'comment')
  // A bare `=marked=` is text in 0.2; highlight is braced (U-067).
  has('a {=marked=} b\n', 'marked', 'highlight')
  has('x{^2^} H{,2,}O\n', '{^2^}', 'superscript')
  has('x{^2^} H{,2,}O\n', '{,2,}', 'subscript')
  has(':: term\n: def\n', 'term', 'definition-term')
  has('a {++new++} b\n', 'new', 'inserted')
  has('a {--old--} b\n', 'old', 'deleted')
})

test('an attribute line is attributes, not a tag', () => {
  const source = '{#intro .featured}\nPara\n'
  has(source, '#intro', 'attributes')
  lacks(source, '#intro', 'tag')
  has('see #carve here\n', '#carve', 'tag')
})

test('an include directive is one token, so a selector is not a tag', () => {
  for (const line of ['{{ frag.crv }}', '{{ frag.crv #Alpha }}', '{{ frag.crv#Alpha }}', '{{ "frag.crv"#Alpha }}', '{{ frag.crv@shift:1 }}']) {
    has(`${line}\n`, line.slice(3, 11), 'include-directive')
    lacks(`${line}\n`, line.slice(3, 11), 'tag')
  }
})

test('nested inline runs keep every class', () => {
  const classes = classesAt('> a *bold* b\n', 'bold')
  assert.match(classes, /carve-tok-blockquote/)
  assert.match(classes, /carve-tok-bold/)
})

test('wikilinks are marked outside literal constructs only', () => {
  has('See [[My Note]] now\n', '[[My Note]]', 'wikilink')
  has('See ![[Embed]] now\n', '![[Embed]]', 'wikilink')
  has('See :wiki[Note] now\n', 'Note', 'wikilink')
  lacks('See `:wiki[Code]` now\n', 'Code', 'wikilink')
  lacks('See `[[Code]]` now\n', '[[Code]]', 'wikilink')
  lacks('```\n[[Fenced]]\n```\n', '[[Fenced]]', 'wikilink')
  lacks('%% [[Hidden]] %%\n', '[[Hidden]]', 'wikilink')
  lacks('\\[[Escaped]]\n', 'Escaped', 'wikilink')
})

// carve-grammars emits `metadata-block` for a typed `---toml` block after line 1; `[[x]]` is a TOML table there.
test('a typed metadata block is literal, so a TOML table header is no wikilink', () => {
  const source = '---toml\n[[servers]]\n---\n'
  const stub = { languages: { carve: {} }, tokenize: (text) => [{ type: 'metadata-block', content: text, length: text.length }] }
  const ranges = carveTokenRanges(source, stub)
  assert.ok(ranges.length > 0)
  assert.ok(ranges.every((range) => !range.className.includes('wikilink')), JSON.stringify(ranges))
})

test('ranges are offset into the document and never overlap', () => {
  const source = '# Head\n\n- a *b* [[C]]\n'
  const ranges = carveTokenRanges(source, prism, 100)
  for (const [index, range] of ranges.entries()) {
    assert.ok(range.from >= 100 && range.to <= 100 + source.length && range.to > range.from)
    if (index) assert.ok(range.from >= ranges[index - 1].to, 'ranges overlap')
  }
})

test('the lines that froze the old tokenizer stay fast', () => {
  for (const source of ['['.repeat(2000), '[a]('.repeat(1000)]) {
    const started = performance.now()
    carveTokenRanges(source, prism)
    const elapsed = performance.now() - started
    assert.ok(elapsed < 2000, `${JSON.stringify(source.slice(0, 8))}... took ${elapsed.toFixed(0)} ms`)
  }
})

test('the highlight window keeps context near the top and bounds the work further down', () => {
  const source = 'line\n\n'.repeat(100_000)
  assert.deepEqual(highlightWindow(source, 0, 2000).from, 0)
  const far = highlightWindow(source, 400_000, 402_000)
  assert.ok(far.from > 400_000 - HIGHLIGHT_MARGIN - 10 && far.from <= 400_000 - HIGHLIGHT_MARGIN + 2, `starts at ${far.from}`)
  assert.equal(source.slice(far.from - 2, far.from), '\n\n', 'the window starts after a blank line')
  assert.ok(far.to >= 402_000 + HIGHLIGHT_MARGIN && far.to < 402_000 + HIGHLIGHT_MARGIN + 10)
  assert.ok(far.to - far.from < 2 * HIGHLIGHT_MARGIN + 2_100)
  assert.equal(highlightWindow(source, HIGHLIGHT_FULL_CONTEXT - 1, HIGHLIGHT_FULL_CONTEXT).from, 0)
})

test('the editor extension colors the source once Prism loads, and again after an edit', async () => {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  try {
    const { EditorView } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc: '# Head\n', extensions: [carveHighlighting(async () => prism)] }) })
    const settle = async (selector) => {
      for (let i = 0; i < 100 && !parent.querySelector(selector); i++) await new Promise((resolve) => setTimeout(resolve, 10))
      return parent.querySelector(selector)
    }
    assert.ok(await settle('.carve-tok-title'), 'the heading was not colored')
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nA *bold* move\n' } })
    await new Promise((resolve) => setTimeout(resolve, HIGHLIGHT_DEBOUNCE_MS))
    assert.equal((await settle('.carve-tok-bold'))?.textContent.includes('bold'), true, 'the edit was not re-colored')
    view.destroy()
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
    await window.happyDOM.close()
  }
})

test('a distant window starting inside a code fence moves back to its opener', () => {
  const body = 'code line\n\n'.repeat(10_000)
  const source = 'intro\n\n````\n' + body + '````\n\nafter\n'
  const opener = source.indexOf('````')
  const view = opener + 100_000
  assert.equal(highlightWindow(source, view, view + 2000).from, opener)
  assert.equal(openFenceBefore(source, source.indexOf('after')), null)
  assert.equal(openFenceBefore('> ```\n> x\n', 8), 0)
  assert.equal(openFenceBefore('a ```inline``` b\n```\nx\n', 22), 17)
})

test('a distant window stays bounded when no blank line is near', () => {
  const source = 'word '.repeat(60_000) + '\n' + 'more\n'.repeat(40_000)
  const view = 250_000
  const window = highlightWindow(source, view, view + 2000)
  assert.ok(window.from >= view - 2 * HIGHLIGHT_MARGIN, `starts at ${window.from}`)
})

test('a + is never a continuation marker in Carve 0.2 (U-122)', () => {
  lacks('- a\n+\n> q\n', '+', 'continuation-marker')
  lacks('- +\n> q\n', '+', 'continuation-marker')
  lacks('> - a\n>+\n> b\n', '+', 'continuation-marker')
  lacks('- a\n  +\nb\n', '+', 'continuation-marker')
})

test('an indented fence with a title, a label or attributes keeps its language colors', () => {
  for (const info of ['"Title"', '[Label]', '{#x .foo}']) {
    const source = `- item\n\n  ${'`'.repeat(3)}ts ${info}\n  const x = 1\n  ${'`'.repeat(3)}\n`
    assert.match(classesAt(source, 'const'), /carve-lang-keyword/, info)
    assert.doesNotMatch(classesAt(source, info), /carve-lang-/, info)
    assert.doesNotMatch(classesAt(source, '`'.repeat(3), 1), /carve-lang-/, info)
  }
})

test('a span mark that joins nothing is plain text in the source, as in Reading view', () => {
  lacks('|= ^ | B |\n| X | Y |\n', '^', 'table-span')
  has('| A | B |\n| ^ | Y |\n', '^', 'table-span')
})
