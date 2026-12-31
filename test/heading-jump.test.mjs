import assert from 'node:assert/strict'
import test from 'node:test'
import { renderCarve } from '../dist-test/render.js'
import { DEFAULT_EXTENSIONS } from '../dist-test/standard-extensions.js'
import { loadPlugin } from './plugin-host.mjs'

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })
const embeds = {
  'inner.crv': '= Deep\n\ndeep\n\n= Two words\n\ninner two\n',
  'embed.crv': 'start :wiki[inner]{embed}\n\n= Only here\n\nx\n\n= Two words\n\nembed two\n\n[jump](#Two-words) :wiki[#Two words]\n',
}
const body = '= First\n\n[jump](#Two-words) :wiki[#Two words] [none](#Only-here)\n\n= Two words\n\nroot two\n\n{#mark}\nMarked.\n'

/** Every jump as the text of the target's section, its embed boxes left out, and how many embeds hold it. */
function watchJumps() {
  const jumps = []
  window.Element.prototype.scrollIntoView = function () {
    let depth = 0
    for (let box = this.closest('.carve-embed-body'); box; box = box.parentElement.closest('.carve-embed-body')) depth++
    const heading = /^H[1-6]$/.test(this.tagName) ? this : this.querySelector('h1,h2,h3,h4,h5,h6') ?? this
    jumps.push(`${depth} ${heading.textContent}`)
  }
  return jumps
}

async function read(files, path = 'root.crv') {
  const host = await loadPlugin(files)
  const view = await host.open(path)
  await view.setState({ mode: 'preview' }, {})
  await wait(30)
  return { host, view, page: view.contentEl, jumps: watchJumps() }
}

for (const [name, files] of Object.entries({
  'an embed with nested embeds': { ...embeds, 'root.crv': `intro :wiki[embed]{embed}\n\n${body}` },
  'an embed of the same note': { 'root.crv': `intro :wiki[root]{embed}\n\n${body}` },
  'an embed of one section': { ...embeds, 'root.crv': `intro :wiki[embed#Two words]{embed}\n\n${body}` },
})) {
  test(`outline and heading links stay in the note after ${name}`, async () => {
    const { view, page, jumps } = await read(files)
    assert.ok(page.querySelectorAll('.carve-embed-body h1').length > 0)
    const outline = page.querySelectorAll('.carve-outline button')
    assert.deepEqual(Array.from(outline, (item) => item.textContent), ['First', 'Two words'])
    for (const button of outline) button.click()
    assert.deepEqual(jumps.splice(0), ['0 First', '0 Two words'])
    for (const subpath of ['#Two words', '#Two-words']) view.setEphemeralState({ subpath })
    assert.deepEqual(jumps.splice(0), ['0 Two words', '0 Two words'])
    view.setEphemeralState({ subpath: '#mark' })
    assert.deepEqual(jumps.splice(0), ['0 Marked.'])
  })
}

test('a link does not jump to a heading that only an embed has', async () => {
  const { view, page, jumps } = await read({ ...embeds, 'root.crv': `intro :wiki[embed]{embed}\n\n${body}` })
  for (const subpath of ['#Only here', '#Only-here', '#Deep']) view.setEphemeralState({ subpath })
  const link = Array.from(page.querySelectorAll('a')).find((item) => item.textContent === 'none')
  const click = new window.MouseEvent('click', { bubbles: true, cancelable: true })
  link.dispatchEvent(click)
  assert.deepEqual(jumps, [])
  assert.equal(click.defaultPrevented, true, 'the browser would take the embed’s id')
})

