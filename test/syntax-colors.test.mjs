import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import Prism from 'prismjs'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
installObsidianDom(new Window())
import { EXPORT_STYLE } from '../dist-test/export-style.js'
import { withCarveGrammar } from '../dist-test/highlight.js'
import { carveTokenRanges } from '../dist-test/syntax.js'

const prism = await withCarveGrammar(Prism)
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const styles = read('../styles.css')
const constructs = read('./fixtures/highlight-constructs.txt').replaceAll('\r\n', '\n').trimEnd().split('\n~~\n')

/** Selectors of the rules for `prefix` classes that change how text looks. */
const visibleSelectors = (css, prefix) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(([, selector, body]) => selector.includes(prefix) && /(?:^|[;\s])(?:color|background|font-weight|font-style|text-decoration):/.test(body))
  .map(([, selector]) => selector.trim())

function sourceEditor(source, css = '') {
  const { document } = new Window()
  const style = document.createElement('style'); style.textContent = css; document.head.append(style)
  const editor = document.createElement('div'); editor.className = 'carve-source-editor'; document.body.append(editor)
  for (const range of carveTokenRanges(source, prism)) {
    const span = document.createElement('span'); span.className = range.className; span.textContent = source.slice(range.from, range.to); editor.append(span)
  }
  return editor
}

function exportedFence(source) {
  const { document } = new Window()
  document.body.innerHTML = `<article class="carve-export"><pre class="language-carve"><code class="language-carve">${prism.highlight(source, prism.languages.carve, 'carve')}</code></pre></article>`
  return document.querySelector('code')
}

/** Types over the construct list whose own text no selector reaches, on them or on a token around them. */
function plainTypes(render, selectors) {
  const plain = new Map()
  for (const source of constructs) {
    const root = render(source)
    for (const span of root.querySelectorAll('span')) {
      const text = Array.from(span.childNodes).filter((node) => node.nodeType === 3).map((node) => node.data).join('')
      if (!/\S/.test(text)) continue
      const around = []
      for (let node = span; node !== root; node = node.parentElement) around.push(node)
      if (around.some((node) => selectors.some((selector) => node.matches(selector)))) continue
      plain.set(span.className.split(' ').at(-1).replace('carve-tok-', ''), `${span.className}: ${JSON.stringify(text)}`)
    }
  }
  return plain
}

const BODY = 'body text of a container'
const LITERAL = 'the engine renders it as literal text'
const PLAIN = {
  'definition-list': BODY,
  div: BODY,
  table: BODY,
  'table-continuation': BODY,
  'snippet-value': BODY,
  'attributes-unattached': LITERAL,
  'escaped-bracket-literal': LITERAL,
  'glued-delimiter': LITERAL,
  'lazy-line': LITERAL,
  'operator-text': LITERAL,
  'snippet-use-blocks': LITERAL,
}
const EXPORT_PLAIN = {
  ...PLAIN,
  blockquote: BODY,
  'code-block': 'code without a grammar of its own',
  'front-matter': 'an unquoted value',
  'metadata-block': 'an unquoted value',
}

for (const [name, render, selectors, allowed] of [
  ['Source mode', sourceEditor, visibleSelectors(styles, '.carve-tok-'), PLAIN],
  ['the HTML export', exportedFence, visibleSelectors(EXPORT_STYLE, '.token'), EXPORT_PLAIN],
]) {
  test(`every Carve token has a style in ${name}`, () => {
    const plain = plainTypes(render, selectors)
    assert.deepEqual([...plain].filter(([type]) => !Object.hasOwn(allowed, type)).map(([, where]) => where), [])
    assert.deepEqual(Object.keys(allowed).filter((type) => !plain.has(type)), [], 'a type on the plain list is styled or gone')
  })
}

test('Source mode takes the colors from the theme variables, inside a quote too', () => {
  const theme = 'body { --text-muted: rgb(1, 1, 1); --link-color: rgb(2, 2, 2); --code-function: rgb(3, 3, 3); --code-string: rgb(4, 4, 4); --code-value: rgb(5, 5, 5); }'
  const color = (source, text) => {
    const editor = sourceEditor(source, `${theme}\n${styles}`)
    const span = Array.from(editor.children).find((element) => element.textContent.includes(text))
    assert.ok(span, `${text} is not a token of ${source}`)
    return editor.ownerDocument.defaultView.getComputedStyle(span).color
  }
  for (const [source, text, expected] of [
    ['a[^n] b', '[^n]', 'rgb(2, 2, 2)'],
    ['a ^[note] b', 'note', 'rgb(2, 2, 2)'],
    ['a :kbd[Ctrl] b', ':kbd', 'rgb(3, 3, 3)'],
    ['a [span]{.c} b', 'span', 'rgb(4, 4, 4)'],
    ['a `<b>`{=html} b', '<b>', 'rgb(4, 4, 4)'],
    ['a :smile: b', ':smile:', 'rgb(5, 5, 5)'],
  ]) {
    assert.equal(color(source, text), expected, source)
    assert.equal(color(`> ${source}`, text), expected, `> ${source}`)
  }
  assert.equal(color('> quoted', 'quoted'), 'rgb(1, 1, 1)')
})

test('a lettered list marker takes the color of a numbered one', () => {
  const color = (source, marker) => {
    const editor = sourceEditor(source, styles)
    editor.ownerDocument.body.className = 'theme-light'
    return editor.ownerDocument.defaultView.getComputedStyle(Array.from(editor.children).find((element) => element.textContent.includes(marker))).color
  }
  assert.equal(color('a. x\nb. y', 'a.'), color('1. x\n2. y', '1.'))
})

test('bold italic text keeps its weight in a caption', () => {
  const editor = sourceEditor('![a](b.png)\n^ Caption */both/*\n', styles)
  const span = Array.from(editor.children).find((element) => element.textContent.includes('both'))
  assert.match(editor.ownerDocument.defaultView.getComputedStyle(span).fontWeight, /^(700|bold)$/)
})
