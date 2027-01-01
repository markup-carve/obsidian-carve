import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { render } from '@markup-carve/carve'
import { installObsidianDom } from './setup-dom.mjs'
import { CARVE_CLIPBOARD_TYPE, carveClipboardPaste, carveClipboardPayload, decidePasteText, pickPasteText, rebaseDirectives, writeCarveClipboard } from '../dist-test/clipboard.js'
import { importHtmlSource, pasteHtmlSource } from '../dist-test/html-import.js'
import { flattenDocument } from '../dist-test/flatten.js'
import { expandForPreview } from '../dist-test/includes.js'

function obsidianDomParser() { const window = new Window(); installObsidianDom(window); return window.DOMParser }

function vault(files) {
  const state = new Map(Object.entries(files))
  return {
    mtime: (path) => (state.has(path) ? 1 : null),
    read: async (path) => {
      if (!state.has(path)) throw new Error(`No such file: ${path}`)
      return state.get(path)
    },
  }
}

class FakeItem {
  constructor(items) { this.items = items; this.types = Object.keys(items) }
  async getType(type) {
    if (!(type in this.items)) throw new Error(`NotFoundError: ${type}`)
    return this.items[type]
  }
}

/**
 * The clipboard as Obsidian 1.13.7 measured it: an unprefixed custom type is
 * accepted by the constructor and refused asynchronously by `write`.
 */
function chromiumClipboard({ refuseWrite = false } = {}) {
  const board = {
    items: [],
    writes: [],
    texts: [],
    async write(items) {
      board.writes.push(items)
      await Promise.resolve()
      for (const item of items) {
        for (const type of item.types) {
          if (refuseWrite || (type !== 'text/plain' && !type.startsWith('web '))) throw new Error(`NotAllowedError: Type ${type} not supported on write`)
        }
      }
      board.items = items
    },
    async writeText(text) {
      board.texts.push(text)
      board.items = [new FakeItem({ 'text/plain': new Blob([text], { type: 'text/plain' }) })]
    },
    async read() { return board.items },
  }
  return board
}

const BOOK = {
  'book/root.crv': '# Root\n\n{{ sub/child.crv }}\n',
  'book/sub/child.crv': '## Child\n',
}

async function copyBook(clipboard, options = { rich: true, ClipboardItem: FakeItem }) {
  const gateway = vault(BOOK)
  const source = BOOK['book/root.crv']
  const flattened = await flattenDocument(source, { sourcePath: 'book/root.crv', gateway })
  const payload = carveClipboardPayload(source, 'book/root.crv', flattened.text)
  return { outcome: await writeCarveClipboard(clipboard, payload, options), flattened: flattened.text, gateway }
}

test('a relative directive is respelled from the vault root', () => {
  const { text, rebased } = rebaseDirectives('# Root\n\n{{ sub/child.crv }}\n', 'book/root.crv')
  assert.equal(text, '# Root\n\n{{ /book/sub/child.crv }}\n')
  assert.equal(rebased, 1)
})

test('rebasing keeps the section and options and normalizes dot segments', () => {
  const { text } = rebaseDirectives('{{ ../shared/part.crv #intro @shift:1 }}\n', 'book/sub/root.crv')
  assert.equal(text, '{{ /book/shared/part.crv #intro @shift:1 }}\n')
})

test('a path that needs quoting stays quoted', () => {
  const { text } = rebaseDirectives('{{ "my notes/a \\"b\\".crv" }}\n', 'book/root.crv')
  assert.equal(text, '{{ "/book/my notes/a \\"b\\".crv" }}\n')
})

test('root, escaping and non-live directives are left exactly as written', () => {
  const source = '{{ /already.crv }}\n\n{{ ../../out.crv }}\n\nWrite `{{ code.crv }}` here.\n'
  const { text, rebased } = rebaseDirectives(source, 'book/root.crv')
  assert.equal(text, source)
  assert.equal(rebased, 0)
})

