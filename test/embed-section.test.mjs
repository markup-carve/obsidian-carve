import assert from 'node:assert/strict'
import test from 'node:test'
import { embedFragment, renderCarveSection } from '../dist-test/embed-section.js'
import { renderCarve } from '../dist-test/render.js'

const plan = '= Plan\n\nIntro\n\n{#scope}\n== Scope\n\nIn scope.\n\n=== Detail\n\nDeep.\n\n== Budget\n\nMoney.\n\n{#note}\nA note.\n\nAfter.\n'

test('an inline embed fragment is read from the rendered link', () => {
  const html = renderCarve('See :wiki[Plan#scope]{embed} and ![[My Plan#Big Scope]] here.')
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1])
  assert.deepEqual(hrefs.map(embedFragment), ['scope', 'Big Scope'])
  assert.equal(embedFragment('Plan'), '')
  assert.equal(embedFragment(null), '')
})

test('an embed with a section shows that section only, by the include rule', () => {
  const html = renderCarveSection(plan, 'scope')
  assert.match(html, /<h2>Scope<\/h2>/)
  assert.match(html, /<h3>Detail<\/h3>/)
  assert.doesNotMatch(html, /Intro|Budget|Money/)
  assert.equal(renderCarveSection(plan, 'Budget'), '<section id="Budget">\n  <h2>Budget</h2>\n  <p>Money.</p>\n  <p id="note">A note.</p>\n  <p>After.</p>\n</section>')
  assert.equal(renderCarveSection(plan, 'note'), '<p id="note">A note.</p>')
})

test('a heading text fragment from Obsidian maps to the heading id', () => {
  assert.equal(renderCarveSection('= T\n\n== Big Plan\n\nx\n', 'Big Plan'), renderCarveSection('= T\n\n== Big Plan\n\nx\n', 'Big-Plan'))
  assert.match(renderCarveSection(plan, 'Scope'), /<section id="scope">/)
})

test('an unknown section is missing, not the whole note', () => {
  for (const fragment of ['nope', 'budget', 'a.b', 'x }} {{ y', '']) assert.equal(renderCarveSection(plan, fragment), null, fragment)
})

test('a section embed renders with the preview extensions and legacy wiki syntax', () => {
  const html = renderCarveSection('== Links\n\nSee [[Other]] and :wiki[Third].\n', 'Links', {})
  assert.match(html, /class="carve-wikilink"[^>]*>Other</)
  assert.match(html, /Third/)
})

test('generated section variants select exactly the blocks under the heading', () => {
  let checked = 0
  for (let levels = 1; levels <= 4; levels++) for (let at = 0; at < levels; at++) for (const nested of [0, 1, 2]) for (const tail of [0, 1, 2]) {
    const lines = ['= Root', '']
    for (let index = 0; index < levels; index++) {
      lines.push(`== Part ${index}`, '', `Body ${index}.`, '')
      for (let depth = 0; depth < nested; depth++) lines.push(`${'='.repeat(3 + depth)} Inner ${index} ${depth}`, '', `Inner body ${index} ${depth}.`, '')
    }
    for (let index = 0; index < tail; index++) lines.push(`Tail ${index}.`, '')
    const source = lines.join('\n')
    for (const fragment of [`Part ${at}`, `Part-${at}`]) {
      const html = renderCarveSection(source, fragment)
      assert.match(html, new RegExp(`Body ${at}\\.`))
      for (let other = 0; other < levels; other++) if (other !== at) assert.doesNotMatch(html, new RegExp(`Body ${other}\\.`))
      assert.equal((html.match(/Inner body/g) ?? []).length, nested)
      assert.equal(/Tail/.test(html), at === levels - 1 && tail > 0)
      checked++
    }
    assert.equal(renderCarveSection(source, `part-${at}`), null)
  }
  assert.equal(checked, 180)
})
