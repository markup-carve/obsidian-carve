import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
import { render as carveToHtml } from '@markup-carve/carve'
import { mappedNodes } from '../dist-test/engine.js'
import { LIVE_PREVIEW_IDLE_MS, LIVE_PREVIEW_MAX_SOURCE_LENGTH, LIVE_PREVIEW_WINDOW_MARGIN, LIVE_PREVIEW_WINDOW_THRESHOLD, createCarveLivePreview, livePresentations, liveTableWidthCacheMisses, livePreviewWindow, nodesInRanges, livePreviewDelay, liveTaskMarkers, taskBackspaceEdit, taskCaretTarget, taskToggle, refreshWikiLinks } from '../dist-test/live-preview.js'

test('typed ### heading becomes an H3 presentation outside the cursor', () => {
  assert.deepEqual(livePresentations('### Human heading', [{ from: 17, to: 17 }]), [
    { kind: 'heading', from: 0, to: 17, level: 3 },
    { kind: 'hide', from: 0, to: 4 },
  ])
})

test('heading marker is revealed under the cursor but the heading keeps its size', () => {
  assert.deepEqual(livePresentations('### Human heading', [{ from: 6, to: 6 }]), [
    { kind: 'heading', from: 0, to: 17, level: 3 },
  ])
  assert.deepEqual(livePresentations('### Human heading', [{ from: 0, to: 0 }]), [
    { kind: 'heading', from: 0, to: 17, level: 3 },
  ])
})

test('list items and table rows keep their line styling under the cursor', () => {
  assert.deepEqual(livePresentations('- item', [{ from: 4, to: 4 }]), [
    { kind: 'line', at: 0, className: 'carve-live-list-item' },
  ])
  const table = livePresentations('|= A |= B |\n| x | y |', [{ from: 14, to: 14 }])
  assert.equal(table.filter((item) => item.kind === 'line' && item.className === 'carve-live-table-row').length, 2)
  assert.equal(table.filter((item) => item.kind === 'mark' && item.className === 'carve-live-table-cell').length, 0)
})

test('a continued table cell hides the wrap and pipe markers on each source line', () => {
  const source = '|= A |= B |\n| *x* | [l](u) |\n+ `y` | second |\n'
  const shown = livePresentations(source, [])
  assert.equal(shown.filter((item) => item.kind === 'line' && item.className === 'carve-live-table-row').length, 3)
  assert.ok(shown.some((item) => item.kind === 'hide' && source.slice(item.from, item.to).includes('+')))
  assert.ok(shown.some((item) => item.kind === 'mark' && source.slice(item.from, item.to) === 'second'))
  assert.ok(shown.some((item) => item.kind === 'mark' && source.slice(item.from, item.to) === '`y`'))
})

test('an empty continuation cell keeps the next cell in its header column', () => {
  const source = '|= A |= Very long header |\n| | foo |\n+ | bar |'
  const shown = livePresentations(source, [])
  const fooEnd = source.indexOf('foo') + 3
  assert.ok(shown.some((item) => item.kind === 'widget' && item.className === 'carve-live-table-pad' && item.at === fooEnd && item.style === 'width: 13ch'))
  assert.ok(shown.some((item) => item.kind === 'widget' && item.className === 'carve-live-table-gap' && item.at === source.indexOf('| |') + 1))
})

test('fenced blocks and table widgets keep their line styling in the editor', async () => {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement', 'createEl', 'createDiv', 'createSpan', 'activeDocument', 'activeWindow']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  installObsidianDom(window)
  try {
    const { EditorView } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    const doc = 'start\n\n```js\ncode\n```\n\n::: note\nbody\n:::\n\n|= Owner |= Status |\n| :wiki[Lena Hoffmann] X | Done |\n| :wiki[Ravi Patel] | On track |'
    const view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: 0 }, extensions: [createCarveLivePreview()] }) })
    await new Promise((resolve) => setTimeout(resolve, LIVE_PREVIEW_IDLE_MS + 40))
    assert.match(parent.textContent, /code/)
    assert.match(parent.textContent, /body/)
    assert.equal(parent.querySelectorAll('.cm-line.carve-live-code-block').length, 3)
    assert.equal(parent.querySelectorAll('.cm-line.carve-live-code-fence').length, 2)
    assert.equal(parent.querySelector('.carve-live-code-language')?.textContent, 'js')
    assert.deepEqual([...parent.querySelectorAll('.carve-live-wikilink')].map((cell) => cell.getAttribute('style')), [null, null])
    assert.ok(parent.querySelectorAll('.carve-live-table-pad').length > 0)
    assert.equal(parent.querySelectorAll('[style*="min-width"]').length, 0)
    view.destroy()
  } finally {
    for (const name of Object.keys(saved)) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name])
      else delete globalThis[name]
    }
  }
})

test('a line break typed inside a hidden marker does not break the editor', async () => {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement', 'createEl', 'createDiv', 'createSpan', 'activeDocument', 'activeWindow']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  const errors = []
  const consoleError = console.error
  console.error = (...args) => { errors.push(args.map(String).join(' ')) }
  installObsidianDom(window)
  try {
    const { EditorView } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    const doc = 'end\n\n=== Heading\n'
    const view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: 0 }, extensions: [createCarveLivePreview()] }) })
    await new Promise((resolve) => setTimeout(resolve, LIVE_PREVIEW_IDLE_MS + 40))
    // `=== ` is hidden while the caret is elsewhere; a break lands inside it.
    view.dispatch({ changes: { from: doc.indexOf('===') + 1, insert: '\n' } })
    view.dispatch({ changes: { from: 0, insert: 'typed ' } })
    assert.deepEqual(errors, [])
    assert.match(view.state.doc.toString(), /^typed end/)
    view.destroy()
  } finally {
    console.error = consoleError
    for (const name of Object.keys(saved)) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name])
      else delete globalThis[name]
    }
  }
})

test('inline markers hide and semantic styling remains', () => {
  assert.deepEqual(livePresentations('A *strong* choice', [{ from: 17, to: 17 }]), [
    { kind: 'hide', from: 2, to: 3 },
    { kind: 'mark', from: 3, to: 9, className: 'carve-live-strong' },
    { kind: 'hide', from: 9, to: 10 },
  ])
})

test('Unicode before markup still maps to CodeMirror UTF-16 offsets', () => {
  assert.deepEqual(livePresentations('😀 /human/', [{ from: 10, to: 10 }]), [
    { kind: 'hide', from: 3, to: 4 },
    { kind: 'mark', from: 4, to: 9, className: 'carve-live-emphasis' },
    { kind: 'hide', from: 9, to: 10 },
  ])
})

