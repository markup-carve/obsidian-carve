import assert from 'node:assert/strict'
import test from 'node:test'
import { parseWithDiagnostics, render } from '@markup-carve/carve'
import { embedFragment, renderCarveSection } from '../dist-test/embed-section.js'
import { previewExtensions, renderCarve } from '../dist-test/render.js'
import { DEFAULT_EXTENSIONS } from '../dist-test/standard-extensions.js'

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

test('an include inside the section stays as a plain embed shows it, not a missing embed', () => {
  const html = renderCarveSection('= T\n\n== Scope\n\nx\n\n{{ Other.crv }}\n\n== B\n\ny\n', 'Scope')
  assert.equal(html, '<section id="Scope">\n  <h2>Scope</h2>\n  <p>x</p>\n  <p>{{ Other.crv }}</p>\n</section>')
})

test('section ids come from the extensions the section renders with', () => {
  const source = '= T\n\n== How :cite[Doe] works\n\nbody\n'
  const settings = { ...DEFAULT_EXTENSIONS }
  const id = renderCarve(source, settings).match(/<section id="([^"]+)">\s*<h2/)[1]
  assert.match(renderCarveSection(source, id, settings), /<h2>How/)
})

test('the index spelling of a heading with an extension still finds it', () => {
  const source = '= T\n\n{#fixed}\n== How :cite[Doe] works\n\nbody\n'
  assert.match(renderCarveSection(source, 'How Doe works', { ...DEFAULT_EXTENSIONS }), /<section id="fixed">/)
})

test('the index spelling of a generated heading id maps to the preview heading on that line', () => {
  const source = '= T\n\n== How :cite[Doe] works\n\nbody\n\n== How-Doe-works\n\nother\n'
  const settings = { ...DEFAULT_EXTENSIONS }
  const html = renderCarveSection(source, 'How Doe works', settings)
  assert.match(html, /body/)
  assert.doesNotMatch(html, /other/)
})

test('the index spelling is looked up in the source as written, before the legacy rewrite', () => {
  const source = '= T\n\n== How [[Person|Doe]] :cite[2000] works\n\nfirst\n\n== How Doe :cite[2000] works\n\nsecond\n'
  const html = renderCarveSection(source, 'How Doe 2000 works', { ...DEFAULT_EXTENSIONS })
  assert.match(html, /second/)
  assert.doesNotMatch(html, /first/)
})

test('the rendered spelling of a heading with a legacy link still finds it', () => {
  const source = '= T\n\n== How [[Person|Doe]] :cite[2000] works\n\nfirst\n'
  assert.match(renderCarveSection(source, 'How Doe 2000 works', { ...DEFAULT_EXTENSIONS }), /first/)
})

test('a heading in an extension container, which no include can select, does not hide the section of that name', () => {
  for (const open of ['details', 'spoiler']) for (const id of ['', '{#custom}\n']) {
    const source = `::: ${open}\n${id}= Hi there\n\ninside\n:::\n\n= Hi there\n\noutside\n`
    assert.match(renderCarveSection(source, 'Hi there', DEFAULT_EXTENSIONS) ?? '', /<p>outside<\/p>/, source)
    assert.equal(renderCarveSection(source, 'custom', DEFAULT_EXTENSIONS), null)
  }
})

test('a heading in a footnote or a caption, which no include can select, does not hide the section of that name', () => {
  for (const other of ['[^1]: = Hi there\n\n  inside', 'use[^1]\n\n[^1]: = Hi there\n\n  inside', '|= a |\n^ = Hi there', '[^1]: {#custom}\n  = Hi there']) {
    const source = `${other}\n\n= Hi there\n\noutside\n`
    assert.match(renderCarveSection(source, 'Hi there', DEFAULT_EXTENSIONS) ?? '', /<p>outside<\/p>/, source)
    assert.equal(renderCarveSection(source, 'custom', DEFAULT_EXTENSIONS), null)
  }
})

test('a name the index gives a heading goes there before one that a rewritten wiki link would spell', () => {
  const source = '= A [[p|b]]\n\none\n\n> = A b\n>\n> two\n'
  for (const name of ['A b', 'A-b']) assert.match(renderCarveSection(source, name, DEFAULT_EXTENSIONS) ?? '', /<p>two<\/p>/, name)
  assert.match(renderCarveSection(source, 'A [[p|b]]', DEFAULT_EXTENSIONS) ?? '', /<p>one<\/p>/)
})

test('a heading or a block whose id has letters outside ASCII is found', () => {
  for (const heading of ['Übersicht', 'Ärger & Größe', 'Café', '日本語', 'Привет мир', 'Kosten: 5 €']) {
    const html = renderCarveSection(`= T\n\n== ${heading}\n\ninside\n\n== Next\n\noutside\n`, heading, DEFAULT_EXTENSIONS)
    assert.match(html ?? '', /<p>inside<\/p>/, heading)
    assert.doesNotMatch(html, /outside/)
  }
  assert.equal(renderCarveSection('one\n\n{id="täglich"}\ntwo\n\nthree\n', 'täglich'), '<p id="täglich">two</p>')
  assert.match(renderCarveSection('== Über\n\none\n\n== Über\n\ntwo\n', 'Über-2'), /<p>two<\/p>/)
})

test('a section is what an include of that id writes', () => {
  const tail = '\n\n== Last\n\nq[^a] </#A>\n\n[^a]: one\n\n[^b]: two\n\n[r]: /u\n\n*[HTML]: Hyper\n\n{% #s %}\n'
  const bodies = [
    '== A\n\nx[^b] y[^a] [t][r] HTML', '== A\n\nx\n\n=== B\n\ny\n\n#### C\n\nz', '> == A\n>\n> x\n>\n> == B\n>\n> y', '- a\n\n  == A\n\n  x\n- b',
    ':: term\n: == A\n\n  x', '::: note\n== A\n\nx\n\n== B\n:::', '::: glossary\n== A\n\nx\n:::', '::: glossary\n{#A}\n- one\n:::', '== A\n\nx\n\n== A\n\ny',
    '== A\n\nsee </#Last> and [t](#Last)', '|= a |\n^ Table #: one\n\n== A\n\n|= b |\n^ Table #: two', '{#A}\np[^b]\n\nafter', '{#A}\n- one\n- two\n\nafter',
    '{#A}\n::: note\n== In\n\nx\n:::', '%% c\n\n== A\n\n{{ Other.crv }}\n\n%% d', '-{#A} one\n- two', '{#A}\n|= a |\n| b |',
  ]
  for (const body of bodies) for (const id of ['A', 'A-2', 'B', 'Last']) {
    const text = body + tail
    const extensions = previewExtensions(DEFAULT_EXTENSIONS)
    const { tree, diagnostics } = parseWithDiagnostics(`{{ embed.crv#${id} }}`, {
      positions: true, extensions: extensions.extensions, includes: (request) => request.from === undefined ? { text, id: 'embed.crv' } : { error: 'not-found' },
    })
    const expected = diagnostics.some((entry) => entry.path === '/children/0') ? null
      : render(tree, { rawHtml: false, extensions: extensions.extensions, renderers: extensions.renderers })
    assert.equal(renderCarveSection(text, id, DEFAULT_EXTENSIONS), expected, `${id} in ${body}`)
  }
})