test('the flattened document goes on text/plain and the Carve flavor carries the author document', async () => {
  const clipboard = chromiumClipboard()
  const { outcome, flattened } = await copyBook(clipboard)
  assert.equal(outcome, 'carve')
  const [item] = clipboard.items
  assert.deepEqual(item.types.sort(), ['text/plain', 'web text/x-carve'])
  const plain = await (await item.getType('text/plain')).text()
  assert.equal(plain, flattened)
  assert.doesNotMatch(plain, /\{\{/, 'a foreign editor must not receive directives')
  assert.equal(await (await item.getType(CARVE_CLIPBOARD_TYPE)).text(), '# Root\n\n{{ /book/sub/child.crv }}\n')
})

test('the Carve type is the ruled web custom format name', () => {
  assert.equal(CARVE_CLIPBOARD_TYPE, 'web text/x-carve')
})

test('a write refused after construction falls back to the flattened text', async () => {
  const clipboard = chromiumClipboard({ refuseWrite: true })
  const { outcome, flattened } = await copyBook(clipboard)
  assert.equal(outcome, 'plain')
  assert.deepEqual(clipboard.texts, [flattened])
})

test('mobile writes the flattened text without attempting the Carve flavor', async () => {
  const clipboard = chromiumClipboard()
  const { outcome, flattened } = await copyBook(clipboard, { rich: false, ClipboardItem: FakeItem })
  assert.equal(outcome, 'plain')
  assert.equal(clipboard.writes.length, 0)
  assert.deepEqual(clipboard.texts, [flattened])
})

test('a clipboard that refuses both writes surfaces the failure', async () => {
  const clipboard = chromiumClipboard({ refuseWrite: true })
  clipboard.writeText = async () => { await Promise.resolve(); throw new Error('NotAllowedError') }
  await assert.rejects(copyBook(clipboard), /NotAllowedError/)
})

test('a paste into another folder still includes the same file', async () => {
  const clipboard = chromiumClipboard()
  const { flattened, gateway } = await copyBook(clipboard)
  const pasted = await pickPasteText(await clipboard.read(), flattened)
  const expansion = await expandForPreview(pasted, { sourcePath: 'notes/scratch.crv', gateway })
  assert.deepEqual(expansion.diagnostics, [])
  assert.deepEqual(expansion.resolvedPaths, ['book/sub/child.crv'])
})

test('a Carve flavor whose plain half is not the pasted text is ignored', async () => {
  const item = new FakeItem({
    'text/plain': new Blob(['other'], { type: 'text/plain' }),
    [CARVE_CLIPBOARD_TYPE]: new Blob(['{{ /x.crv }}'], { type: CARVE_CLIPBOARD_TYPE }),
  })
  assert.equal(await pickPasteText([item], 'pasted'), 'pasted')
})

test('Windows line breaks on the plain half still match', async () => {
  const item = new FakeItem({
    'text/plain': new Blob(['a\r\nb'], { type: 'text/plain' }),
    [CARVE_CLIPBOARD_TYPE]: new Blob(['carve'], { type: CARVE_CLIPBOARD_TYPE }),
  })
  assert.equal(await pickPasteText([item], 'a\nb'), 'carve')
})

async function editorPaste(clipboard, plain, html) {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement', 'DOMParser']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  try {
    const { EditorView } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc: '', extensions: [carveClipboardPaste(() => clipboard)] }) })
    const data = new window.DataTransfer()
    if (plain !== null) data.setData('text/plain', plain)
    if (html) data.setData('text/html', html)
    view.contentDOM.dispatchEvent(new window.ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    for (let i = 0; i < 20 && view.state.doc.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    const doc = view.state.doc.toString()
    view.destroy()
    return doc
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
    await window.happyDOM.close()
  }
}

test('pasting into the source editor inserts the Carve flavor', async () => {
  const clipboard = chromiumClipboard()
  const { flattened } = await copyBook(clipboard)
  assert.equal(await editorPaste(clipboard, flattened), '# Root\n\n{{ /book/sub/child.crv }}\n')
})

test('pasting plain text from elsewhere inserts that text', async () => {
  const clipboard = chromiumClipboard()
  await clipboard.writeText('from a browser')
  assert.equal(await editorPaste(clipboard, 'from a browser'), 'from a browser')
})