test('list and task syntax becomes visible semantic markers', () => {
  assert.deepEqual(livePresentations('- item', [{ from: 6, to: 6 }]).slice(1), [
    { kind: 'widget', at: 0, label: '•', className: 'carve-live-list-marker' },
    { kind: 'hide', from: 0, to: 2 },
  ])
  assert.deepEqual(livePresentations('- [x] done', [{ from: 10, to: 10 }]).slice(1), [
    { kind: 'task', at: 0, state: 'x' },
    { kind: 'hide', from: 0, to: 6 },
    { kind: 'mark', from: 6, to: 10, className: 'carve-live-task-done' },
  ])
  assert.deepEqual(livePresentations('- [ ] open', [{ from: 10, to: 10 }]).slice(1), [
    { kind: 'task', at: 0, state: ' ' },
    { kind: 'hide', from: 0, to: 6 },
  ])
  assert.deepEqual(livePresentations('- [-] dropped', [{ from: 13, to: 13 }]).slice(1), [
    { kind: 'task', at: 0, state: '-' },
    { kind: 'hide', from: 0, to: 6 },
    { kind: 'mark', from: 6, to: 13, className: 'carve-live-task-cancelled' },
  ])
  assert.deepEqual(livePresentations('- [>] later', [{ from: 11, to: 11 }]).slice(1), [
    { kind: 'task', at: 0, state: '>' },
    { kind: 'hide', from: 0, to: 6 },
  ])
})

test('a checked parent strikes only its own paragraph, not the nested items', () => {
  const source = '- [x] parent\n\n  - [ ] child\n'
  const marks = livePresentations(source, [{ from: source.length, to: source.length }]).filter((item) => item.kind === 'mark')
  assert.deepEqual(marks, [{ kind: 'mark', from: 6, to: 12, className: 'carve-live-task-done' }])
})

test('a task keeps its checkbox under any caret; only a selection across the marker reveals it', () => {
  const full = [
    { kind: 'line', at: 0, className: 'carve-live-list-item' },
    { kind: 'task', at: 0, state: 'x' },
    { kind: 'hide', from: 0, to: 6 },
    { kind: 'mark', from: 6, to: 10, className: 'carve-live-task-done' },
  ]
  // The editor never leaves a caret on the marker, but the presentation does not depend on it.
  for (const at of [0, 3, 6, 8, 10]) assert.deepEqual(livePresentations('- [x] done', [{ from: at, to: at }]), full, `caret at ${at}`)
  assert.deepEqual(livePresentations('- [x] done', [{ from: 6, to: 9 }]), full, 'a selection inside the text')
  for (const [from, to] of [[4, 8], [0, 10], [0, 6]]) {
    assert.deepEqual(livePresentations('- [x] done', [{ from, to }]), [{ kind: 'line', at: 0, className: 'carve-live-list-item' }], `selection ${from}-${to}`)
  }
})

test('a bullet with only a task box, as Enter leaves it, draws a checkbox, not brackets', () => {
  // The engine reads a content-less box as a plain item whose text is `[ ]`.
  const source = '- [x] done\n- [ ] '
  const end = source.length
  const pending = livePresentations(source, [{ from: end, to: end }]).filter((item) => (item.at ?? item.from) >= 11)
  assert.deepEqual(pending, [
    { kind: 'line', at: 11, className: 'carve-live-list-item' },
    { kind: 'task', at: 11, state: ' ' },
    { kind: 'hide', from: 11, to: 17 },
  ])
  assert.equal(pending.some((item) => item.kind === 'widget'), false, 'no bullet glyph in front of the box')
  for (const [text, state, hideTo] of [['* [x] ', 'x', 6], ['- [>]', '>', 5], ['- [_]  ', '_', 7], ['- [?] ', '?', 6], ['- [-] ', '-', 6], ['- [X] ', 'X', 6]]) {
    // With no caret on the line; `- [>]` with the caret after `]` touches the box.
    assert.deepEqual(livePresentations(text, []), [
      { kind: 'line', at: 0, className: 'carve-live-list-item' },
      { kind: 'task', at: 0, state },
      { kind: 'hide', from: 0, to: hideTo },
    ], JSON.stringify(text))
  }
  // A caret keeps the box; a selection across it shows the raw marker.
  assert.equal(livePresentations('- [ ] ', [{ from: 6, to: 6 }]).some((item) => item.kind === 'task'), true)
  assert.deepEqual(livePresentations('- [ ] ', [{ from: 2, to: 5 }]), [{ kind: 'line', at: 0, className: 'carve-live-list-item' }])
  // Not a box: escaped brackets, an unknown state, a box after other text, an ordered item.
  for (const text of ['- \\[ \\] ', '- [y] ', '- a [ ] ', '1. [ ] ', '- [ ]\n\n  paragraph']) {
    assert.equal(livePresentations(text, [{ from: text.length, to: text.length }]).some((item) => item.kind === 'task'), false, JSON.stringify(text))
  }
})

test('a content-less box above a nested list still draws a checkbox', () => {
  const source = '- [>] \n  - nested'
  const parent = livePresentations(source, [{ from: source.length, to: source.length }]).filter((item) => (item.at ?? item.from) < 7)
  assert.deepEqual(parent, [
    { kind: 'line', at: 0, className: 'carve-live-list-item' },
    { kind: 'task', at: 0, state: '>' },
    { kind: 'hide', from: 0, to: 6 },
  ])
})

test('taskToggle toggles a content-less box too', () => {
  assert.deepEqual(taskToggle('- [ ] ', 0), { from: 3, to: 4, insert: 'x' })
  assert.deepEqual(taskToggle('* [x]', 0), { from: 3, to: 4, insert: ' ' })
  assert.deepEqual(taskToggle(`-${' '.repeat(80)}[ ]`, 0), { from: 82, to: 83, insert: 'x' })
})

test('taskToggle checks an open or extended task and unchecks a done one', () => {
  assert.deepEqual(taskToggle('- [ ] a', 0), { from: 3, to: 4, insert: 'x' })
  assert.deepEqual(taskToggle('- [X] a', 0), { from: 3, to: 4, insert: ' ' })
  assert.deepEqual(taskToggle('x\n  * [>] a', 4), { from: 7, to: 8, insert: 'x' })
  assert.equal(taskToggle('- plain', 0), null)
})

