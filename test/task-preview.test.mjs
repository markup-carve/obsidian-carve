import test from 'node:test'
import assert from 'node:assert/strict'
import { renderCarve } from '../dist-test/render.js'
import { renderCarveWithIncludes } from '../dist-test/includes.js'
import { loadPlugin } from './plugin-host.mjs'
import { clickedTaskEdit, TASK_LINE_ATTRIBUTE, TASK_OFFSET_ATTRIBUTE } from '../dist-test/task-preview.js'

test('task offsets use UTF-16 positions in nested lists', () => {
  const source = 'é😀\n\n- [ ] one\n  - [x] two\n'
  const html = renderCarve(source, undefined, true)
  assert.match(html, new RegExp(`${TASK_OFFSET_ATTRIBUTE}="5"`))
  assert.match(html, new RegExp(`${TASK_OFFSET_ATTRIBUTE}="17"`))
})

test('included task offsets stay relative to the included file', async () => {
  const gateway = { mtime: () => 1, read: async () => 'é😀\n\n- [/] child\n' }
  const { html } = await renderCarveWithIncludes('{{ child.crv }}\n', { sourcePath: 'root.crv', gateway, interactiveTasks: true })
  assert.match(html, /data-carve-origin="child.crv"/)
  assert.match(html, new RegExp(`${TASK_OFFSET_ATTRIBUTE}="5"`))
  assert.ok(html.includes(`${TASK_LINE_ATTRIBUTE}="- [/] child"`))
})

test('clicked task edits check the marker and cycle existing states', () => {
  for (const state of [' ', '/', '!', '_', '>', '?', '-']) {
    const source = `é😀\n\n- [${state}] task`
    const edit = clickedTaskEdit(source, 5, `- [${state}] task`)
    assert.equal(source.slice(0, edit.from) + edit.insert + source.slice(edit.to), 'é😀\n\n- [x] task')
  }
  assert.equal(clickedTaskEdit('- [x] task', 0, '- [x] task').insert, ' ')
  assert.equal(clickedTaskEdit('- plain', 0, '- plain'), null)
  assert.equal(clickedTaskEdit('- [ ] task', 1, '- [ ] task').from, 3)
})

test('clicked ordered tasks toggle their state', () => {
  for (const marker of ['1.', '2)', 'a.']) {
    const source = `${marker} [ ] item`
    assert.deepEqual(clickedTaskEdit(source, 0, source), { from: marker.length + 2, to: marker.length + 3, insert: 'x' })
  }
})

test('clicked tasks with item attributes toggle their state', () => {
  const long = `-{title="${'x'.repeat(80)}"}`
  for (const marker of ['-{#r}', '1.{.hot}', '-{#r}{.x}', '.{k="}"}', "-{k='}'}", '-{k="a\\"}"}', '-{title=a{b}', long]) {
    const source = `${marker} [ ] item`
    assert.match(renderCarve(source, undefined, true), /type="checkbox"/)
    assert.deepEqual(clickedTaskEdit(source, 0, source), { from: marker.length + 2, to: marker.length + 3, insert: 'x' })
  }
  assert.equal(clickedTaskEdit('1.{.hot} [x] Read', 0, '1.{.hot} [x] Read').insert, ' ')
})

test('clicked tasks work inside nested block quotes and after relocation', () => {
  for (const prefix of ['> ', '> > ']) {
    const line = '- [ ] item'
    const source = `${prefix}${line}\n`
    assert.equal(clickedTaskEdit(source, prefix.length, line)?.from, prefix.length + 3)
    assert.equal(clickedTaskEdit(`intro\n\n${source}`, 0, line)?.from, 7 + prefix.length + 3)
  }
})

test('relocation ignores matching task text in code fences', () => {
  const line = '- [ ] item'
  const source = `\`\`\`\n${line}\n\`\`\`\n\n${line}\n`
  assert.equal(clickedTaskEdit(source, 0, line)?.from, source.lastIndexOf(line) + 3)
  assert.equal(clickedTaskEdit(`\`\`\`\n${line}\n\`\`\`\n`, 0, line), null)
})

test('clicked tasks relocate only when the rendered line is unique in the current buffer', () => {
  const line = '- [ ] target'
  const moved = '- [ ] other\n\n- [ ] target\n'
  assert.equal(clickedTaskEdit(moved, 0, line).from, moved.indexOf(line) + 3)
  assert.equal(clickedTaskEdit(`intro\n\n  ${line}\n`, 0, line).from, `intro\n\n  ${line}`.indexOf(line) + 3)
  assert.equal(clickedTaskEdit(`${line}\n${line}\n`, 30, line), null)
  assert.equal(clickedTaskEdit('- [ ] replacement\n', 0, line), null)
})