test('a link inside the page jumps within the note that wrote it', async () => {
  const { page, jumps } = await read({ ...embeds, 'root.crv': `intro :wiki[embed]{embed}\n\n${body}` })
  const links = Array.from(page.querySelectorAll('a')).filter((item) => /^#Two/.test(item.getAttribute('href')))
  assert.equal(links.length, 4)
  for (const link of links) link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
  assert.deepEqual(jumps, ['1 Two words', '1 Two words', '0 Two words', '0 Two words'])
})

test('a heading in a footnote, which renders last, keeps its outline entry', async () => {
  const { page, jumps } = await read({ 'root.crv': 'a[^1]\n\n[^1]: = Note\n\n= One\n\nx\n\n= Two\n' })
  for (const button of page.querySelectorAll('.carve-outline button')) button.click()
  assert.deepEqual(jumps, ['0 Note', '0 One', '0 Two'])
})

test('a link in a footnote preview leads into the note that wrote the footnote', async () => {
  const note = 'a[^1]\n\n[^1]: see [jump](#Two)\n\n= Two\n'
  const { view, page, jumps } = await read({ 'embed.crv': note, 'root.crv': `intro :wiki[embed]{embed}\n\n${note}` })
  const references = page.querySelectorAll('a[role="doc-noteref"]')
  assert.equal(references.length, 2)
  for (const reference of references) {
    view.hoverFootnote({ relatedTarget: null }, reference)
    view.hoverPending.hoverEl.querySelector('a').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
  }
  assert.deepEqual(jumps, ['1 Two', '0 Two'])
})

test('the hover preview shows the heading of the hovered note, by text or id', async () => {
  const { host, view, jumps } = await read({ ...embeds, 'root.crv': `intro :wiki[embed]{embed}\n\n${body}` }, 'inner.crv')
  for (const [fragment, expected] of [['Two words', ['0 Two words']], ['Two-words', ['0 Two words']], ['Only here', []]]) {
    const popover = { hoverEl: document.createElement('div') }
    view.hoverPending = popover
    await view.renderHover(popover, host.vault.getAbstractFileByPath('root.crv'), `root#${fragment}`)
    await wait(340)
    assert.deepEqual(jumps.splice(0), expected, fragment)
  }
})

test('a rewritten wiki link that changes ids leaves every heading its own entry and id', async () => {
  const { view, page, jumps } = await read({ 'root.crv': '= A [[link|b]]\n\n= A b\n\n> = C [[link|d]]\n' })
  const targets = Array.from(page.querySelectorAll('.carve-document h1'))
  const seen = []
  window.Element.prototype.scrollIntoView = function () { seen.push(targets.indexOf(this.matches('section') ? this.firstElementChild : this)) }
  for (const button of page.querySelectorAll('.carve-outline button')) button.click()
  assert.deepEqual(seen.splice(0), [0, 1, 2])
  for (const subpath of ['#A-b', '#A-b-2', '#C-d', '#C-link-d']) view.setEphemeralState({ subpath })
  assert.deepEqual(seen, [0, 1, 2, 2])
  assert.deepEqual(jumps, [])
})

test('a link in an embed inside a footnote preview stays in that embed', async () => {
  const { view, page, jumps } = await read({ 'inner.crv': '= Same\n\n[up](#Same)\n', 'root.crv': 'a[^1]\n\n[^1]: note [own](#Same)\n\n  :wiki[inner]{embed}\n\n= Same\n' })
  view.hoverFootnote({ relatedTarget: null }, page.querySelector('a[role="doc-noteref"]'))
  for (const link of view.hoverPending.hoverEl.querySelectorAll('a[href="#Same"]')) link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
  assert.deepEqual(jumps, ['0 Same', '1 Same'])
})

for (const [name, source] of Object.entries({
  'in extension containers': '::: details "x"\n= In\n:::\n\n= After\n',
  'behind a written marker': '{data-carve-heading=0}\nText\n\n= In\n\n= After\n',
  'with markers in another case': '{DATA-CARVE-HEADING=1}\n= In\n\n= After\n\n{DATA-CARVE-TASK-OFFSET=7}\n- [ ] task\n',
})) {
  test(`headings ${name} keep their outline entry`, async () => {
    const { page, jumps } = await read({ 'root.crv': source })
    for (const button of page.querySelectorAll('.carve-outline button')) button.click()
    assert.deepEqual(jumps, ['0 In', '0 After'])
  })
}

test('no written attribute that the plugin stamps itself makes a render throw', () => {
  for (const name of ['data-carve-heading', 'data-source-line', 'data-carve-task-offset', 'data-carve-task-line']) for (const key of [name, name.toUpperCase()]) for (const block of ['= A', '![a](b)', '1. [ ] a', '- {X}\n  [ ] a', '::: details\n{X}\n= A\n:::']) {
    const source = block.includes('{X}') ? block.replace('X', `${key}=1`) : `{${key}=1}\n${block}`
    assert.doesNotThrow(() => renderCarve(source, DEFAULT_EXTENSIONS, true, true), source)
    if (key !== name) assert.doesNotMatch(renderCarve(source, DEFAULT_EXTENSIONS, true, true), new RegExp(key), source)
  }
})

test('a jump opens the tab and the disclosures around its heading', async () => {
  const source = '[third](#Third) [second](#Second)\n\n:::::: details "x"\n::::: tabs\n::: tab "A"\n= First\n:::\n:::: tab "B"\n= Second\n\n::: spoiler\n= Third\n:::\n::::\n:::::\n::::::\n'
  const hidden = (element) => { for (let at = element; at; at = at.parentElement) if (at.hidden || at.tagName === 'DETAILS' && !at.open) return true; return false }
  const seen = []
  const fresh = async () => {
    const opened = await read({ 'root.crv': source })
    seen.length = 0
    window.Element.prototype.scrollIntoView = function () { seen.push(`${this.textContent} ${hidden(this) ? 'hidden' : 'shown'}`) }
    return opened
  }
  for (const [index, name] of ['First', 'Second', 'Third'].entries()) {
    const { page } = await fresh()
    assert.equal(hidden(page.querySelectorAll('.carve-document h1')[index]), true, name)
    page.querySelectorAll('.carve-outline button')[index].click()
    assert.deepEqual(seen, [`${name} shown`])
    assert.deepEqual(Array.from(page.querySelectorAll('.tab-panel'), (panel) => panel.hidden), [index > 0, index === 0])
    assert.deepEqual(Array.from(page.querySelectorAll('.tabs > input'), (input) => input.checked), [index === 0, index > 0])
  }
  for (const [index, name] of ['Third', 'Second'].entries()) {
    const { host, view, page } = await fresh()
    page.querySelectorAll('.carve-document p a')[index].dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    assert.deepEqual(seen, [`${name} shown`], 'link')
    const other = await fresh()
    other.view.setEphemeralState({ subpath: `#${name}` })
    assert.deepEqual(seen.splice(0), [`${name} shown`], 'subpath')
    const popover = { hoverEl: document.createElement('div') }
    view.hoverPending = popover
    await view.renderHover(popover, host.vault.getAbstractFileByPath('root.crv'), `root#${name}`)
    await wait(340)
    assert.deepEqual(seen, [`${name} shown`], 'hover')
  }
})
