import assert from 'node:assert/strict'
import test from 'node:test'
import { render as carveToHtml } from '@markup-carve/carve'
import { extractMetadata, headingIdFromSource, withCrvExtension } from '../dist-test/metadata.js'
import { renderCarve, rewriteWikiSyntax, safeDecodeURIComponent } from '../dist-test/render.js'
import { appendOpaqueConstruct, editOpaqueWithPrompts, normalizeVisualHtml, sourceToVisualDocument, updateOpaqueConstruct, visualHtmlToSource } from '../dist-test/wysiwyg.js'

test('the renderer produces Obsidian-ready HTML', () => {
  const html = carveToHtml('# Human markup\n\nA *strong* idea and [link](https://example.com).', { rawHtml: false })
  assert.match(html, /<h1[^>]*>Human markup<\/h1>/)
  assert.match(html, /<strong>strong<\/strong>/)
  assert.match(html, /href="https:\/\/example.com"/)
})

test('raw HTML is disabled on the plugin path', () => {
  const html = renderCarve('<script>alert(1)</script>')
  assert.doesNotMatch(html, /<script>/)
})

test('the published engine renders a heading, table, symbols and a language fence through the plugin', () => {
  const source = '= Release check\n\n|= Name |= Qty |\n| Apple | 2 |\n\n--> <==> <=>\n\n```js\nconst x = 1\n```\n'
  const html = renderCarve(source)
  assert.match(html, /<section id="Release-check">/)
  assert.match(html, /<th scope="col">Name<\/th>/)
  assert.match(html, /<td>Apple<\/td>/)
  assert.match(html, /<p>→ ⇔ &lt;=&gt;<\/p>/)
  assert.match(html, /<code class="language-js">const x = 1/)
})

test('wikilinks and embeds become safe Carve links with plugin markers', () => {
  const rewritten = rewriteWikiSyntax('See [[Guide|the guide]] and ![[Excerpt]].')
  assert.match(rewritten, /:wiki\[Guide\|the guide\]/)
  assert.match(rewritten, /:wiki\[Excerpt\]\{embed\}/)
})

test('metadata extracts frontmatter, headings, tags, and vault links', () => {
  const metadata = extractMetadata('---\ntitle: Demo\n---\n\n# Heading\n\n#carve [[Guide]] ![[Part]]\n')
  assert.equal(metadata.properties.title, 'Demo')
  assert.equal(metadata.headings[0].text, 'Heading')
  assert.deepEqual(metadata.tags, ['carve'])
  assert.deepEqual(metadata.links.map(({ target, embed }) => [target, embed]), [['Guide', false], ['Part', true]])
  assert.equal(withCrvExtension('Guide'), 'Guide.crv')
  assert.equal(withCrvExtension('Guide#part'), 'Guide.crv#part')
})

test('TOML, JSON, and malformed properties stay inspectable', () => {
  assert.equal(extractMetadata('---toml\ntitle = "TOML"\n---\n').properties.title, 'TOML')
  assert.equal(extractMetadata('---json\n{"title":"JSON"}\n---\n').properties.title, 'JSON')
  assert.equal(extractMetadata('---json\n{broken\n---\n').properties.parseError, true)
})

// The 0.2 writer spells a heading with `=` (C2-W-035), so the canonical fixtures below use it.
test('visual editing round-trips common blocks and formatting', () => {
  const visual = sourceToVisualDocument('= Hello\n\nA *strong* idea.\n\n- one\n- two\n')
  assert.equal(visual.canonicalizes, false)
  const edited = visualHtmlToSource(visual.html.replace('>strong<', '>clear<'), visual.frontmatter)
  assert.match(edited.source, /A \*clear\* idea\./)
  assert.match(edited.source, /- one\n- two/)
})

test('a `#` heading canonicalizes to `=` without semantic loss (C2-W-035)', () => {
  const visual = sourceToVisualDocument('{#id .wide}\n# Hello\n\nText\n')
  assert.equal(visual.semanticLoss, false)
  assert.equal(visual.canonicalizes, true)
  assert.equal(visual.canonicalBody, '{#id .wide}\n= Hello\n\nText\n')
})

test('visual editing preserves frontmatter bytes outside the editable surface', () => {
  const source = '---toml\r\ntitle = "Human"\r\n---\r\n= Hello\n'
  const visual = sourceToVisualDocument(source)
  assert.equal(visual.frontmatter, '---toml\r\ntitle = "Human"\r\n---\r\n')
  assert.equal(visualHtmlToSource(visual.html, visual.frontmatter).source, source)
})

