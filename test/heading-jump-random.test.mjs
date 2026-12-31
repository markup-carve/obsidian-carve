import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin } from './plugin-host.mjs'

const RUNS = Number(process.env.JUMP_RUNS ?? 60)
const EMBED = '.carve-embed-body'

function randomFrom(seed) {
  return (n) => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) % n
  }
}

/** A note whose headings each have a paragraph `mN` below; `order` lists them in reading order, null where a footnote is never shown. */
function note(random) {
  const pick = (list) => list[random(list.length)]
  const order = [], blocks = []
  let markers = 0, notes = 0
  const heading = () => [`${pick(['=', '=', '=='])} ${pick(['Same', 'Same', 'A b', 'A [[link|b]]', 'A [[b]]', "Don't", 'B [x](#Same)'])}`, '', `m${markers}`]
  for (let count = 3 + random(6); count > 0; count--) {
    const kind = random(9)
    if (kind === 0) blocks.push(':wiki[other]{embed}')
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
    const { source, order } = note(random)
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
