import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { render } from '@markup-carve/carve'
import { installObsidianDom } from './setup-dom.mjs'
import { addCopyButtons, decorateRich, decorateCallouts, renderPropertyValue } from '../dist-test/reading-decorate.js'

function article(html) { const window = new Window(); installObsidianDom(window); const root = window.document.createElement('article'); root.innerHTML = html; return root }

test('math and Mermaid render across the article before code highlighting', async () => {
  const root = article('<span class="math inline" role="math">\\(x+1\\)</span><span class="math display" role="math">\\[y\\]</span><pre><code class="language-mermaid">graph TD; A to B</code></pre>')
  const calls = []
  await decorateRich(root, {
    loadMathJax: async () => { calls.push('load') },
    renderMath: (tex, display) => { calls.push([tex, display]); const el = root.ownerDocument.createElement('span'); el.textContent = tex; return el },
    finishRenderMath: async () => { calls.push('finish') },
    loadMermaid: async () => ({ render: async (id, source) => { calls.push(source); return { svg: '<svg></svg>' } } }),
  })
  assert.deepEqual(calls, ['load', ['x+1', false], ['y', true], 'finish', 'graph TD; A to B'])
  assert.equal(root.querySelectorAll('svg').length, 1)
  assert.equal(root.querySelector('code.language-mermaid'), null)
})

test('Visual scoping, Mermaid errors, and stale renders', async () => {
  const root = article('<span class="math" role="math">\\(outside\\)</span><carve-opaque><span class="math" role="math">\\(inside\\)</span><pre><code class="language-mermaid">bad</code></pre></carve-opaque>')
  const calls = []
  const renderers = { loadMathJax: async () => {}, renderMath: (tex) => { calls.push(tex); return root.ownerDocument.createElement('span') }, finishRenderMath: async () => {}, loadMermaid: async () => ({ render: async () => { throw Error('bad diagram') } }) }
  await decorateRich(root, renderers, 'carve-opaque ')
  assert.deepEqual(calls, ['inside'])
  assert.equal(root.querySelectorAll('.math').length, 1)
  assert.match(root.querySelector('pre').title, /bad diagram/)
  const stale = article('<pre><code class="language-mermaid">x</code></pre>')
  await decorateRich(stale, renderers, '', () => false)
  assert.ok(stale.querySelector('code.language-mermaid'))
})

test('engine callouts get Obsidian structure and preserve authored titles', () => {
  const root = article(render('::: warning\nCareful\n:::\n\n::: tip\nTry this\n:::\n\n::: note "My title"\nBody\n:::'))
  const icons = []
  decorateCallouts(root, (el, name) => { icons.push(name); el.textContent = name })
  assert.deepEqual(icons, ['alert-triangle', 'flame', 'pencil'])
  const callouts = root.querySelectorAll('aside.callout')
  assert.equal(callouts.length, 3)
  assert.equal(callouts[0].dataset.callout, 'warning')
  assert.equal(callouts[0].querySelector('.callout-title-inner').textContent, 'Warning')
  assert.equal(callouts[0].querySelector('.callout-content').textContent.trim(), 'Careful')
  assert.equal(callouts[2].querySelector('.callout-title-inner').textContent, 'My title')
  assert.equal(callouts[2].getAttribute('aria-labelledby'), 'adm-1')
  decorateCallouts(root, () => { throw Error('called twice') })
})

test('property arrays use pills, tags gain hashes, and objects stay compact', () => {
  const root = article('<dl></dl>')
  for (const [key, value] of [['tags', ['carve', '#e2e']], ['items', [1, true]], ['config', { a: 1 }], ['name', 'Example']]) {
    const dd = root.ownerDocument.createElement('dd'); root.append(dd); renderPropertyValue(dd, key, value)
  }
  assert.deepEqual([...root.querySelectorAll('.carve-property-pill')].map((el) => el.textContent), ['#carve', '#e2e', '1', 'true'])
  assert.equal(root.querySelectorAll('dd')[2].textContent, '{"a":1}')
  assert.equal(root.querySelectorAll('dd')[3].textContent, 'Example')
})

test('author classes named math or admonition are left alone', async () => {
  const root = article(render('[Open file](note.crv){.math} and [inline]{.admonition} and $`x`'))
  const calls = []
  await decorateRich(root, { loadMathJax: async () => {}, renderMath: (tex) => { calls.push(tex); return root.ownerDocument.createElement('span') }, finishRenderMath: async () => {}, loadMermaid: async () => ({ render: async () => ({ svg: '' }) }) })
  assert.deepEqual(calls, ['x'])
  assert.ok(root.querySelector('a[href]'))
  decorateCallouts(root, () => {})
  assert.equal(root.querySelector('.callout-title'), null)
})

test('a Mermaid fence written with capitals still renders', async () => {
  const root = article(render('``` Mermaid\ngraph TD; A-->B\n```'))
  const sources = []
  await decorateRich(root, { loadMathJax: async () => {}, renderMath: () => root.ownerDocument.createElement('span'), finishRenderMath: async () => {}, loadMermaid: async () => ({ render: async (id, source) => { sources.push(source.trim()); return { svg: '<svg></svg>' } } }) })
  assert.deepEqual(sources, ['graph TD; A-->B'])
  assert.equal(root.querySelectorAll('svg').length, 1)
})

test('a MathJax load failure still lets Mermaid render', async () => {
  const root = article(render('$`x`\n\n``` mermaid\ngraph TD; A-->B\n```'))
  await decorateRich(root, { loadMathJax: async () => { throw Error('no MathJax') }, renderMath: () => { throw Error('unreachable') }, finishRenderMath: async () => {}, loadMermaid: async () => ({ render: async () => ({ svg: '<svg></svg>' }) }) })
  assert.match(root.querySelector('.math').title, /no MathJax/)
  assert.equal(root.querySelectorAll('svg').length, 1)
})

test('code blocks get one copy button that copies the code text', async () => {
  const root = article('<pre><code class="language-js">const a = 1</code></pre><pre>plain</pre>')
  const written = []; const icons = []
  const setIcon = (el, name) => { icons.push(name); el.dataset.icon = name }
  addCopyButtons(root, setIcon, async (text) => { written.push(text) })
  addCopyButtons(root, setIcon, async () => {})
  const buttons = root.querySelectorAll('.copy-code-button')
  assert.equal(buttons.length, 1)
  buttons[0].click()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(written, ['const a = 1'])
  assert.equal(buttons[0].dataset.icon, 'check')
})

test('slide Mermaid removes its inline width cap after render', async () => {
  const root = article('<pre><code class="language-mermaid">graph TD; A-->B</code></pre>')
  const present = root.ownerDocument.createElement('div')
  present.className = 'carve-present'
  present.append(root)
  const renderers = { loadMathJax: async () => {}, renderMath: () => root, finishRenderMath: async () => {}, loadMermaid: async () => ({ render: async () => ({ svg: '<svg style="max-width: 470px; background: red"></svg>' }) }) }
  await decorateRich(root, renderers)
  assert.equal(root.querySelector('svg').style.maxWidth, '')
  assert.equal(root.querySelector('svg').style.background, 'red')
  const reading = article('<pre><code class="language-mermaid">graph TD; A-->B</code></pre>')
  await decorateRich(reading, renderers)
  assert.equal(reading.querySelector('svg').style.maxWidth, '470px')
})