test('the source-view task widget is a checkbox that toggles the marker on click', async () => {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement', 'createEl', 'createDiv', 'createSpan', 'activeDocument', 'activeWindow']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  installObsidianDom(window)
  try {
    const { EditorView } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    const doc = 'top\n\n- [ ] open\n- [x] done\n- [>] later\n'
    const view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: 0 }, extensions: [createCarveLivePreview()] }) })
    const boxes = async () => {
      for (let i = 0; i < 60 && !parent.querySelector('.carve-live-task-checkbox'); i++) await new Promise((resolve) => setTimeout(resolve, 10))
      return Array.from(parent.querySelectorAll('input.carve-live-task-checkbox'))
    }
    const found = await boxes()
    assert.deepEqual(found.map((box) => [box.type, box.classList.contains('task-list-item-checkbox'), box.checked, box.dataset.taskState ?? null]), [
      ['checkbox', true, false, null],
      ['checkbox', true, true, null],
      ['checkbox', true, false, '>'],
    ])
    found[0].click()
    assert.equal(view.state.doc.toString(), 'top\n\n- [x] open\n- [x] done\n- [>] later\n')
    assert.equal(found[0].checked, false, 'the box follows the source, not its own native toggle')
    found[1].click()
    assert.equal(view.state.doc.toString(), 'top\n\n- [x] open\n- [ ] done\n- [>] later\n')
    assert.equal(view.state.selection.main.head, 0)
    // A quick reversal (an undo) before the preview refreshes must not leave a stale box.
    view.dispatch({ changes: [{ from: 8, to: 9, insert: ' ' }, { from: 19, to: 20, insert: 'x' }] })
    assert.equal(view.state.doc.toString(), doc)
    const refreshed = await (async () => { await new Promise((resolve) => setTimeout(resolve, 300)); return Array.from(parent.querySelectorAll('input.carve-live-task-checkbox')) })()
    assert.deepEqual(refreshed.map((box) => box.checked), [false, true, false])
    view.destroy()
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
    await window.happyDOM.close()
  }
})

test('after Enter on a task the new line shows a clickable checkbox, also under the caret', async () => {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement', 'createEl', 'createDiv', 'createSpan', 'activeDocument', 'activeWindow']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  installObsidianDom(window)
  try {
    const { EditorView } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    const doc = '- [x] done\n- [ ] '
    const view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [createCarveLivePreview()] }) })
    for (let i = 0; i < 60 && parent.querySelectorAll('.carve-live-task-checkbox').length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    const boxes = Array.from(parent.querySelectorAll('input.carve-live-task-checkbox'))
    assert.deepEqual(boxes.map((box) => box.checked), [true, false])
    const lines = Array.from(parent.querySelectorAll('.cm-line')).map((line) => line.textContent)
    assert.deepEqual(lines, ['done', ''], 'neither the bracket text nor a bullet glyph is shown')
    boxes[1].click()
    assert.equal(view.state.doc.toString(), '- [x] done\n- [x] ')
    assert.equal(view.state.selection.main.head, doc.length)
    view.destroy()
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
    await window.happyDOM.close()
  }
})

test('links show their label and reveal their destination at the cursor', () => {
  const source = '[label](https://example.com)'
  assert.deepEqual(livePresentations(source, [{ from: source.length, to: source.length }]), [
    { kind: 'hide', from: 0, to: 1 },
    { kind: 'mark', from: 1, to: 6, className: 'carve-live-link' },
    { kind: 'hide', from: 6, to: 28 },
  ])
  assert.deepEqual(livePresentations(source, [{ from: 20, to: 20 }]), [])
})

test('table source becomes styled header and body cells', () => {
  const shown = livePresentations('|= A |= B |\n| x | y |', [{ from: 21, to: 21 }])
  assert.equal(shown.filter((item) => item.kind === 'line' && item.className === 'carve-live-table-row').length, 2)
  assert.equal(shown.filter((item) => item.kind === 'mark' && item.className === 'carve-live-table-header').length, 2)
  assert.equal(shown.filter((item) => item.kind === 'mark' && item.className === 'carve-live-table-cell').length, 2)
  const empty = '|= A |= B |\n| | X |'
  assert.ok(livePresentations(empty, []).some((item) => item.kind === 'widget' && item.className === 'carve-live-table-pad' && item.at === empty.indexOf('\n') + 2 && item.style === 'width: 7ch'))
})

test('table columns share widths based on displayed wiki labels', () => {
  const source = '|= Milestone |= Owner |= Status |\n| Private beta | :wiki[Lena Hoffmann] | Done |\n| Billing and plans | :wiki[Ravi Patel] | On track |'
  const shown = livePresentations(source, [])
  const cells = shown.filter((item) => item.kind === 'mark' && (item.className === 'carve-live-table-header' || item.className === 'carve-live-table-cell'))
  assert.ok(cells.every((item) => item.style === undefined))
  assert.ok(cells.some((item) => source.slice(item.from, item.to) === ':wiki[Lena Hoffmann]'))
  assert.deepEqual(shown.filter((item) => item.kind === 'widget' && item.className.startsWith('carve-live-wikilink')).map((item) => [item.className, item.style]), [
    ['carve-live-wikilink carve-live-table-cell', undefined],
    ['carve-live-wikilink carve-live-table-cell', undefined],
  ])
  assert.deepEqual(shown.filter((item) => item.kind === 'widget' && item.className.startsWith('carve-live-table-pad')).map((item) => item.style), [
    'width: 8ch', 'width: 10ch', 'width: 2ch',
    'width: 5ch', 'width: 4ch', 'width: 3ch',
  ])
  const active = livePresentations(source, [{ from: source.indexOf('Private beta'), to: source.indexOf('Private beta') }])
  assert.equal(active.filter((item) => item.kind === 'mark' && item.className === 'carve-live-table-cell').length, 3)
  const revealedStart = source.lastIndexOf('\n', source.indexOf('Private beta')) + 1
  const revealedEnd = source.indexOf('\n', revealedStart)
  assert.equal(active.filter((item) => item.kind === 'widget' && (item.className.startsWith('carve-live-table-pad') || item.className === 'carve-live-table-gap') && item.at >= revealedStart && item.at < revealedEnd).length, 0)
})

test('table pad widths stay fixed across visible ranges', () => {
  const source = '|= A |= B |\n| short | small |\n| longest value | tiny |\n| mid | very long value |'
  const full = mappedNodes(source)
  const sharedStart = source.indexOf('| short')
  const sharedEnd = source.indexOf('\n', sharedStart)
  const ranges = [{ from: 0, to: sharedEnd }, { from: sharedStart, to: source.length }]
  const pads = ranges.map((range) => livePresentations(source, [], nodesInRanges(full, [range]), full, [range])
    .filter((item) => item.kind === 'widget' && item.className.startsWith('carve-live-table-pad') && item.at >= sharedStart && item.at <= sharedEnd)
    .map((item) => [item.at, item.style]))
  assert.deepEqual(pads[0], pads[1])
  assert.deepEqual(pads[0].map((item) => item[1]), ['width: 8ch', 'width: 10ch'])
  assert.equal(livePresentations(source, [], nodesInRanges(full, [ranges[0]]), full, [ranges[0]])
    .some((item) => item.kind === 'widget' && item.at > sharedEnd), false)
})