test('visual editing keeps every frontmatter opener the engine accepts out of the body', () => {
  for (const [source, frontmatter] of [
    ['--- toml\ntitle = "Spaced"\n---\n= Hello\n', '--- toml\ntitle = "Spaced"\n---\n'],
    ['---json5\n{title: "Other"}\n---\n= Hello\n', '---json5\n{title: "Other"}\n---\n'],
    ['---\ntitle: "😀 ä"\n---\n= Hello\n', '---\ntitle: "😀 ä"\n---\n'],
  ]) {
    const visual = sourceToVisualDocument(source)
    assert.equal(visual.frontmatter, frontmatter, source)
    assert.doesNotMatch(visual.html, /<hr/, source)
    assert.equal(visualHtmlToSource(visual.html, visual.frontmatter).source, source)
  }
})

test('a lone CR ends no line, so CR-only front matter is body text (C2-B-010)', () => {
  assert.equal(sourceToVisualDocument('---\rtitle: x\r---\r= Hello\n').frontmatter, '')
})

test('visual editing takes a closer at the end of the file into the frontmatter', () => {
  assert.equal(sourceToVisualDocument('---\ntitle: x\n---').frontmatter, '---\ntitle: x\n---')
})

test('visual editing leaves a document without frontmatter whole', () => {
  for (const source of ['***\n\nText\n', '--- not a token\n\nText\n']) assert.equal(sourceToVisualDocument(source).frontmatter, '', source)
})

test('visual editing keeps an unclosed first-line frontmatter out of the editable body (markup-carve/carve#5016)', () => {
  const source = '---\ntitle: x\n\nBody\n'
  const visual = sourceToVisualDocument(source)
  assert.equal(visual.frontmatter, source)
  assert.equal(visual.body, '')
  assert.doesNotMatch(visual.html, /<hr/)
})

test('visual table caret placeholders never enter Carve source', () => {
  // The placeholder element is editor chrome; the empty table row is content.
  const edited = visualHtmlToSource('<table><tr><th>A</th></tr><tr><td><br data-carve-placeholder=""></td></tr></table>')
  assert.doesNotMatch(edited.source, /\\\n|placeholder/)
  // A leading row of <th> cells in a table with no <thead> is the head (C2-M-037).
  assert.equal(edited.source, '|= A |\n| |\n')
  assert.deepEqual(edited.diagnostics, [])
})

test('an empty task beside a plain list item does not lock visual editing', () => {
  const source = '- a\n- [ ] \n'
  const visual = sourceToVisualDocument(source)
  assert.equal(visual.semanticLoss, false)
  assert.equal(visualHtmlToSource(visual.html).source.trimEnd(), source.trimEnd())
})

test('visual table selection state never enters Carve source', () => {
  const edited = visualHtmlToSource('<table><tr><td class="human is-carve-selected">A</td><td class="is-carve-selected">B</td></tr></table>')
  assert.doesNotMatch(edited.source, /is-carve-selected/)
  assert.match(edited.source, /human/)
})

test('visual table alignment survives import as Carve cell semantics', () => {
  const result = visualHtmlToSource('<table><tbody><tr><td align="center">A</td><td>B</td></tr><tr><td align="center">C</td><td>D</td></tr></tbody></table>')
  // A column whose cells all show one alignment gives it to the column (C2-M-040).
  assert.equal(result.source, '{aligns=center}\n| A | B |\n| C | D |\n')
  assert.deepEqual(result.diagnostics, [])
})

test('empty visual rows become ordinary source spacing, not hard breaks', () => {
  const html = '<div><br></div><ul><li>sdfdsf</li><li>sdfsdf</li></ul><p><br></p>'
  assert.equal(visualHtmlToSource(html).source, '- sdfdsf\n- sdfsdf\n')
  assert.doesNotMatch(visualHtmlToSource(html).source, /^\\$/m)
  assert.equal(normalizeVisualHtml('<p>a<br>b</p>'), '<p>a<br>b</p>')
  assert.equal(visualHtmlToSource('<p>a<br>b</p>').source, 'a\\\nb\n')
})

