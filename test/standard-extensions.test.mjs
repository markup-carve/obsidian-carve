import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
import { renderCarve, previewExtensions } from '../dist-test/render.js'
import { renderCarveWithIncludes } from '../dist-test/includes.js'
import { decorateSwitchers, decorateRich, staticSwitchers } from '../dist-test/reading-decorate.js'
import { DEFAULT_EXTENSIONS } from '../dist-test/standard-extensions.js'
import { sourceToVisualDocument } from '../dist-test/wysiwyg.js'

const samples = [
  ['details', '::: details "More"\nBody\n:::\n', /<details>[\s\S]*<summary>More<\/summary>/],
  ['inline spoiler', ':spoiler[secret]\n', /<span class="spoiler">secret<\/span>/],
  ['block spoiler', '::: spoiler "Reveal"\nHidden\n:::\n', /<details[^>]*class="spoiler"/],
  ['tabs', '::: tabs\n::: tab "First"\nOne\n:::\n::: tab "Second"\nTwo\n:::\n:::\n', /class="tabs"[\s\S]*class="tab-panel"/],
  ['code group', '::: code-group\n```js\na()\n```\n```php\nb()\n```\n:::\n', /class="code-group"[\s\S]*class="code-group-panel"/],
  ['contents', '::: toc\n:::\n\n= Intro\n\nBody\n', /<nav class="toc"/],
  ['glossary', ':term[Word]\n\n::: glossary\n:: Word\n: Meaning\n:::\n', /href="#gloss-Word"/],
  ['citations', ':cite[key]\n\n::: references\n:: key\n: Paper\n:::\n', /href="#ref-key"/],
  ['list table', '::: list-table\n- - Head\n  - Qty\n- - Apple\n  - 2\n:::\n', /<table>[\s\S]*<td>Apple<\/td>/],
  ['math', '```math\nx+y\n```\n', /class="math display"/],
  ['mermaid', '```mermaid\ngraph TD\nA-->B\n```\n', /<pre class="mermaid"/],
]

for (const [name, source, expected] of samples) test(`${name} renders in ordinary and include previews`, async () => {
  const plain = renderCarve(source, DEFAULT_EXTENSIONS)
  assert.match(plain, expected)
  const bundle = previewExtensions()
  const expanded = await renderCarveWithIncludes(source, {
    sourcePath: 'note.crv', gateway: { mtime: () => null, read: async () => '' },
    renderOptions: { extensions: bundle.extensions, renderers: bundle.renderers }, transforms: bundle.transforms,
  })
  assert.equal(expanded.html, plain)
})

test('a table of contents renders only at a toc directive', () => {
  assert.doesNotMatch(renderCarve('= One\n\n== Two\n', DEFAULT_EXTENSIONS), /<nav/)
  const html = renderCarve('::: toc\n:::\n\n= One\n\n== Two\n', DEFAULT_EXTENSIONS)
  assert.equal(html.match(/<nav/g)?.length, 1)
  assert.match(html, /href="#Two"/)
})

test('presentation settings disable groups and localize quotation glyphs', () => {
  const off = { ...DEFAULT_EXTENSIONS, disclosures: false, tabsAndCodeGroups: false, navigation: false, glossaryAndCitations: false, listTables: false }
  assert.doesNotMatch(renderCarve('::: details "More"\nBody\n:::\n', off), /<details>/)
  assert.doesNotMatch(renderCarve('::: toc\n:::\n\n= Intro\n', off), /<nav/)
  assert.match(renderCarve('= Intro\n', { ...off, headingNumbers: true }), /section-number/)
  assert.match(renderCarve('"Hello"\n', { ...off, quoteLocale: 'de' }), /„Hello“/)
})

test('Visual protected constructs use the configured extension renderer', () => {
  const source = '::: details "More"\nBody\n:::\n'
  assert.match(sourceToVisualDocument(source, DEFAULT_EXTENSIONS).html, /<details>/)
  assert.doesNotMatch(sourceToVisualDocument(source, { ...DEFAULT_EXTENSIONS, disclosures: false }).html, /<details>/)
})

test('switcher panels and Mermaid fences work after HTML is inserted', async () => {
  const window = new Window()
  installObsidianDom(window)
  const root = window.document.createElement('article')
  root.innerHTML = renderCarve(samples[3][1], DEFAULT_EXTENSIONS) + renderCarve(samples[10][1], DEFAULT_EXTENSIONS)
  decorateSwitchers(root)
  const panels = root.querySelectorAll('.tab-panel')
  assert.equal(panels.length, 2)
  assert.equal(panels[0].hidden, false)
  assert.equal(panels[1].hidden, true)
  const second = root.querySelectorAll('.tabs input')[1]
  second.checked = true
  second.dispatchEvent(new window.Event('change'))
  assert.equal(panels[0].hidden, true)
  assert.equal(panels[1].hidden, false)
  await decorateRich(root, { loadMathJax: async () => {}, renderMath: () => root, finishRenderMath: async () => {}, loadMermaid: async () => ({ render: async () => ({ svg: '<svg></svg>' }) }) })
  assert.ok(root.querySelector('.carve-mermaid svg'))
})

test('switcher controls are unique across notes and static output shows every panel', () => {
  const window = new Window()
  installObsidianDom(window)
  for (const [source, panelClass] of [[samples[3][1], 'tab-panel'], [samples[4][1], 'code-group-panel']]) {
    const first = window.document.createElement('article')
    const second = window.document.createElement('article')
    first.innerHTML = renderCarve(source, DEFAULT_EXTENSIONS)
    second.innerHTML = renderCarve(source, DEFAULT_EXTENSIONS)
    decorateSwitchers(first)
    decorateSwitchers(second)
    const firstInput = first.querySelector('input[type="radio"]')
    const secondInput = second.querySelector('input[type="radio"]')
    assert.notEqual(firstInput.id, secondInput.id)
    assert.notEqual(firstInput.name, secondInput.name)
    assert.equal(first.querySelector('label').htmlFor, firstInput.id)
    assert.equal(second.querySelector('label').htmlFor, secondInput.id)
    staticSwitchers(first)
    assert.equal(first.querySelectorAll('input[type="radio"]').length, 0)
    assert.equal(first.querySelectorAll(`.${panelClass} h3`).length, 2)
    assert.equal(first.querySelectorAll(`.${panelClass}[hidden]`).length, 0)
  }
})