test('selection-only re-presentation reuses cached table widths', () => {
  const source = '|= Cache selection test |\n| short |\n| exceptionally long cell |\n| end |'
  const nodes = mappedNodes(source)
  const before = liveTableWidthCacheMisses()
  const first = livePresentations(source, [{ from: source.indexOf('short'), to: source.indexOf('short') }], nodes)
  const afterFirst = liveTableWidthCacheMisses()
  const second = livePresentations(source, [{ from: source.indexOf('end'), to: source.indexOf('end') }], nodes)
  const pads = (items) => items.filter((item) => item.kind === 'widget' && item.className.startsWith('carve-live-table-pad'))
    .map((item) => [item.at, item.style])
  assert.equal(afterFirst, before + 1)
  assert.equal(liveTableWidthCacheMisses(), afterFirst)
  const longRow = ([at]) => at > source.indexOf('exceptionally') && at < source.indexOf('end')
  assert.deepEqual(pads(first).filter(longRow), pads(second).filter(longRow))
  const changed = source.replace('exceptionally long cell', 'tiny')
  livePresentations(changed, [], mappedNodes(changed))
  assert.equal(liveTableWidthCacheMisses(), afterFirst + 1)
})

test('table widths count displayed columns for wide and combining characters', () => {
  const source = '|= Header |\n| 汉 |\n| ab |\n| a\u0301 |\n| a |'
  const shown = livePresentations(source, [])
  const padAt = (value) => shown.find((item) => item.kind === 'widget' && item.className === 'carve-live-table-pad' && item.at === source.indexOf(value) + value.length)?.style
  assert.equal(padAt('汉'), padAt('ab'))
  assert.equal(padAt('汉'), 'width: 5ch')
  assert.equal(padAt('a\u0301'), 'width: 6ch')
  assert.equal(shown.find((item) => item.kind === 'widget' && item.className === 'carve-live-table-pad' && item.at === source.lastIndexOf('| a |') + 3)?.style, 'width: 6ch')
})

test('a joined emoji counts as one wide glyph', () => {
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
  const source = `|= Header |\n| ${family} |\n| ab |`
  const shown = livePresentations(source, [])
  const padAt = (value) => shown.find((item) => item.kind === 'widget' && item.className === 'carve-live-table-pad' && item.at === source.indexOf(value) + value.length)?.style
  assert.equal(padAt(family), padAt('ab'))
  const rocket = livePresentations('|= Header |\n| \u{1F680} |\n| ab |\n| \u{1F1E9}\u{1F1EA} |', [])
  const pads = rocket.filter((item) => item.kind === 'widget' && item.className === 'carve-live-table-pad').map((item) => item.style)
  assert.equal(pads.length, 3)
  assert.equal(new Set(pads).size, 1)
})

test('table widget labels use displayed character widths', () => {
  const source = '|= Label |\n| :wiki[汉] |\n| :wiki[ab] |'
  const shown = livePresentations(source, [])
  const pads = shown.filter((item) => item.kind === 'widget' && item.className === 'carve-live-table-pad').map((item) => item.style)
  assert.deepEqual(pads, ['width: 3ch', 'width: 3ch'])
})

test('table images use a fixed width regardless of alt text', () => {
  const headerPad = (alt) => livePresentations(`|= A |\n| ![${alt}](image.png) |`, [])
    .find((item) => item.kind === 'widget' && item.className === 'carve-live-table-pad carve-live-table-header')?.style
  assert.equal(headerPad('a'), 'width: 11ch')
  assert.equal(headerPad('a long alternative text'), 'width: 11ch')
})

test('a revealed row still sets the width of rendered rows', () => {
  const source = '|= A |\n| enormously long |\n| B |'
  const active = livePresentations(source, [{ from: source.indexOf('enormously'), to: source.indexOf('enormously') }])
  const pads = active.filter((item) => item.kind === 'widget' && item.className.startsWith('carve-live-table-pad'))
  const gaps = active.filter((item) => item.kind === 'widget' && item.className === 'carve-live-table-gap')
  assert.deepEqual(pads.map((item) => item.style), ['width: 14ch', 'width: 14ch'])
  assert.equal(gaps.length, 2)
})

test('hidden inline markers do not increase table column widths', () => {
  const source = '|= Name |= Link |\n| *bold* | [a](long-destination) |\n| longer text | alphabet |'
  const shown = livePresentations(source, [])
  const expectedWidths = [11, 8]
  const rowEnds = []
  let rowStart = 0
  for (const line of source.split('\n')) {
    const rowEnd = rowStart + line.length
    const cells = shown.filter((item) => item.kind === 'mark' && item.className.startsWith('carve-live-table-') && item.from >= rowStart && item.to <= rowEnd)
    assert.equal(cells.length, 2)
    let characterColumn = 0
    rowEnds.push(cells.map((cell, column) => {
      const displayed = source.slice(cell.from, cell.to) === '*bold*' ? 4
        : source.slice(cell.from, cell.to) === '[a](long-destination)' ? 1
          : cell.to - cell.from
      const pad = shown.find((item) => item.kind === 'widget' && item.className.startsWith('carve-live-table-pad') && item.at === cell.to)
      const gap = shown.find((item) => item.kind === 'widget' && item.className === 'carve-live-table-gap' && item.at === cell.to)
      assert.ok(gap)
      assert.equal(displayed + (pad ? Number.parseInt(pad.style.slice(7), 10) : 0), expectedWidths[column])
      characterColumn += displayed + (pad ? Number.parseInt(pad.style.slice(7), 10) : 0) + 1
      return characterColumn
    }))
    rowStart = rowEnd + 1
  }
  assert.deepEqual(rowEnds, [[12, 21], [12, 21], [12, 21]])
})

test('a mixed wiki and text cell leaves every table row at the same character columns', () => {
  const source = '|= Owner |= Status |\n| :wiki[Lena Hoffmann] X | Done |\n| Plain | Open |'
  const shown = livePresentations(source, [])
  const rowEnds = []
  let rowStart = 0
  for (const line of source.split('\n')) {
    const rowEnd = rowStart + line.length
    const cells = shown.filter((item) => item.kind === 'mark' && item.className.startsWith('carve-live-table-') && item.from >= rowStart && item.to <= rowEnd)
    let column = 0
    rowEnds.push(cells.map((cell) => {
      const wiki = shown.find((item) => item.kind === 'widget' && item.className.startsWith('carve-live-wikilink') && item.at >= cell.from && item.at < cell.to)
      const hiddenWiki = wiki && shown.find((item) => item.kind === 'hide' && item.from === wiki.at && item.to <= cell.to)
      const content = wiki && hiddenWiki
        ? source.slice(cell.from, wiki.at) + wiki.label + source.slice(hiddenWiki.to, cell.to)
        : source.slice(cell.from, cell.to)
      const pad = shown.find((item) => item.kind === 'widget' && item.className.startsWith('carve-live-table-pad') && item.at === cell.to)
      const gap = shown.find((item) => item.kind === 'widget' && item.className === 'carve-live-table-gap' && item.at === cell.to)
      assert.ok(gap)
      column += content.length + (pad ? Number.parseInt(pad.style.slice(7), 10) : 0) + 1
      return column
    }))
    rowStart = rowEnd + 1
  }
  assert.deepEqual(rowEnds, [[18, 26], [18, 26], [18, 26]])
})