test('visual safety audit keeps the complete Carve element surface lossless', () => {
  const lossless = {
    paragraph: 'Plain text\n', heading: '# Heading\n', inline: '/italic/ *bold* _under_ ~strike~ =mark= `code`\n',
    scripts: '{^super^} {,sub,}\n', link: '[label](https://example.com)\n', image: '![alt](image.png)\n',
    list: '- one\n- [x] done\n', quote: '> quote\n', definitionList: ':: term\n:  definition\n',
    table: '|= A |= B |\n| x | y |\n', figure: '![alt](image.png)\n^ Caption\n', thematicBreak: '***\n',
    hardBreak: 'one\\\ntwo\n', codeBlock: '```js\nconst x = 1\n```\n', math: 'Inline $`x`\n', frontmatter: '---\ntitle: T\n---\n# H\n',
  }
  const protectedIslands = {
    admonition: '::: note "Title"\nbody\n:::\n',
    div: '::: custom\nbody\n:::\n', lineBlock: '::: |\nline one\n line two\n:::\n',
    footnote: 'Text[^a]\n\n[^a]: note\n', inlineFootnote: 'Text^[note]\n', attributes: '{#id .wide}\n= Heading\n',
    abbreviation: '*[HTML]: HyperText Markup Language\n\nHTML\n',
    comments: 'before {% hidden %} after\n\n%% hidden\n', criticMarkup: '{+inserted+} {-deleted-} {~old~>new~} {#comment#}\n',
    raw: '`<b>x</b>`{=html}\n', wikilink: '[[Note|label]]\n', embed: '![[Note]]\n', tagMention: '#tag @user\n',
  }
  for (const [name, source] of Object.entries(lossless)) assert.equal(sourceToVisualDocument(source).semanticLoss, false, name)
  for (const [name, source] of Object.entries(protectedIslands)) {
    const visual = sourceToVisualDocument(source)
    assert.equal(visual.semanticLoss, false, name)
    assert.ok(visual.opaque.length > 0, name)
    assert.equal(visualHtmlToSource(visual.html, visual.frontmatter, visual.opaque).source, source, name)
  }
})

test('visual edits around protected constructs preserve their exact authored bytes', () => {
  const source = 'before {% hidden <value> %} after\n\n::: note "Title"\nbody\n:::\n'
  const visual = sourceToVisualDocument(source)
  assert.match(visual.html, /contenteditable="false"/)
  assert.match(visual.html, /hidden &lt;value&gt;/)
  const edited = visual.html.replace('before ', 'edited ').replace(' after', ' afterwards')
  assert.equal(visualHtmlToSource(edited, visual.frontmatter, visual.opaque).source, 'edited {% hidden <value> %} afterwards\n\n::: note "Title"\nbody\n:::\n')
})

test('protected constructs can be explicitly edited without exposing their placeholder', () => {
  const visual = sourceToVisualDocument('before {% old %} after\n')
  const updated = updateOpaqueConstruct(visual.opaque, 0, '{% new exact comment %}')
  assert.match(updated.label, /new exact comment/)
  assert.equal(visualHtmlToSource(visual.html, visual.frontmatter, visual.opaque).source, 'before {% new exact comment %} after\n')
})

test('new advanced constructs can be inserted into a visual document losslessly', () => {
  const visual = sourceToVisualDocument('Before\n')
  const created = appendOpaqueConstruct(visual.opaque, 'math', '$`x + y`', 'CARVEOPAQUE0X9F3A')
  assert.equal(created.index, 0)
  assert.notEqual(created.item.token, 'CARVEOPAQUE0X9F3A')
  const html = `${visual.html}<carve-opaque data-carve-opaque="0"></carve-opaque>`
  assert.equal(visualHtmlToSource(html, visual.frontmatter, visual.opaque).source, 'Before\n\n$`x + y`\n')
})

test('renderer-owned heading sections do not create visual import warnings', () => {
  const visual = sourceToVisualDocument('= Heading\n\nParagraph.\n')
  assert.deepEqual(visual.diagnostics, [])
  assert.equal(visual.canonicalizes, false)
})

test('math and Mermaid are protected as lossless rich visual widgets', () => {
  const source = 'Inline $`x + y`\n\n```mermaid\ngraph TD\nA --> B\n```\n'
  const visual = sourceToVisualDocument(source)
  assert.deepEqual(visual.opaque.map((item) => item.kind), ['math', 'mermaid'])
  assert.match(visual.html, /class="math inline"/)
  assert.match(visual.html, /language-mermaid/)
  assert.equal(visualHtmlToSource(visual.html, '', visual.opaque).source, source)
})

