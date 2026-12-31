import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin } from './plugin-host.mjs'

const indent = (text, by) => text.replace(/\n(?=.)/g, `\n${by}`)
const CONTAINERS = {
  details: (a, b) => `::: details "x"\n${a}\n\n${b}\n:::`,
  spoiler: (a, b) => `::: spoiler\n${a}\n\n${b}\n:::`,
  tabs: (a, b) => `:::: tabs\n::: tab "A"\n${a}\n:::\n::: tab "B"\n${b}\n:::\n::::`,
  nested: (a, b) => `::::: details "x"\n:::: spoiler\n${a}\n::::\n\n:::: tabs\n::: tab "A"\n${b}\n:::\n::::\n:::::`,
  'figure group': (a, b) => `::: figure-group\n${a}\n\n${b}\n:::`,
  'list table': (a, b) => `::: list-table\n- - ${indent(a, '    ')}\n  - ${indent(b, '    ')}\n:::`,
  'quoted details': (a, b) => `> ::: details "x"\n${`${a}\n\n${b}`.replace(/^/gm, '> ')}\n> :::`,
}
const settled = () => new Promise((resolve) => { setTimeout(resolve, 20) })

async function read(files, path = 'root.crv') {
  const host = await loadPlugin(files)
  host.vault.process = async (file, change) => { host.texts.set(file.path, change(host.texts.get(file.path))) }
  const view = await host.open(path)
  await view.setState({ mode: 'preview' }, {})
  await settled()
  return { host, view, page: view.contentEl.querySelector('.carve-document') }
}

/** Clicks the box at `index` in a fresh vault and gives every file's text after it. */
async function toggle(files, index) {
  const { host, view, page } = await read(files)
  const box = page.querySelectorAll('li > input[type=checkbox]')[index]
  assert.equal(box.disabled, false, `box ${index}`)
  box.checked = !box.checked
  box.dispatchEvent(new window.Event('change', { bubbles: true }))
  await settled()
  return { ...Object.fromEntries(host.texts), 'root.crv': view.getViewData() }
}

/** `text` with the task box at `index` changed. */
const changed = (text, index) => { let at = 0; return text.replace(/\[[ x]\]/g, (box) => at++ === index ? (box === '[ ]' ? '[x]' : '[ ]') : box) }

for (const [name, container] of Object.entries(CONTAINERS)) {
  // The same line four times, behind text whose bytes and rewritten length differ from the source.
  const same = '- [ ] same'
  const note = `ä [[part|ü]]\n\n${same}\n\n${container(same, `${same}\n- [x] é [[part]]`)}\n\n${same}\n`

  test(`a task box in ${name} toggles its own line`, async () => {
    const files = { 'root.crv': note, 'part.crv': `${same}\n` }
    const count = (await read(files)).page.querySelectorAll('li > input[type=checkbox]').length
    assert.equal(count, 5)
    for (let index = 0; index < count; index++) assert.deepEqual(await toggle(files, index), { ...files, 'root.crv': changed(note, index) }, `box ${index}`)
  })

  test(`a task box in ${name} of an included file toggles that file`, async () => {
    const files = { 'root.crv': `${same}\n\n{{ sub/part.crv }}\n\n${same}\n`, 'sub/part.crv': note }
    for (let index = 0; index < 7; index++) {
      const inside = index > 0 && index < 6
      assert.deepEqual(await toggle(files, index), { 'root.crv': inside ? files['root.crv'] : changed(files['root.crv'], index ? 1 : 0), 'sub/part.crv': inside ? changed(note, index - 1) : note }, `box ${index}`)
    }
  })

  test(`a file included inside ${name} toggles and resolves as itself`, async () => {
    const files = { 'root.crv': `${same}\n\n${container('{{ sub/part.crv }}', same)}\n`, 'sub/part.crv': `${same}\n\n[a](b.crv) ![i](i.png)\n`, 'sub/i.png': 'x', 'i.png': 'y' }
    assert.deepEqual(await toggle(files, 1), { ...files, 'sub/part.crv': changed(files['sub/part.crv'], 0) })
    assert.deepEqual(await toggle(files, 2), { ...files, 'root.crv': changed(files['root.crv'], 1) })
    const { page } = await read(files)
    assert.equal(page.querySelector('a[href="b.crv"]').getAttribute('data-carve-origin'), 'sub/part.crv')
    assert.equal(page.querySelector('img').getAttribute('src'), 'app://vault/sub/i.png?1')
  })

  test(`links and images in ${name} of an included file resolve from its folder`, async () => {
    const links = '[a](b.crv) :wiki[b] ![i](i.png)'
    const files = { 'root.crv': `[a](b.crv)\n\n{{ sub/part.crv }}\n\n![i](i.png)\n`, 'sub/part.crv': `${container(links, links)}\n`, 'sub/i.png': 'x', 'i.png': 'y', 'b.crv': 'root', 'sub/b.crv': 'sub' }
    const { host, view, page } = await read(files)
    const opened = []
    view.app.workspace.openLinkText = async (target, from) => { opened.push(`${target} ${from}`) }
    host.plugin.openWikiLink = async (target, from) => { opened.push(`wiki ${target} ${from}`) }
    for (const link of page.querySelectorAll('a')) link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const own = ['b.crv sub/part.crv', 'wiki b sub/part.crv']
    assert.deepEqual(opened, ['b.crv root.crv', ...own, ...own])
    assert.deepEqual(Array.from(page.querySelectorAll('img'), (image) => image.getAttribute('src')), ['app://vault/sub/i.png?1', 'app://vault/sub/i.png?1', 'app://vault/i.png?1'])
  })
}
