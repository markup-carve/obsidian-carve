import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { render as carveToHtml } from '@markup-carve/carve'
import { Window } from 'happy-dom'
import YAML from 'yaml'
import palette from '../assets/syntax-palette.json' with { type: 'json' }
import { installObsidianDom } from './setup-dom.mjs'
import { markRichClasses } from '../dist-test/dom-html.js'
installObsidianDom(new Window())

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
const paletteId = (key) => key.startsWith('table')
  ? `carve-table-${key.slice(5).toLowerCase()}`
  : `carve-syntax-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`

test('Style Settings exposes every light and dark palette color', () => {
  const metadata = css.match(/\/\* @settings\n([\s\S]*?)\n\*\//)
  assert.ok(metadata)
  const settings = YAML.parse(metadata[1])
  assert.equal(settings.id, 'carve-syntax-colors')
  assert.deepEqual(settings.settings.map(({ id }) => id), Object.keys(palette.light).map(paletteId))
  for (const [key, light] of Object.entries(palette.light)) {
    const color = settings.settings.find(({ id }) => id === paletteId(key))
    assert.equal(color.type, 'variable-themed-color')
    assert.equal(color.format, 'hex')
    assert.equal(color['default-light'], light)
    assert.equal(color['default-dark'], palette.dark[key])
  }
  assert.match(css, /\.theme-light \{[\s\S]*?--carve-syntax-definition: #6f42c1;/)
  assert.doesNotMatch(css, /\.theme-light \.carve-view \{/)
})

test('Style Settings colors reach Reading and Source in both themes', () => {
  for (const [theme, fallback] of [['light', palette.light.definition], ['dark', palette.dark.definition]]) {
    const window = new Window()
    window.document.body.className = `theme-${theme}`
    const style = window.document.createElement('style')
    style.textContent = css
    window.document.head.append(style)
    window.document.body.innerHTML = '<div class="carve-view"><pre class="language-carve"><span class="token definition-term">Reading</span></pre><div class="carve-source-editor"><span class="carve-tok-definition-term">Source</span></div></div>'
    const colors = () => ['.definition-term', '.carve-tok-definition-term']
      .map((selector) => window.getComputedStyle(window.document.querySelector(selector)).color)
    assert.deepEqual(colors(), [fallback, fallback])
    window.document.body.classList.add('css-settings-manager')
    const override = window.document.createElement('style')
    override.textContent = `body.theme-${theme}.css-settings-manager { --carve-syntax-definition: #123456; }`
    window.document.head.append(override)
    assert.deepEqual(colors(), ['#123456', '#123456'])
  }
})

test('palette background, foreground, and code background controls affect syntax views', async () => {
  const { highlightCodeBlocks } = await import('../dist-test/highlight.js')
  const window = new Window()
  window.document.body.className = 'theme-light css-settings-manager'
  const style = window.document.createElement('style')
  style.textContent = css
  window.document.head.append(style)
  window.document.body.innerHTML = '<div class="carve-view"><pre class="language-carve">Reading <span class="token code">code</span></pre><pre><code class="language-crv">Plain fallback</code></pre><div class="carve-source-editor"><div class="cm-editor">Source <span class="carve-tok-code">code</span></div></div></div>'
  highlightCodeBlocks(window.document.querySelector('.carve-view'), null, () => { throw new Error('plain code must not be highlighted') })
  const override = window.document.createElement('style')
  override.textContent = 'body.theme-light.css-settings-manager { --carve-syntax-background: #123456; --carve-syntax-foreground: #abcdef; --carve-syntax-code-background: #fedcba; }'
  window.document.head.append(override)
  for (const selector of ['pre.language-carve', 'pre.language-crv', '.cm-editor']) {
    const computed = window.getComputedStyle(window.document.querySelector(selector))
    assert.equal(computed.backgroundColor, '#123456')
    assert.equal(computed.color, '#abcdef')
  }
  for (const selector of ['.token.code', '.carve-tok-code']) {
    assert.equal(window.getComputedStyle(window.document.querySelector(selector)).backgroundColor, '#fedcba')
  }
})
// happy-dom ships no user-agent list styles; a browser sets these on every list.
const userAgent = 'ul { list-style-type: disc; } ol { list-style-type: decimal; }'

function render(container, source) {
  const window = new Window()
  const style = window.document.createElement('style'); style.textContent = `${userAgent}\n${css}`; window.document.head.append(style)
  window.document.body.innerHTML = `<div class="${container}">${carveToHtml(source)}</div>`
  markRichClasses(window.document.body)
  const items = Array.from(window.document.querySelectorAll('li'))
  const item = (label) => items.find((li) => (li.querySelector(':scope > input')?.getAttribute('aria-label') ?? li.firstChild.textContent.trim()) === label)
  return { marker: (label) => window.getComputedStyle(item(label)).listStyleType, box: (label) => window.getComputedStyle(item(label).querySelector(':scope > input')) }
}

for (const container of ['carve-preview markdown-rendered', 'carve-visual-editor markdown-rendered']) {
  test(`task items in ${container.split(' ')[0]} drop the bullet, nested lists keep theirs`, () => {
    const { marker, box } = render(container, '- [ ] Parent\n\n  - child bullet\n  - [x] child task\n- plain\n\n1. step\n')
    assert.equal(marker('Parent'), 'none')
    assert.equal(marker('child task'), 'none')
    assert.equal(marker('child bullet'), 'disc')
    assert.equal(marker('plain'), 'disc')
    assert.equal(marker('step'), 'decimal')
    assert.match(box('Parent').marginInlineStart, /^calc\(.*\* -1\.5\)$/)
  })
}

// The theme variables Obsidian's app.css defines; the plugin only refers to them.
const theme = 'body { --text-normal: rgb(20, 20, 20); --text-muted: rgb(110, 110, 110); --text-faint: rgb(160, 160, 160); --checkbox-color: rgb(120, 80, 220); --checklist-done-color: rgb(110, 110, 110); --checklist-done-decoration: line-through; }'

function task(container, source) {
  const window = new Window()
  const style = window.document.createElement('style'); style.textContent = `${userAgent}\n${theme}\n${css}`; window.document.head.append(style)
  window.document.body.innerHTML = `<div class="${container}">${carveToHtml(source)}</div>`
  markRichClasses(window.document.body)
  const item = (label) => window.document.querySelector(`li > input[aria-label="${label}"]`).parentElement
  return { item: (label) => window.getComputedStyle(item(label)), box: (label) => window.getComputedStyle(item(label).querySelector(':scope > input')), nested: (label) => window.getComputedStyle(item(label).querySelector(':scope > ul')) }
}

for (const container of ['carve-preview markdown-rendered', 'carve-visual-editor markdown-rendered', 'carve-construct-preview markdown-rendered']) {
  test(`done tasks in ${container.split(' ')[0]} fade and strike their own text, open ones stay plain`, () => {
    const { item, box, nested } = task(container, '- [x] done\n\n  - [ ] child\n- [ ] open\n- [-] dropped\n')
    assert.equal(item('done').textDecoration, 'line-through')
    assert.equal(item('done').color, 'rgb(110, 110, 110)')
    assert.equal(nested('done').color, 'rgb(20, 20, 20)')
    assert.equal(nested('done').display, 'inline-block')
    assert.match(item('child').textDecoration, /^(none|)$/)
    assert.match(item('open').textDecoration, /^(none|)$/)
    assert.match(item('dropped').textDecoration, /line-through/)
    assert.equal(box('done').opacity, '1')
    assert.equal(box('open').opacity, '1')
    assert.equal(Number(box('dropped').opacity), 0.55)
  })
}

test('extended task states get distinct box outlines', () => {
  const { box } = task('carve-preview markdown-rendered', '- [>] later\n- [?] maybe\n- [_] skip\n')
  assert.equal(box('later').outlineStyle, 'solid')
  assert.equal(box('maybe').outlineStyle, 'dotted')
  assert.equal(box('skip').outlineStyle, 'dashed')
})

test('source-view task checkboxes map the extended states and done text', () => {
  for (const [state, style] of [['>', 'solid'], ['?', 'dotted'], ['_', 'dashed']]) assert.match(css, new RegExp(`\\.carve-live-task-checkbox\\[data-task-state="${state.replace('?', '\\?')}"\\] \\{ outline: 1px ${style}`))
  assert.match(css, /\.carve-editor \.carve-live-task-done,\n\.carve-editor \.carve-live-task-cancelled \{\n  color: var\(--checklist-done-color, var\(--text-muted\)\);\n  text-decoration: var\(--checklist-done-decoration, line-through\);/)
})

test('the visual editor draws the gap after a task box as a margin, the preview keeps the space', () => {
  assert.equal(render('carve-visual-editor markdown-rendered', '- [ ] open').box('open').marginInlineEnd, '.3em')
  assert.notEqual(render('carve-preview markdown-rendered', '- [ ] open').box('open').marginInlineEnd, '.3em')
})

test('source highlighting maps grammar tokens onto theme variables', async () => {
  const { default: Prism } = await import('prismjs')
  const { withCarveGrammar } = await import('../dist-test/highlight.js')
  const { carveTokenRanges } = await import('../dist-test/syntax.js')
  const source = '# Head\n\nA *bold* [[Note]] %% hidden %%\n'
  const ranges = carveTokenRanges(source, await withCarveGrammar(Prism))
  const window = new Window()
  const style = window.document.createElement('style')
  style.textContent = `body { --text-accent: rgb(1, 2, 3); --link-color: rgb(4, 5, 6); --code-comment: rgb(7, 8, 9); }\n${css}`
  window.document.head.append(style)
  const line = window.document.createElement('div'); line.className = 'carve-source-editor'
  for (const range of ranges) { const span = window.document.createElement('span'); span.className = range.className; span.textContent = source.slice(range.from, range.to); line.append(span) }
  window.document.body.append(line)
  const styleOf = (text) => window.getComputedStyle(Array.from(line.children).find((span) => span.textContent.includes(text)))
  assert.equal(styleOf('Head').color, 'rgb(1, 2, 3)')
  assert.equal(styleOf('[[Note]]').color, 'rgb(4, 5, 6)')
  assert.equal(styleOf('%% hidden %%').color, 'rgb(7, 8, 9)')
  assert.match(styleOf('bold').fontWeight, /^(700|bold)$/)
})

test('progress and blocked task states have distinct outlines', () => {
  const { box } = task('carve-preview markdown-rendered', '- [/] working\n- [!] blocked\n')
  assert.equal(box('working').outlineStyle, 'solid')
  assert.equal(box('blocked').outlineStyle, 'dashed')
  for (const [state, style] of [['/', 'solid'], ['!', 'dashed']]) {
    assert.match(css, new RegExp(`\\.carve-live-task-checkbox\\[data-task-state="${state}"\\] \\{ outline: 2px ${style}`))
  }
})

test('captions take the palette caption roles in Reading and Source', async () => {
  const { default: Prism } = await import('prismjs')
  const { withCarveGrammar } = await import('../dist-test/highlight.js')
  const { carveTokenRanges } = await import('../dist-test/syntax.js')
  const prism = await withCarveGrammar(Prism)
  const source = '![a](b.png)\n^ Figure #: [l](u) *b*\n'
  const window = new Window()
  const style = window.document.createElement('style'); style.textContent = css; window.document.head.append(style)
  window.document.body.className = 'theme-light'
  window.document.body.innerHTML = `<div class="carve-view"><pre class="language-carve"><code class="language-carve">${prism.highlight(source, prism.languages.carve, 'carve')}</code></pre><div class="carve-source-editor"></div></div>`
  const editor = window.document.querySelector('.carve-source-editor')
  for (const range of carveTokenRanges(source, prism)) { const span = window.document.createElement('span'); span.className = range.className; span.textContent = source.slice(range.from, range.to); editor.append(span) }
  const spans = Array.from(editor.children)
  const span = (text) => spans.find((element) => element.textContent === text)
  const reading = window.document.querySelector('.token.caption')
  const views = [
    { marker: reading.querySelector(':scope > .token.punctuation'), text: reading, bracket: reading.querySelector('.token.url .token.punctuation') },
    { marker: span('^'), text: spans.find((element) => element.textContent.includes('Figure')), bracket: span('['), bold: span('*b*') },
  ]
  for (const { marker, text, bracket, bold } of views) {
    const styleOf = (element) => window.getComputedStyle(element)
    assert.equal(styleOf(marker).color, '#bc4c00')
    assert.match(styleOf(marker).fontWeight, /^(700|bold)$/)
    assert.equal(styleOf(text).color, '#57606a')
    assert.equal(styleOf(text).fontStyle, 'italic')
    assert.notEqual(styleOf(bracket).color, '#bc4c00')
    if (bold) assert.match(styleOf(bold).fontWeight, /^(700|bold)$/)
  }
})