test('protected constructs expose construct-aware visual editing fields', async () => {
  const callout = sourceToVisualDocument('::: note "Old"\nBody\n:::\n').opaque[0]
  const answers = ['warning', 'New title', 'New body']
  assert.equal(await editOpaqueWithPrompts(callout, () => answers.shift()), '::: warning "New title"\nNew body\n:::')
  const link = sourceToVisualDocument('[[Old|Label]]\n').opaque[0]
  const linkAnswers = ['New', 'Readable']
  assert.equal(await editOpaqueWithPrompts(link, () => linkAnswers.shift()), ':wiki[New|Readable]')
  const embed = sourceToVisualDocument('![[Old]]\n').opaque[0]
  assert.equal(await editOpaqueWithPrompts(embed, (_label, value) => value === 'Old' ? 'New' : ''), '{{ New.crv }}')
  const math = sourceToVisualDocument('$`x`\n').opaque[0]
  assert.equal(await editOpaqueWithPrompts(math, () => 'x + y'), '$`x + y`')
})

test('a wikilink target with spaces or parentheses still renders as a link', () => {
  const html = renderCarve('See [[My Note]], [[Note (draft)]] and [[My Note#Some Heading|there]].\n')
  assert.match(html, /<a href="My%20Note" class="carve-wikilink">My Note<\/a>/)
  assert.match(html, /<a href="Note%20%28draft%29" class="carve-wikilink">Note \(draft\)<\/a>/)
  assert.match(html, /<a href="My%20Note#Some%20Heading" class="carve-wikilink">there<\/a>/)
  assert.equal(safeDecodeURIComponent('My%20Note'), 'My Note')
})

test('an embed with a spaced target keeps a resolvable marker', () => {
  const html = renderCarve('![[My Embed]]\n')
  assert.match(html, /class="carve-embed" data-carve-embed="My%20Embed"/)
})

test('wiki syntax inside code, comments, math and after an escape stays literal', () => {
  const source = 'Code `[[A]]` and \\[[B]] and $`[[C]]` here.\n\n%% [[D]] %%\n\n```\n[[E]]\n```\n\n[[F]]\n'
  const rewritten = rewriteWikiSyntax(source)
  assert.equal(rewritten, source.replace('[[F]]', ':wiki[F]'))
  const html = renderCarve(source)
  assert.match(html, /<code>\[\[A\]\]<\/code>/)
  assert.match(html, /<code>\[\[E\]\]\n<\/code>/)
  assert.doesNotMatch(html, /href="[ABCDE]"/)
})

test('a wikilink followed by attributes keeps them', () => {
  // The id is written before the class in 0.2 (C2-H-009).
  assert.match(renderCarve('x [[A]]{#id} y\n'), /<a href="A" id="id" class="carve-wikilink">A<\/a>/)
  assert.deepEqual(extractMetadata('x [[A]]{#id} y\n').links.map(({ target }) => target), ['A'])
})

test('wikilink offsets survive astral characters before them', () => {
  assert.equal(rewriteWikiSyntax('😀 `x` [[A]]'), '😀 `x` :wiki[A]')
})

test('metadata takes tags and wikilinks from the document, not from code or comments', () => {
  const source = '---\ntags: [[X]]\n---\n\n#real [[Guide]]\n\n`#code [[InCode]]`\n\n%% #hidden [[Hidden]] %%\n\n```\n#fenced [[Fenced]]\n```\n'
  const metadata = extractMetadata(source)
  assert.deepEqual(metadata.tags, ['real'])
  assert.deepEqual(metadata.links.map(({ target }) => target), ['Guide'])
})

test('a malformed percent sequence decodes to itself instead of throwing', () => {
  assert.equal(safeDecodeURIComponent('50%off'), '50%off')
  assert.equal(safeDecodeURIComponent('%E0%A4%A'), '%E0%A4%A')
})

test('heading text includes tags, mentions and wiki labels', () => {
  for (const [source, text] of [['= #work', '#work'], ['= @Mike', '@Mike'], ['= :wiki[Foo|Dept]', 'Dept'], ['= Foo #tag', 'Foo #tag'], ['= *#work* now', '#work now']]) assert.equal(extractMetadata(source).headings[0].text, text)
  assert.equal(headingIdFromSource('= #work', '#work'), 'work')
})