test('an empty flattened document still pastes its Carve flavor', async () => {
  const clipboard = chromiumClipboard()
  await writeCarveClipboard(clipboard, { plain: '', carve: '{{ /empty.crv }}\n' }, { rich: true, ClipboardItem: FakeItem })
  assert.equal(await editorPaste(clipboard, ''), '{{ /empty.crv }}\n')
})

test('rich HTML imports common Carve structures', () => {
  const saved = globalThis.DOMParser
  globalThis.DOMParser = obsidianDomParser()
  try {
    assert.match(pasteHtmlSource('<p><a href="https://example.com">link</a></p>', 'link'), /https:\/\/example.com/)
    assert.match(pasteHtmlSource('<ul><li>one</li><li>two</li></ul>', 'one\ntwo'), /[-*] one/)
    assert.match(pasteHtmlSource('<p><em>word</em></p>', 'word'), /\/word\//)
    assert.match(pasteHtmlSource('<h2>Title</h2>', 'Title'), /== Title/)
    assert.match(pasteHtmlSource('<table><tr><th>A</th></tr><tr><td>B</td></tr></table>', 'A\nB'), /\|.*A.*\|/)
    assert.equal(pasteHtmlSource('<pre><code>let x = 1</code></pre>', 'let x = 1'), 'let x = 1')
    assert.equal(pasteHtmlSource('<span>let x = 1</span>', 'let x = 1'), 'let x = 1\n')
    assert.equal(pasteHtmlSource('', 'plain'), 'plain')
    globalThis.DOMParser = class { parseFromString() { throw new Error('invalid') } }
    assert.equal(pasteHtmlSource('<p>broken</p>', 'plain'), 'plain')
  } finally { globalThis.DOMParser = saved }
})

test('a table whose first column has no width imports without a widths line', () => {
  const html = '<table><colgroup><col><col style="width:30%"></colgroup><tr><td>a</td><td>b</td></tr></table>'
  const { source, diagnostics } = importHtmlSource(html)
  assert.doesNotMatch(source, /\{widths=/)
  assert.ok(source.startsWith('| a | b |'), source)
  assert.deepEqual(diagnostics.map(({ code, path }) => [code, path]), [['field-unspellable', '/children/0/columns']])
  const saved = globalThis.DOMParser
  globalThis.DOMParser = obsidianDomParser()
  try {
    assert.equal(pasteHtmlSource(html, 'a\tb'), source)
  } finally { globalThis.DOMParser = saved }
})

test('HTML formatting is retained when its text matches the plain clipboard flavor', () => {
  const saved = globalThis.DOMParser
  globalThis.DOMParser = obsidianDomParser()
  try {
    assert.equal(pasteHtmlSource('<sup>2</sup>', '2'), '{^2^}\n')
    assert.equal(pasteHtmlSource('<sub>2</sub>', '2'), '{,2,}\n')
    assert.equal(pasteHtmlSource('<mark>x</mark>', 'x'), '{=x=}\n')
    assert.equal(pasteHtmlSource('<hr>', ''), '***\n')
    assert.equal(pasteHtmlSource('<abbr title="Hypertext">HTML</abbr>', 'HTML'), '[HTML]{abbr=Hypertext}\n')
    assert.equal(pasteHtmlSource('<q>x</q>', 'x'), 'x\n')
    assert.equal(pasteHtmlSource('<dl><dt>A</dt><dd>B</dd></dl>', 'A B'), ':: A\n: B\n')
  } finally { globalThis.DOMParser = saved }
})

test('wrapped code-only HTML pastes as plain text', () => {
  const saved = globalThis.DOMParser
  globalThis.DOMParser = obsidianDomParser()
  try {
    assert.equal(pasteHtmlSource('<div><pre><code>let x = 1</code></pre></div>', 'let x = 1'), 'let x = 1')
    assert.equal(pasteHtmlSource('<div style="font-family: Consolas, monospace"><div><span>let x = 1</span></div></div>', 'let x = 1'), 'let x = 1')
    assert.equal(pasteHtmlSource('<div><pre><code>{{ page.crv }}</code></pre></div>', '{{ page.crv }}'), '{{ page.crv }}')
  } finally { globalThis.DOMParser = saved }
})

test('neutral HTML escapes Carve syntax and imports styled spans', () => {
  const saved = globalThis.DOMParser
  globalThis.DOMParser = obsidianDomParser()
  try {
    assert.equal(pasteHtmlSource('<p>{{ page.crv }}</p>', '{{ page.crv }}'), '\\{{ page.crv }}\n')
    assert.equal(pasteHtmlSource('<p><span style="font-weight:700">bold</span> <span style="font-style:italic">italic</span> <span style="text-decoration:line-through">gone</span></p>', 'bold italic gone'), '*bold* /italic/ {-gone-}\n')
  } finally { globalThis.DOMParser = saved }
})

test('inline code in paragraphs and headings uses the HTML importer', () => {
  const saved = globalThis.DOMParser
  globalThis.DOMParser = new Window().DOMParser
  try {
    assert.equal(pasteHtmlSource('<p><code>x</code></p>', 'x'), '`x`\n')
    assert.equal(pasteHtmlSource('<h2><code>API</code></h2>', 'API'), '== `API`\n')
  } finally { globalThis.DOMParser = saved }
})

test('paste decision keeps Carve priority and honors setting and plain paste', () => {
  assert.equal(decidePasteText('plain', '<h1>Rich</h1>', 'carve', true, false), 'carve')
  assert.equal(decidePasteText('plain', '<h1>Rich</h1>', 'plain', true, false), 'plain')
  assert.equal(decidePasteText('plain', '<h1>Rich</h1>', null, false, false), 'plain')
  assert.equal(decidePasteText('plain', '<h1>Rich</h1>', 'carve', true, true), 'plain')
})

test('a browser copy loses its computed styles and keeps its formatting', () => {
  globalThis.DOMParser = obsidianDomParser()
  const style = 'style="color: rgb(31, 35, 40); font-family: Arial; font-weight: 400; white-space: normal;"'
  const paste = html => pasteHtmlSource(html, 'plain').trim()
  assert.equal(paste(`<meta charset='utf-8'><span ${style}>only a few words</span>`), 'only a few words')
  assert.equal(paste(`<p ${style}>Some <strong ${style}>bold</strong>, <a href="https://example.com/" ${style}>link</a></p><ul ${style}><li>one</li></ul>`),
    'Some *bold*, [link](https://example.com/)\n\n- one')
  assert.equal(paste(`<table ${style}><caption ${style}>Cap</caption><tr><th style="color: red; text-align: right;">A</th></tr><tr><td ${style}>1</td></tr></table>`),
    '|={>} A |\n| 1 |\n^ Cap')
  assert.equal(paste('<pre>a<br title="x > y">b</pre><p>text</p>'), '```\na\nb\n```\n\ntext')
})

test('a table copied from Chrome keeps the percent widths of its columns', () => {
  globalThis.DOMParser = obsidianDomParser()
  // Chrome writes the width that each column had on the page, for a <col span> the sum of its columns.
  const paste = (columns, cells, table = '') => pasteHtmlSource(`<table style="white-space: normal; ${table}"><colgroup>${columns}</colgroup><tbody><tr>${'<td>a</td>'.repeat(cells)}</tr></tbody></table>`, 'plain').split('\n')[0]
  const pixels = (...widths) => widths.map(width => `<col style="width: ${width}px;">`).join('')
  assert.equal(paste(pixels(415.797, 178.203), 2, 'width: 600px;'), '{widths=70,30}')
  assert.equal(paste(pixels(29.5625, 12.6719), 2), '{widths=70,30}')
  assert.equal(paste(pixels(86.75, 607.25), 2), '{widths=12.5,87.5}')
  assert.equal(paste(pixels(197.656, 197.656, 197.688), 3), '{widths=33.3,33.3,33.3}')
  assert.equal(paste('<col span="2" style="width: 357.188px;"><col style="width: 236.812px;">', 3), '{widths=30.1,30.1,39.8}')
  assert.equal(paste('<col style="width: 70%"><col style="width: 30%">', 2), '{widths=70,30}')
  assert.equal(paste('<col width="70%"><col width="30%">', 2), '{widths=70,30}')
  // A share needs the width of every column.
  assert.equal(paste('<col style="width: 415.797px;"><col>', 2), '| a | a |')
  assert.equal(paste('<col style="min-width: 70px;"><col style="min-width: 30px;">', 2), '| a | a |')
  assert.equal(paste('<col><col>', 2), '| a | a |')
  assert.equal(paste('<col span="2" width="30%"><col width="40%">', 3), '{widths=30,30,40}')
  assert.equal(paste(pixels(200), 3), '| a | a | a |', 'a column without a <col>')
  const merged = rows => pasteHtmlSource(`<table><colgroup>${pixels(100, 300)}</colgroup><tbody>${rows}</tbody></table>`, 'plain').split('\n')[0]
  assert.equal(merged('<tr><td colspan="2">a</td></tr><tr><td>b</td><td>c</td></tr>'), '{widths=25,75}')
  assert.equal(merged('<tr><td rowspan="2">a</td><td>b</td></tr><tr><td>c</td></tr>'), '{widths=25,75}')
  assert.doesNotMatch(merged('<tr><td rowspan="00">a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>'), /widths/)
  assert.doesNotMatch(merged('<tr><td rowspan="2">a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>'), /widths/)
  assert.equal(paste('<col span="3" width="33.34%">', 3), '{widths=33.3,33.3,33.3}')
  assert.equal(paste('<col width="40%"><col width="60%"><col width="100%">', 2), '{widths=40,60}')
  assert.equal(paste(pixels(100, 300, 400), 2), '{widths=25,75}')
  assert.equal(paste('<col width="50%"><col width="50.001%">', 2), '{widths=50,50}')
  const exact = [...Array(48).fill('2.04'), '2.08']
  assert.equal(paste(exact.map(width => `<col width="${width}%">`).join(''), 49), `{widths=${exact}}`)
  assert.equal(paste(pixels(1500, 1, 1, 1, 1, 1, 1, 1), 8), '{widths=99.3,0.1,0.1,0.1,0.1,0.1,0.1,0.1}')
  for (const count of [48, 64]) {
    const shares = paste(pixels(...Array(count).fill(20)), count).slice('{widths='.length, -1).split(',').map(Number)
    assert.equal(shares.length, count)
    assert.ok(Math.max(...shares) - Math.min(...shares) < 0.11, `${count} equal columns: ${shares}`)
    assert.equal(Math.round(shares.reduce((a, b) => a + b) * 10), 1000)
  }
})

test('a paragraph of only inline code copied from Chrome keeps its code mark', () => {
  globalThis.DOMParser = obsidianDomParser()
  const span = (text, style = 'font-family: monospace; font-weight: 400; white-space: normal;') => `<span style="color: rgb(0, 0, 0); ${style} display: inline !important; float: none;">${text}</span>`
  const paste = html => pasteHtmlSource(`<meta charset='utf-8'>${html}`, 'plain')
  assert.equal(paste(span('x = 1')), '`x = 1`\n')
  assert.equal(paste(span('a*b*', 'font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: break-spaces;')), '`a*b*`\n')
  assert.equal(paste(span('x', 'font-family: monospace; font-weight: 700;')), '*`x`*\n')
  assert.equal(paste(span('x') + span(' y')), '`x y`\n', 'code with coloured parts')
  assert.equal(paste(span('let') + ' ' + span('x')), '`let x`\n', 'a space between coloured parts')
  const bold = span('x', 'font-family: monospace; font-weight: 700;')
  assert.equal(paste(span('a') + ' ' + span('b', 'font-family: monospace; font-weight: 700 !important;')), '`a` *`b`*\n')
  assert.equal(paste(bold + span('y')), '*`x`*`y`\n', 'parts with their own marks')
  assert.equal(paste(bold + ' ' + span('y', 'font-family: monospace;') + span('z')), '*`x`* `yz`\n')
  assert.equal(paste(span('words', 'font-family: Arial; white-space: normal;')), 'words\n')
  assert.equal(paste(span('let x', 'font-family: monospace; white-space: pre;')), 'let x\n', 'part of a code block')
  assert.equal(paste(`${span('x')} and ${span('y')}`), 'x and y\n')
})

test('a line break inside code is a space and keeps the code mark', () => {
  globalThis.DOMParser = obsidianDomParser()
  const paste = html => pasteHtmlSource(html, 'plain')
  assert.equal(paste('<code>a<br>b</code>'), '`a b`\n')
  assert.equal(paste('<p>x <code>a<br>b<br><br>c</code> y</p>'), 'x `a b  c` y\n')
  assert.equal(paste('<ul><li><strong><code><span>a</span><br><span>b</span></code></strong></li></ul>'), '- *`a b`*\n')
  assert.equal(paste('<table><tr><td><code>a<br>b</code></td></tr></table>'), '| `a b` |\n')
  assert.equal(paste('<p><code>a</code><br><code>b</code></p>'), '`a`\\\n`b`\n', 'a break between two codes')
  assert.equal(paste('<pre><code>a<br>b</code></pre><p>x</p>'), '```\na\nb\n```\n\nx\n', 'a code block keeps its lines')
  // As Chrome copies it, without the <code>.
  const span = (text, style = '') => `<span style="font-family: monospace; white-space: normal; ${style}">${text}</span>`
  assert.equal(paste(`${span('a')}<br style="font-family: monospace;">${span('b')}`), '`a b`\n')
  assert.match(paste(`<br>${span('x')}<br>`), /^\\\n`x`\n$/, 'a break in front stays')
  assert.equal(paste(span('a<br>b')), '`a b`\n')
  assert.equal(paste(`${span('a')}<br class="Apple-interchange-newline">`), '`a`\n')
  assert.equal(paste(`${span('a', 'font-weight: 700;')}<br>${span('b')}`), '*`a`* `b`\n')
  assert.equal(paste(`${span('a')}<br><span style="font-family: Arial">b</span>`), 'a\\\nb\n', 'text below is no code')
})

test('a footnote reference that the browser copied with its full URL keeps its note', () => {
  globalThis.DOMParser = obsidianDomParser()
  const paste = html => pasteHtmlSource(html, 'plain')
  const copied = html => html.replaceAll('href="#', 'href="https://example.com/a#')
  for (const source of ['See[^1].\n\n[^1]: Note *x*\n', 'One[^a], two[^b], one again[^a].\n\n[^a]: A\n\n[^b]: B\n']) {
    assert.equal(paste(copied(render(source))), importHtmlSource(render(source)).source)
  }
  const section = (id, back) => `<section class="footnotes" data-footnotes role="doc-endnotes"><ol><li id="${id}"><p>Note <a href="${back}" data-footnote-backref class="footnote-back" role="doc-backlink">↩</a></p></li></ol></section>`
  assert.match(paste(copied(`<p>See<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref aria-describedby="footnote-label">1</a></sup>.</p>${section('user-content-fn-1', '#user-content-fnref-1')}`)),
    /^See\[\^1\]\.\n\n\[\^1\]: Note\n$/)
  assert.equal(paste(copied(`<p>See<a href="#fn1" role="doc-noteref" aria-describedby="label fn1 hint">1</a>, <span id="hint">a PDF</span>.</p><h2 id="label">Footnotes</h2>${section('fn1', '#fnref1')}`)),
    'See[^1]{aria-describedby=hint}, [a PDF]{#hint}.\n\n{#label}\n== Footnotes\n\n[^1]: Note\n')
  assert.match(paste(copied(`<p>See<a href="#fn1" role="doc-noteref" aria-describedby="hint">1</a>.</p>${section('fn1', '#fnref1').replace('Note ', '<span id="hint">Note</span> ')}`)),
    /^See\[\^1\]\{aria-describedby=hint\}\.\n\n\[\^1\]: \[Note\]\{#hint\}/)
  assert.match(paste(copied(`<p>See<a href="#fn1" class="footnote-ref" id="fnref1" role="doc-noteref"><sup>1</sup></a>.</p>${section('fn1', '#fnref1')}`)),
    /^See\[\^1\].*\.\n\n\[\^1\]: Note\n$/)
  assert.match(paste(copied(`<p>See<a href="#fn1" class="footnote-ref">1</a>.</p>${section('fn1', '#fnref1')}`)), /^See\[\^1\].*\.\n\n\[\^1\]: Note\n$/)
  assert.match(paste(copied(`<p>See<a href="#fn-%C3%A9" role="doc-noteref">1</a>.</p>${section('fn-é', '#fnref1')}`)), /^See\[\^([^\]]+)\]\.\n\n\[\^\1\]: Note\n$/)
  assert.equal(paste('<p>See<a href="https://example.com/a#%E9" role="doc-noteref">1</a>.</p>'), 'See[1](https://example.com/a#%E9).\n')
})

test('a footnote reference copied without its note becomes a link', () => {
  globalThis.DOMParser = obsidianDomParser()
  for (const mark of ['role="doc-noteref"', 'class="footnote-ref"']) {
    assert.match(pasteHtmlSource(`<p>See<a href="https://example.com/a#fn1" ${mark}>1</a>.</p><div class="footnotes"><ol><li id="fn1"><p>Note</p></li></ol></div>`, 'plain'),
      /^See\[1\]\(https:\/\/example\.com\/a#fn1\)\.\n[^]*Note/)
  }
  for (const mark of ['role="doc-noteref"', 'data-footnote-ref', 'class="footnote-ref"']) {
    assert.equal(pasteHtmlSource(`<p>See<a href="https://example.com/a#fn1" ${mark} aria-describedby="footnote-label">1</a>.</p>`, 'plain'), 'See[1](https://example.com/a#fn1).\n')
  }
  assert.equal(pasteHtmlSource('<p>See<a id="fnref1" href="https://example.com/a#fn1" role="doc-noteref"><sup>1</sup></a>.</p>', 'plain'),
    'See[{^1^}](https://example.com/a#fn1){#fnref1}.\n')
})

test('cleaning a copy keeps what the importer reads from styles and roles', () => {
  globalThis.DOMParser = obsidianDomParser()
  for (const source of ['See[^1].\n\n[^1]: Note\n', '{widths=70,30 aligns=right valigns=bottom}\n| a | b |\n', '{align=center}\ntext\n']) {
    const html = render(source)
    assert.equal(pasteHtmlSource(html, 'plain'), importHtmlSource(html).source)
  }
  assert.equal(pasteHtmlSource('<p><a href="#here">go</a> <span id="here" style="text-decoration:underline">home</span></p>', 'plain'),
    '[go](#here) {_[home]{#here}_}\n')
  assert.match(pasteHtmlSource('<table><tr><td style="text-align: left; text-align: right;">1</td></tr></table>', '1'), /aligns=right/)
})

test('a Google Docs copy keeps only its real formatting', () => {
  globalThis.DOMParser = obsidianDomParser()
  const html = '<b style="font-weight:normal;" id="docs-internal-guid-1a"><h1 dir="ltr"><span style="font-weight:400">Title</span></h1>' +
    '<p dir="ltr"><span style="font-weight:400">Plain </span><span style="font-weight:700">bold</span><span style="font-weight:700"> </span>' +
    '<span style="text-decoration:underline">under</span> <a href="/u"><span style="text-decoration:underline">link</span></a></p>' +
    '<ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>item</span></p></li></ul></b><br>'
  assert.equal(pasteHtmlSource(html, 'plain').trim(), '= Title\n\nPlain *bold* {_under_} [link](/u)\n\n- item')
})

test('an HTML-only clipboard pastes converted Carve', async () => {
  assert.equal((await editorPaste(undefined, null, '<p><strong>Bold</strong> text</p>')).trim(), '*Bold* text')
})