test('fenced code keeps each line and shows a language label with attributes', () => {
  const source = '```ts {#example}\nfirst\nsecond\n```'
  const shown = livePresentations(source, [])
  assert.deepEqual(shown.filter((item) => item.kind === 'line'), [
    { kind: 'line', at: 0, className: 'carve-live-code-block carve-live-code-fence' },
    { kind: 'line', at: source.indexOf('first'), className: 'carve-live-code-block' },
    { kind: 'line', at: source.indexOf('second'), className: 'carve-live-code-block' },
    { kind: 'line', at: source.lastIndexOf('```'), className: 'carve-live-code-block carve-live-code-fence' },
  ])
  assert.deepEqual(shown.filter((item) => item.kind === 'widget'), [
    { kind: 'widget', at: 0, label: 'ts {#example}', className: 'carve-live-code-language' },
  ])
  assert.deepEqual(shown.filter((item) => item.kind === 'hide').map((item) => source.slice(item.from, item.to)), ['```ts {#example}', '```'])
  assert.ok(shown.filter((item) => item.kind === 'hide').every((item) => !source.slice(item.from, item.to).includes('\n')))
  assert.equal(livePresentations('```\ncode\n```', []).some((item) => item.kind === 'widget'), false)
  assert.equal(livePresentations('```\n```', []).filter((item) => item.kind === 'line' && item.className.includes('carve-live-code-fence')).length, 2)
})

test('a blockquote fence styles each source line and keeps quote markers visible', () => {
  const source = '> ```js\n> code\n> ```'
  const shown = livePresentations(source, [])
  assert.deepEqual(shown.filter((item) => item.kind === 'line' && item.className.startsWith('carve-live-code-block')), [
    { kind: 'line', at: 0, className: 'carve-live-code-block carve-live-code-fence' },
    { kind: 'line', at: source.indexOf('\n') + 1, className: 'carve-live-code-block' },
    { kind: 'line', at: source.lastIndexOf('\n') + 1, className: 'carve-live-code-block carve-live-code-fence' },
  ])
  assert.deepEqual(shown.filter((item) => item.kind === 'hide').map((item) => [item.from, item.to]), [
    [source.indexOf('```'), source.indexOf('\n')],
    [source.lastIndexOf('```'), source.length],
  ])
})

test('a list item fence styles each source line and keeps indentation visible', () => {
  const source = '- item\n  ```js\n  code\n  ```'
  const shown = livePresentations(source, [])
  assert.deepEqual(shown.filter((item) => item.kind === 'line' && item.className.startsWith('carve-live-code-block')), [
    { kind: 'line', at: source.indexOf('\n') + 1, className: 'carve-live-code-block carve-live-code-fence' },
    { kind: 'line', at: source.indexOf('\n', source.indexOf('\n') + 1) + 1, className: 'carve-live-code-block' },
    { kind: 'line', at: source.lastIndexOf('\n') + 1, className: 'carve-live-code-block carve-live-code-fence' },
  ])
  assert.deepEqual(shown.filter((item) => item.kind === 'hide' && item.from >= source.indexOf('```')).map((item) => [item.from, item.to]), [
    [source.indexOf('```'), source.indexOf('\n', source.indexOf('```'))],
    [source.lastIndexOf('```'), source.length],
  ])
})

test('an unclosed code fence keeps its final line visible as content', () => {
  for (const finalLine of ['second', '``', '~~~', '``` extra']) {
    const source = `\`\`\`js\nfirst\n${finalLine}`
    const shown = livePresentations(source, [])
    assert.deepEqual(shown.filter((item) => item.kind === 'line'), [
      { kind: 'line', at: 0, className: 'carve-live-code-block carve-live-code-fence' },
      { kind: 'line', at: source.indexOf('first'), className: 'carve-live-code-block' },
      { kind: 'line', at: source.lastIndexOf('\n') + 1, className: 'carve-live-code-block' },
    ])
    assert.ok(shown.some((item) => item.kind === 'mark' && item.from === source.indexOf('first') && item.to === source.length))
    assert.ok(shown.every((item) => item.kind !== 'hide' || item.to <= source.indexOf('first')))
  }
  const closed = livePresentations('```js\nfirst\n  ```  ', [])
  assert.equal(closed.filter((item) => item.kind === 'line' && item.className.includes('carve-live-code-fence')).length, 2)
})

test('a fence under the cursor reveals only that fence', () => {
  const source = '```ts\nfirst\nsecond\n```'
  const opening = livePresentations(source, [{ from: 2, to: 2 }])
  assert.equal(opening.some((item) => item.kind === 'widget'), false)
  assert.equal(opening.some((item) => item.kind === 'hide' && item.from === 0), false)
  assert.ok(opening.some((item) => item.kind === 'hide' && item.from === source.lastIndexOf('```')))
  const closing = livePresentations(source, [{ from: source.lastIndexOf('```'), to: source.lastIndexOf('```') }])
  assert.ok(closing.some((item) => item.kind === 'widget' && item.label === 'ts'))
  assert.equal(closing.some((item) => item.kind === 'hide' && item.from === source.lastIndexOf('```')), false)
  assert.equal(closing.filter((item) => item.kind === 'line').length, 4)
})

test('attached attributes become a readable badge and reveal at the cursor', () => {
  const source = '{#hero .wide}\n### Head'
  const shown = livePresentations(source, [{ from: source.length, to: source.length }])
  assert.deepEqual(shown.filter((item) => item.kind === 'widget' || (item.kind === 'hide' && item.from === 0)), [
    { kind: 'widget', at: 0, label: '#hero .wide', className: 'carve-live-attribute' },
    { kind: 'hide', from: 0, to: 13 },
  ])
  assert.equal(livePresentations(source, [{ from: 5, to: 5 }]).some((item) => item.kind === 'hide' && item.from === 0 && item.to === 13), false)
})

test('semantic reparsing is debounced and bounded for responsive typing', () => {
  assert.equal(livePreviewDelay(100_000), LIVE_PREVIEW_IDLE_MS)
  assert.equal(livePreviewDelay(250_000), LIVE_PREVIEW_IDLE_MS)
  assert.equal(livePreviewDelay(250_001), null)
})

