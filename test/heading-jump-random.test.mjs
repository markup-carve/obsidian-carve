import assert from 'node:assert/strict'
import test from 'node:test'
import { extractMetadata } from '../dist-test/metadata.js'
import { loadPlugin } from './plugin-host.mjs'

const RUNS = Number(process.env.JUMP_RUNS ?? 60)
const EMBED = '.carve-embed-body'
/** What an extension or container of the plugin's makes of the text of one or two headings. */
const indent = (text) => text.replace(/\n(?=.)/g, '\n    ')
const CONTAINERS = [
  (a) => `::: details "x"\n${a}\n:::`,
  (a) => `::: details\n${a}\n:::`,
  (a) => `::: spoiler "x"\n${a}\n:::`,
  (a, b) => `:::: tabs\n::: tab "A"\n${a}\n:::\n::: tab "B"\n${b}\n:::\n::::`,
  (a, b) => `:::: details "x"\n${a}\n\n::: spoiler\n${b}\n:::\n::::`,
  (a, b) => `::: list-table\n- - ${indent(a)}\n  - cell\n- - ${indent(b)}\n  - cell\n:::`,
  (a) => `::: figure-group\n${a}\n\n![x](x.png)\n:::`,
  (a) => `::: note "= T"\n${a}\n:::`,
  (a) => `::: glossary\n:: term\n: ${a.replace(/\n(?=.)/g, '\n  ')}\n:::`,
  (a) => `::: references\n${a}\n:::`,
]
const HOSTILE = ['{data-carve-heading=0}', '{DATA-CARVE-HEADING=1}', '{Data-Carve-Heading=0 Data-Source-Line=1}', '{DATA-CARVE-ORIGIN=x DATA-CARVE-TASK-OFFSET=1}']

function randomFrom(seed) {
  return (n) => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) % n
  }
}

/** A note whose headings each have a paragraph `mN` below; `order` lists them in reading order, null where a footnote is never shown. */
function note(random, plain) {
  const pick = (list) => list[random(list.length)]
  const order = [], blocks = []
  let markers = 0, notes = 0
  const heading = (words = ['Same', 'Same', 'A b', "Don't", 'B [x](#Same)', ...(plain ? [] : ['A [[link|b]]', 'A [[b]]'])]) => [`${pick(['=', '=', '=='])} ${pick(words)}`, '', `m${markers}`]
  for (let count = 3 + random(6); count > 0; count--) {
    const kind = plain ? pick([3, 4, 6, 7, 9, 9, 9, 10]) : random(11)
    if (kind === 9) {
      const parts = pick(CONTAINERS), texts = []
      for (let part = 0; part < parts.length; part++) { texts.push(heading().join('\n')); order.push(`m${markers++}`) }
      blocks.push(parts(...texts))
    } else if (kind === 10) blocks.push(`${pick(HOSTILE)}\n${pick(['Text', '- [ ] task', '![x](x.png)', '> quote', '::: details\nText\n:::'])}`, '::: code-group\n``` js [a]\nx\n```\n:::')
    else if (kind === 0) blocks.push(':wiki[other]{embed}')
    else if (kind === 1) blocks.push('![[other]]')
    else if (kind === 2 && !blocks.includes('{{ part.crv }}')) { blocks.push('{{ part.crv }}'); order.push('part') }
    else {
      let lines = heading()
      const marker = `m${markers++}`
      if (kind === 3) lines = lines.map((line) => `> ${line}`)
      if (kind === 4) lines = lines.map((line, index) => index ? `  ${line}` : `- ${line}`)
      if (kind === 5) {
        const label = ++notes, used = random(4) > 0
        lines = lines.map((line, index) => index ? `  ${line}` : `[^${label}]: ${line}`)
        if (used) blocks.splice(random(blocks.length + 1), 0, `text[^${label}]`)
        order.push(used ? marker : null)
      } else order.push(marker)
      if (kind === 6) lines.unshift(`{#${pick(['Same', 'own', 'A-b'])}}`)
      if (kind > 5 && random(3) === 0) lines.unshift(pick(HOSTILE))
      blocks.push(lines.join('\n'))
    }
  }
  return { source: `${blocks.join('\n\n')}\n`, order }
}

/** The marker below a heading, or below the heading that opens a section. */
function markerOf(element) {
  const heading = element.tagName === 'SECTION' ? element.firstElementChild : element
  return /^H[1-6]$/.test(heading.tagName) ? heading.nextElementSibling.textContent.trim().replace(/\W+$/, '') : null
}

test('every outline entry and every id of random notes lead to their own heading', async () => {
  const random = randomFrom(1)
  const jumps = []
  window.Element.prototype.scrollIntoView = function () { jumps.push(this) }
  for (let run = 0; run < RUNS; run++) {
    const plain = run % 2 === 0
    const { source, order } = note(random, plain)
    const host = await loadPlugin({ 'root.crv': source, 'part.crv': '= Same\n\npart\n', 'other.crv': '= Same\n\nembedded\n\n= A b\n\nembedded\n\n= Only here\n\nembedded\n' })
    const view = await host.open('root.crv')
    await view.setState({ mode: 'preview' }, {})
    for (let tries = 0; !view.previewReady && tries < 200; tries++) await new Promise((resolve) => { setTimeout(resolve, 5) })
    jumps.length = 0
    const found = Array.from(view.contentEl.querySelectorAll('.carve-outline button'), (button) => {
      jumps.length = 0
      button.click()
      assert.ok(jumps.every((element) => !element.closest(EMBED)), source)
      return jumps.length ? markerOf(jumps[0]) : null
    })
    assert.deepEqual(found, order, source)
    if (plain) {
      // 0.2.7 listed the headings of the note and took the element at the same place on the page.
      const headings = view.contentEl.querySelectorAll('.carve-preview :is(h1,h2,h3,h4,h5,h6)')
      assert.deepEqual(Array.from(view.contentEl.querySelectorAll('.carve-outline button'), (button) => button.textContent), extractMetadata(source).headings.map(({ text }) => text), source)
      assert.deepEqual(found, extractMetadata(source).headings.map((_, index) => markerOf(headings[index])), source)
    }

    const page = view.contentEl.querySelector('.carve-document')
    const own = Array.from(page.querySelectorAll('[id]')).filter((element) => !element.closest(EMBED))
    for (const id of new Set(own.map((element) => element.id))) {
      const first = own.find((element) => element.id === id)
      if (markerOf(first) === null) continue
      jumps.length = 0
      view.setEphemeralState({ subpath: `#${id}` })
      assert.deepEqual(jumps.map(markerOf), [markerOf(first)], `#${id}\n${source}`)
    }
    if (page.querySelector(EMBED)) {
      jumps.length = 0
      view.setEphemeralState({ subpath: '#Only-here' })
      assert.deepEqual(jumps, [], source)
      view.pendingSubpath = null
    }
    view.containerEl.remove()
  }
})