test('included tasks use the expansion snapshot without a second read', async () => {
  let reads = 0
  const gateway = { mtime: () => 1, read: async () => { reads++; if (reads > 1) throw Error('second read'); return '- [ ] first\n' } }
  const { html } = await renderCarveWithIncludes('{{ child.crv }}\n', { sourcePath: 'root.crv', gateway, interactiveTasks: true })
  assert.equal(reads, 1)
  assert.match(html, new RegExp(`${TASK_LINE_ATTRIBUTE}="- \\[ \\] first"`))
})

test('a section include and a repeated include stamp each task with its own file offset', async () => {
  const child = '- [ ] first\n\n== Later\n\n- [ ] second\n'
  const gateway = { mtime: () => 1, read: async () => child }
  const { html } = await renderCarveWithIncludes('{{ child.crv#Later }}\n\n{{ child.crv }}\n', { sourcePath: 'root.crv', gateway, interactiveTasks: true })
  const offsets = [...html.matchAll(new RegExp(`${TASK_OFFSET_ATTRIBUTE}="(\\d+)"`, 'g'))].map((match) => Number(match[1]))
  const second = child.indexOf('- [ ] second')
  assert.deepEqual(offsets, [second, 0, second])
})

test('legacy wiki links before a task keep the file offset', () => {
  const source = '[[Some note]] text\n\n- [ ] task\n'
  assert.match(renderCarve(source, undefined, true), new RegExp(`${TASK_OFFSET_ATTRIBUTE}="${source.indexOf('- [ ]')}"`))
})

test('a stale offset that now sits inside a code fence is not edited', () => {
  const source = '```\n- [ ] task\n```\n'
  assert.equal(clickedTaskEdit(source, 4, '- [ ] task'), null)
})

test('task offsets are stamped with the standard extensions on', async () => {
  const { DEFAULT_EXTENSIONS } = await import('../dist-test/standard-extensions.js')
  assert.match(renderCarve('- [ ] a\n', DEFAULT_EXTENSIONS, true), new RegExp(`${TASK_OFFSET_ATTRIBUTE}="0"`))
})

test('a click on a task inside a list marker toggles that task', () => {
  const line = '- [ ] inner'
  const source = `- ${line}\n\n${line}\n`
  assert.equal(clickedTaskEdit(source, 2, line)?.from, 5)
  assert.equal(clickedTaskEdit(source, source.lastIndexOf(line), line)?.from, source.lastIndexOf(line) + 3)
  assert.equal(clickedTaskEdit(`intro\n\n${source}`, 0, line), null, 'two candidates for a stale offset')
  const checked = source.replace(/- \[ \] inner\n$/, '- [x] inner\n')
  assert.equal(clickedTaskEdit(checked, source.lastIndexOf(line), line), null, 'the other task is not the clicked one')
})

test('a task of an included file never changes the main note', async () => {
  const line = '- [ ] task\n'
  const notes = {
    block: line,
    section: `= H\n\n${line}`,
    footnote: `x[^1]\n\n[^1]: note\n\n  ${line}`,
    'only a footnote': `x[^1]\n\n[^1]: ${line}`,
    'a footnote that includes': 'x[^1]\n\n[^1]: {{ other.crv }}\n',
  }
  for (const [name, child] of Object.entries(notes)) {
    const root = `${line}\n{{ child.crv }}\n`
    const host = await loadPlugin({ 'root.crv': root, 'child.crv': child, 'other.crv': line })
    host.vault.process = async (file, edit) => { host.texts.set(file.path, edit(host.texts.get(file.path))) }
    const view = await host.open('root.crv')
    await view.setState({ mode: 'preview' }, {})
    const boxes = view.contentEl.querySelectorAll('article input[type="checkbox"]')
    assert.equal(boxes.length, 2, name)
    assert.equal(boxes[0].disabled, false, name)
    assert.equal(boxes[1].disabled, name === 'footnote' || name === 'only a footnote', name)
    if (boxes[1].disabled) continue
    boxes[1].checked = true
    boxes[1].dispatchEvent(new window.Event('change', { bubbles: true }))
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    assert.equal(view.getViewData(), root, name)
    assert.match(host.texts.get('child.crv') + host.texts.get('other.crv'), /- \[x\] task/, name)
  }
})

test('a task in a footnote of the main note stays editable beside an include', async () => {
  const gateway = { mtime: () => 1, read: async () => 'child\n' }
  const source = 'x[^1]\n\n[^1]: - [ ] task\n\n{{ child.crv }}\n'
  const { html } = await renderCarveWithIncludes(source, { sourcePath: 'root.crv', gateway, interactiveTasks: true })
  assert.match(html, new RegExp(`${TASK_OFFSET_ATTRIBUTE}="${source.indexOf('- [ ]')}"`))
})