test('images and captions become readable widgets without losing source', () => {
  const source = '![alt](image.png)\n^ Caption'
  const shown = livePresentations(source, [{ from: source.length, to: source.length }])
  assert.ok(shown.some((item) => item.kind === 'image' && item.destination === 'image.png' && item.alt === 'alt'))
  assert.ok(shown.some((item) => item.kind === 'mark' && item.className === 'carve-live-caption' && source.slice(item.from, item.to) === 'Caption'))
  assert.deepEqual(livePresentations(source, [{ from: 5, to: 5 }]).filter((item) => item.kind === 'image'), [])
})

test('footnote references and definitions get distinct source-backed widgets', () => {
  const source = 'Text[^a]\n\n[^a]: note'
  const widgets = livePresentations(source, [{ from: source.length, to: source.length }]).filter((item) => item.kind === 'widget')
  assert.deepEqual(widgets, [
    { kind: 'widget', at: 4, label: 'a', className: 'carve-live-footnote-ref' },
    { kind: 'widget', at: 10, label: '↳ a', className: 'carve-live-footnote-def' },
  ])
})

test('admonition fences collapse to a named container outside the cursor', () => {
  const source = '::: note "Title"\nbody\n:::'
  const shown = livePresentations(source, [{ from: source.length, to: source.length }])
  assert.ok(shown.some((item) => item.kind === 'widget' && item.label === 'note "Title"'))
  assert.equal(shown.filter((item) => item.kind === 'hide').length, 2)
  assert.deepEqual(livePresentations(source, [{ from: 19, to: 19 }]), [
    { kind: 'line', at: 17, className: 'carve-live-container' },
  ])
})

test('math delimiters hide while their authored content remains mapped', () => {
  assert.deepEqual(livePresentations('Inline $`x`', [{ from: 11, to: 11 }]), [
    { kind: 'hide', from: 7, to: 9 },
    { kind: 'mark', from: 9, to: 10, className: 'carve-live-math' },
    { kind: 'hide', from: 10, to: 11 },
  ])
})

test('comments retain readable text while their delimiters hide', () => {
  const source = 'before {% hidden %} after\n\n%% block note'
  const shown = livePresentations(source, [{ from: source.length, to: source.length }])
  assert.equal(shown.filter((item) => item.kind === 'mark' && item.className === 'carve-live-comment').length, 2)
  assert.ok(shown.some((item) => item.kind === 'mark' && source.slice(item.from, item.to).trim() === 'hidden'))
  assert.ok(shown.some((item) => item.kind === 'mark' && source.slice(item.from, item.to) === 'block note'))
})

test('CriticMarkup distinguishes inserts, deletes, and comments; a substitution is a strike in 0.2 (U-069)', () => {
  const source = '{+inserted+} {-deleted-} {~old~>new~} {#comment#}'
  const shown = livePresentations(source, [{ from: source.length, to: source.length }])
  assert.deepEqual(shown.filter((item) => item.kind === 'mark').map((item) => [item.className, source.slice(item.from, item.to)]), [
    ['carve-live-insert', 'inserted'],
    ['carve-live-delete', 'deleted'],
    ['carve-live-comment', 'comment'],
  ])
})

test('tags, mentions, and raw inline payloads receive semantic presentation', () => {
  const source = '#tag @user `<b>x</b>`{=html}'
  const shown = livePresentations(source, [{ from: source.length, to: source.length }])
  assert.deepEqual(shown.filter((item) => item.kind === 'mark').map((item) => [item.className, source.slice(item.from, item.to)]), [
    ['carve-live-tag', 'tag'],
    ['carve-live-mention', 'user'],
    ['carve-live-raw', '<b>x</b>'],
  ])
  assert.ok(shown.some((item) => item.kind === 'widget' && item.label === 'html'))
})

test('Obsidian wikilinks and embeds become source-backed widgets', () => {
  const source = 'See [[Note|human label]] and ![[Picture]].'
  const shown = livePresentations(source, [{ from: source.length, to: source.length }])
  assert.deepEqual(shown.filter((item) => item.kind === 'widget').map((item) => [item.className, item.label]), [
    ['carve-live-wikilink', '↗ human label'],
  ])
  assert.ok(shown.some((item) => item.kind === 'image' && item.destination === 'Picture'))
  assert.equal(livePresentations(source, [{ from: 8, to: 8 }]).some((item) => item.kind === 'widget' && item.className === 'carve-live-wikilink'), false)
})

test('a Source Live Preview wikilink updates its unresolved class when a file appears', async () => {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement', 'createEl', 'createDiv', 'createSpan', 'activeDocument', 'activeWindow']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  installObsidianDom(window)
  try {
    const { EditorView } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    let found = false
    const source = '[[Missing]] trailing'
    const view = new EditorView({ parent, state: EditorState.create({ doc: source, selection: { anchor: source.length }, extensions: [createCarveLivePreview(undefined, () => found)] }) })
    await new Promise((resolve) => setTimeout(resolve, LIVE_PREVIEW_IDLE_MS + 40))
    assert.ok(parent.querySelector('.carve-live-wikilink.internal-link.is-unresolved'))
    found = true
    view.dispatch({ effects: refreshWikiLinks.of() })
    assert.ok(parent.querySelector('.carve-live-wikilink.internal-link:not(.is-unresolved)'))
    view.destroy()
  } finally {
    for (const name of Object.keys(saved)) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name])
      else delete globalThis[name]
    }
  }
})

test('a substitution arrow gives no insert or delete halves in 0.2 (U-069)', () => {
  for (const source of ['{~a~>b~>c~}', '{~~>new~}', '{~old~>~}']) {
    const shown = livePresentations(source, [{ from: source.length, to: source.length }])
    assert.deepEqual(shown.filter((item) => item.className === 'carve-live-delete' || item.className === 'carve-live-insert'), [], source)
  }
})

test('a pair whose only arrow sits inside a code span is a strikethrough', () => {
  const source = '{~a `x~>y` b~}'
  const shown = livePresentations(source, [{ from: source.length, to: source.length }])
  assert.deepEqual(shown.filter((item) => item.className === 'carve-live-delete' || item.className === 'carve-live-insert'), [])
})

function applyEdit(source, edit) {
  let next = source
  for (const change of [...edit.changes].reverse()) next = next.slice(0, change.from) + change.insert + next.slice(change.to)
  return next
}

test('Backspace at a task text removes box and bullet; the text becomes a paragraph of its own', () => {
  // A task item carries the class `task` and `list-style: none` in 0.2 (C2-H-032).
  const cases = [
    // [source, caret before, expected source, expected html]
    ['- [ ] alpha\n- [ ] beta\n- [ ] gamma\n', 'beta', '- [ ] alpha\n\nbeta\n\n- [ ] gamma\n',
      '<ul class="task-list">\n  <li class="task" style="list-style: none"><input type="checkbox" disabled aria-label="alpha"> alpha</li>\n</ul>\n<p>beta</p>\n<ul class="task-list">\n  <li class="task" style="list-style: none"><input type="checkbox" disabled aria-label="gamma"> gamma</li>\n</ul>'],
    ['- [x] alpha\n', 'alpha', 'alpha\n', '<p>alpha</p>'],
    ['Intro\n\n- [ ] alpha\n- [ ] beta\n', 'alpha', 'Intro\n\nalpha\n\n- [ ] beta\n', null],
    // A list with one item is tight in 0.2 (C2-B-062).
    ['- a\n  - [ ] child\n', 'child', '- a\n\n  child\n', '<ul>\n  <li>a\n    <p>child</p>\n  </li>\n</ul>'],
    ['> - [ ] a\n> - [ ] b\n', 'b', '> - [ ] a\n>\n> b\n', null],
    ['- [ ] first\n\n  second\n- [ ] next\n', 'first', 'first\n\n  second\n\n- [ ] next\n', '<p>first</p>\n<p>second</p>\n<ul class="task-list">\n  <li class="task" style="list-style: none"><input type="checkbox" disabled aria-label="next"> next</li>\n</ul>'],
  ]
  for (const [source, word, expected, html] of cases) {
    const head = source.indexOf(word)
    const edit = taskBackspaceEdit(source, head)
    assert.ok(edit, JSON.stringify(source))
    const next = applyEdit(source, edit)
    assert.equal(next, expected, JSON.stringify(source))
    assert.equal(next.slice(edit.head, edit.head + word.length), word, 'the caret stays at the same text')
    if (html) assert.equal(carveToHtml(next), html)
    // The engine reads the text as a paragraph, not as part of an item above.
    assert.match(carveToHtml(next), new RegExp(`<p>${word}</p>`))
  }
})

test('Backspace on an empty task line removes the marker, like Enter on it', () => {
  const source = '- [ ] a\n- [ ] \n'
  const edit = taskBackspaceEdit(source, 14)
  assert.deepEqual(edit, { changes: [{ from: 8, to: 14, insert: '' }], head: 8 })
  assert.equal(applyEdit(source, edit), '- [ ] a\n\n')
  // Nested items move out to the task's column instead of joining the item above.
  const nested = '- [ ] a\n- [ ] \n\n  - child\n- [ ] b\n'
  const promoted = applyEdit(nested, taskBackspaceEdit(nested, 14))
  assert.equal(promoted, '- [ ] a\n\n\n- child\n- [ ] b\n')
  assert.doesNotMatch(carveToHtml(promoted), /a[^<]*<ul>/, 'child is not a child of a')
  // Under an existing parent the task's children move to its column and stay with the parent.
  const underParent = '- parent\n\n  - [ ] \n\n    - child\n'
  const kept = applyEdit(underParent, taskBackspaceEdit(underParent, underParent.indexOf('[ ] ') + 4))
  assert.equal(kept, '- parent\n\n\n\n  - child\n')
  assert.match(carveToHtml(kept), /<li>\s*(?:<p>)?parent(?:<\/p>)?\s*<ul>\s*<li>child<\/li>/)
  // Inside a quote the prefix stays and the children are measured inside it.
  const quoted = '> - [ ] \n>\n>   - child\n'
  const quotedEdit = taskBackspaceEdit(quoted, 8)
  assert.equal(applyEdit(quoted, quotedEdit), '>\n>\n> - child\n')
  assert.equal(quotedEdit.head, 1)
  assert.match(carveToHtml(applyEdit(quoted, quotedEdit)), /<blockquote>\s*<ul>\s*<li>child<\/li>/)
})

test('taskBackspaceEdit leaves other carets to the default Backspace', () => {
  assert.equal(taskBackspaceEdit('- [ ] alpha', 7), null, 'inside the text')
  assert.equal(taskBackspaceEdit('- alpha', 2), null, 'a plain bullet shows its marker under the caret')
  assert.equal(taskBackspaceEdit('```\n- [ ] a\n```\n', 10), null, 'not a task inside code')
})

test('a caret on or left of a task box goes after it', () => {
  const source = '- a\n  - [ ] b\n'
  const markers = liveTaskMarkers(source)
  assert.deepEqual(markers.map(({ from, to }) => ({ from, to })), [{ from: 6, to: 12 }])
  for (const head of [4, 5, 6, 9, 11]) assert.equal(taskCaretTarget(source, markers, head), 12, `head ${head}`)
  for (const head of [3, 12, 13]) assert.equal(taskCaretTarget(source, markers, head), null, `head ${head}`)
})

async function withEditor(doc, run) {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement', 'createEl', 'createDiv', 'createSpan', 'activeDocument', 'activeWindow']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  installObsidianDom(window)
  try {
    const { EditorView, runScopeHandlers } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const { basicSetup } = await import('codemirror')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: 0 }, extensions: [basicSetup, createCarveLivePreview()] }) })
    for (let i = 0; i < 60 && !parent.querySelector('.carve-live-task-checkbox'); i++) await new Promise((resolve) => setTimeout(resolve, 10))
    const key = (name) => runScopeHandlers(view, new window.KeyboardEvent('keydown', { key: name }), 'editor')
    await run(view, key)
    view.destroy()
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
    await window.happyDOM.close()
  }
}

test('source view: the caret skips the task marker for clicks, Home and arrows', async () => {
  await withEditor('top\n\n- [ ] alpha\n- [ ] beta\n', async (view, key) => {
    const beta = view.state.doc.toString().indexOf('beta')
    view.dispatch({ selection: { anchor: beta - 6 } })
    assert.equal(view.state.selection.main.head, beta, 'a caret at the line start (a click left of the box) moves after the box')
    view.dispatch({ selection: { anchor: beta - 3 } })
    assert.equal(view.state.selection.main.head, beta, 'never inside the hidden marker')
    view.dispatch({ selection: { anchor: beta + 2 } })
    assert.ok(key('Home'))
    assert.equal(view.state.selection.main.head, beta, 'Home goes to the text start')
    assert.ok(key('ArrowLeft'))
    assert.equal(view.state.selection.main.head, beta - 7, 'ArrowLeft goes to the end of the line above')
    assert.ok(key('ArrowRight'))
    assert.equal(view.state.selection.main.head, beta, 'ArrowRight from the line above lands after the box')
    // A selection across the marker may start on it.
    view.dispatch({ selection: { anchor: beta - 6, head: beta + 4 } })
    assert.deepEqual([view.state.selection.main.from, view.state.selection.main.to], [beta - 6, beta + 4])
  })
})

test('source view: Backspace at a task text removes box and bullet and keeps the caret on the text', async () => {
  await withEditor('top\n\n- [ ] alpha\n- [ ] beta\n- [ ] \n', async (view, key) => {
    const beta = view.state.doc.toString().indexOf('beta')
    view.dispatch({ selection: { anchor: beta } })
    assert.ok(key('Backspace'))
    assert.equal(view.state.doc.toString(), 'top\n\n- [ ] alpha\n\nbeta\n\n- [ ] \n')
    const head = view.state.selection.main.head
    assert.equal(view.state.doc.sliceString(head, head + 4), 'beta')
    view.dispatch({ selection: { anchor: view.state.doc.length - 1 } })
    assert.ok(key('Backspace'))
    assert.equal(view.state.doc.toString(), 'top\n\n- [ ] alpha\n\nbeta\n\n\n')
    assert.equal(view.state.selection.main.head, view.state.doc.length - 1, 'the caret stays on the emptied line')
    const { EditorSelection } = await import('@codemirror/state')
    view.dispatch({ changes: { from: 0, insert: '- [ ] one\n- [ ] two\n\n' } })
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(6), EditorSelection.cursor(16)], 1) })
    const before = view.state.doc.toString()
    key('Backspace')
    assert.notEqual(view.state.selection.ranges.length, 1, 'several carets are left to the default Backspace')
    assert.notEqual(view.state.doc.toString(), before)
    view.dispatch({ selection: { anchor: 0 } })
    // A second @codemirror/state copy under @codemirror/commands made every cursor command
    // dispatch a selection the view could not read, so the caret fell back to native movement.
    assert.ok(key('ArrowRight'), 'CodeMirror commands share one @codemirror/state with the view')
    assert.equal(view.state.selection.main.head, 1)
  })
})

test('past the size limit the task markers stop steering the caret', async () => {
  await withEditor('top\n\n- [ ] alpha\n', async (view) => {
    const alpha = view.state.doc.toString().indexOf('alpha')
    view.dispatch({ selection: { anchor: alpha - 6 } })
    assert.equal(view.state.selection.main.head, alpha)
    view.dispatch({ changes: { from: view.state.doc.length, insert: 'x'.repeat(LIVE_PREVIEW_MAX_SOURCE_LENGTH) } })
    view.dispatch({ selection: { anchor: alpha - 6 } })
    assert.equal(view.state.selection.main.head, alpha - 6)
  })
})

test('a short note is parsed whole; a long one only around the viewport', () => {
  assert.deepEqual(livePreviewWindow('# Short\n', 0, 8), { from: 0, to: 8 })
  const block = '- item\n  continued\n\nA paragraph at column zero.\n\n'
  const source = block.repeat(Math.ceil(200_000 / block.length))
  const view = 100_000
  const { from, to } = livePreviewWindow(source, view, view + 3000)
  assert.ok(from <= view - LIVE_PREVIEW_WINDOW_MARGIN && from > view - 2 * LIVE_PREVIEW_WINDOW_MARGIN, `starts at ${from}`)
  assert.equal(source.slice(from - 2, from), '\n\n')
  assert.match(source.slice(from), /^\S/, 'the window starts at a column-0 block')
  assert.ok(to >= view + 3000 + LIVE_PREVIEW_WINDOW_MARGIN && to - from < 4 * LIVE_PREVIEW_WINDOW_MARGIN, `ends at ${to}`)
  assert.ok(source.length > LIVE_PREVIEW_WINDOW_THRESHOLD)
})

test('the parse window never starts inside a code fence', () => {
  const fenced = '```\n' + 'code\n\nx\n'.repeat(5000) + '```\n\n'
  const source = 'intro\n\n'.repeat(5000) + fenced + 'tail\n\n'.repeat(5000)
  const opener = source.indexOf('```')
  const { from } = livePreviewWindow(source, opener + 20_000, opener + 22_000)
  assert.ok(from <= opener, `starts at ${from}, inside the fence that opens at ${opener}`)
})

test('only the visible nodes are presented', () => {
  const nodes = [
    { path: '/children/0', type: 'heading', start: 0, end: 10, tokens: [] },
    { path: '/children/1', type: 'paragraph', start: 12, end: 40, tokens: [] },
    { path: '/children/2', type: 'heading', start: 42, end: 50, tokens: [] },
  ]
  assert.deepEqual(nodesInRanges(nodes, [{ from: 15, to: 20 }]).map((node) => node.path), ['/children/1'])
  assert.deepEqual(nodesInRanges(nodes, [{ from: 0, to: 12 }, { from: 45, to: 45 }]).map((node) => node.path), ['/children/0', '/children/1', '/children/2'])
})

test('a long note still gets Live Preview decorations from its windowed parse', async () => {
  const window = new Window()
  const saved = {}
  for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Node', 'HTMLElement', 'createEl', 'createDiv', 'createSpan', 'activeDocument', 'activeWindow']) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
  }
  installObsidianDom(window)
  try {
    const { EditorView } = await import('@codemirror/view')
    const { EditorState } = await import('@codemirror/state')
    const parent = window.document.createElement('div')
    window.document.body.appendChild(parent)
    const doc = '# Top heading\n\n' + 'A plain paragraph line.\n\n'.repeat(4000)
    assert.ok(doc.length > LIVE_PREVIEW_WINDOW_THRESHOLD)
    const view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [createCarveLivePreview()] }) })
    for (let i = 0; i < 100 && !parent.querySelector('.carve-live-heading'); i++) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.ok(parent.querySelector('.carve-live-heading-1'), 'the heading in view was not decorated')
    view.destroy()
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
    await window.happyDOM.close()
  }
})

test('progress, blocked, and underscore task markers stay visible as tasks', () => {
  for (const state of ['/', '!', '_']) {
    const source = `- [${state}] work`
    const presentation = livePresentations(source, [{ from: source.length, to: source.length }])
    assert.ok(presentation.some((part) => part.kind === 'task' && part.state === state), state)
    assert.ok(presentation.some((part) => part.kind === 'hide' && part.from === 0 && part.to === 6), state)
  }
})

test('a long code block decorates only the lines in view', () => {
  const body = Array.from({ length: 200 }, (_, index) => `line ${index}`).join('\n')
  const source = '```js\n' + body + '\n```\n'
  const from = source.indexOf('line 100'), to = source.indexOf('line 110')
  const lines = livePresentations(source, [], undefined, undefined, [{ from, to }]).filter((item) => item.kind === 'line' && item.className === 'carve-live-code-block')
  assert.ok(lines.length >= 10 && lines.length <= 12, String(lines.length))
  assert.ok(lines.every((item) => item.at >= source.lastIndexOf('\n', from - 1) + 1 && item.at <= to))
})

test('live table header rows expose their row class even with empty cells', () => {
  for (const source of ['|= Name |= Qty |\n| Apples | 3 |', '|= |= Qty |\n| Apples | 3 |']) {
    const rows = livePresentations(source, []).filter((item) => item.kind === 'line' && item.className === 'carve-live-table-header-row')
    assert.equal(rows.length, 1)
    assert.equal(rows[0].at, 0)
  }
})
