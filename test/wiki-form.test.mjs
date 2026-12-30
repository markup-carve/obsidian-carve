import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, render } from '@markup-carve/carve'
import { wikilinks } from '@markup-carve/carve/extensions'
import { renderCarve, wikilinkMatches } from '../dist-test/render.js'
import { extractMetadata, extractVaultMetadata, headingIdFromSource } from '../dist-test/metadata.js'
import { wikiInsertion } from '../dist-test/wiki-completion.js'
import { linkFormatEdit } from '../dist-test/editor-commands.js'
import { INTERNAL_SOURCE_DRAG, convertLegacyWiki, includePathForWikiTarget, preferChangedWikiBuffer, wikiDropFromTransfer, wikiDropSource } from '../dist-test/wiki-convert.js'
import { rewriteRenamedLinks } from '../dist-test/rename-links.js'
import { livePresentations } from '../dist-test/live-preview.js'
import { flattenDocument } from '../dist-test/flatten.js'
import { renderCarveWithIncludes } from '../dist-test/includes.js'
import { editOpaqueWithPrompts, sourceToVisualDocument } from '../dist-test/wysiwyg.js'

test('a canonical nested target leaves its alias outside the rename span', () => {
  const source = ':wiki[[foo|bar]]'
  const [match] = wikilinkMatches(source)
  assert.equal(match.target, '[foo')
  assert.equal(source.slice(match.targetStart, match.targetEnd), '[foo')
  assert.equal(source.slice(match.targetEnd), '|bar]]')
})

test('canonical nested brackets do not create an overlapping legacy link', () => {
  const source = ':wiki[[draft]] and [[Old]]'
  assert.deepEqual(wikilinkMatches(source).map(({ target, legacy }) => [target, legacy]), [['[draft]', false], ['Old', true]])
  assert.equal(convertLegacyWiki(source).text, ':wiki[[draft]] and :wiki[Old]')
  const wrapped = '[[:wiki[Note]]]'
  assert.deepEqual(wikilinkMatches(wrapped).map(({ target, legacy }) => [target, legacy]), [['Note', false]])
  assert.equal(convertLegacyWiki(wrapped).text, wrapped)
  assert.match(renderCarve(wrapped), /^<p>\[\[<a href="Note"/)
})

test('a plugin-written note renders the same links in the Reading view and standard carve-js wiki extension', () => {
  const completed = wikiInsertion('See [[Gui', 6, 9, 'Guide')
  const note = `See ${completed.insert} and :wiki[Guide#Start|the guide].\n`
  const standard = render(note, { rawHtml: false, ...wikilinks({ urlGenerator: (page) => page, cssClass: 'carve-wikilink' }) })
  assert.equal(renderCarve(note), standard)
  assert.match(standard, /href="Guide"[^>]*>Guide<\/a>/)
  assert.match(standard, /href="Guide#Start"[^>]*>the guide<\/a>/)
  const inserted = linkFormatEdit('Guide', 0, 5).changes[0].insert
  assert.equal(inserted, ':wiki[Guide]')
  assert.equal(renderCarve(inserted), render(inserted, { rawHtml: false, ...wikilinks({ urlGenerator: (page) => page, cssClass: 'carve-wikilink' }) }))
  const bracketed = linkFormatEdit('[draft]', 0, 7).changes[0].insert
  assert.equal(bracketed, ':wiki[\\[draft\\]]')
  assert.match(renderCarve(bracketed), /data-wikilink="\[draft\]"/)
})

test('the U-423 and U-424 conversion preserves labels, embeds, and literal source', () => {
  const source = '[[Page]] [[Main Page|home]] ![[Part]] `[[Code]]` \\[[Escaped]]\n'
  const result = convertLegacyWiki(source)
  assert.equal(result.text, ':wiki[Page] :wiki[Main Page|home] :wiki[Part]{embed} `[[Code]]` \\[[Escaped]]\n')
  assert.deepEqual([result.simple, result.labeled, result.includes, result.inlineEmbeds, result.unresolvedEmbeds], [1, 1, 0, 1, 0])
  assert.equal(convertLegacyWiki(result.text).edits.length, 0)
})

test('standalone legacy embeds become includes and heading ids resolve from the target note', () => {
  const target = '# Auto Heading\n\n{#custom}\n# Authored Heading\n\n{#block-id}\nA block.\n'
  assert.equal(headingIdFromSource(target, 'Auto Heading'), 'Auto-Heading')
  assert.equal(headingIdFromSource(target, 'custom'), 'custom')
  assert.equal(headingIdFromSource(target, 'Authored Heading'), 'custom')
  assert.equal(headingIdFromSource(target, 'block-id'), 'block-id')
  assert.equal(headingIdFromSource(target, 'Missing'), null)
  const source = '  ![[Part]]  \n![[dir/Part.md]]\n![[Part#Authored Heading]]\n![[Part#Missing]]\n![[Part|label]]\nSee ![[Part]]\n:wiki[Part]{embed}\n'
  const result = convertLegacyWiki(source, (name, heading) => name === 'Part' ? headingIdFromSource(target, heading) : null)
  assert.equal(result.text, '  {{ Part.crv }}  \n{{ dir/Part.md }}\n{{ Part.crv#custom }}\n:wiki[Part#Missing]{embed}\n:wiki[Part|label]{embed}\nSee :wiki[Part]{embed}\n:wiki[Part]{embed}\n')
  assert.deepEqual([result.simple, result.labeled, result.includes, result.inlineEmbeds, result.unresolvedEmbeds, result.labeledEmbeds], [0, 0, 3, 1, 1, 1])
  assert.equal(wikiDropSource('![[Part]]', true), '{{ Part.crv }}')
  assert.equal(wikiDropSource('![[Part]]', false), ':wiki[Part]{embed}')
  assert.equal(wikiDropSource('![[Part#Authored Heading]]', true, (_target, heading) => headingIdFromSource(target, heading)), '{{ Part.crv#custom }}')
  assert.equal(wikiDropSource('![[Part|label]]', true), ':wiki[Part|label]{embed}')
})

test('a converted include names the resolved file across folders', () => {
  const resolved = includePathForWikiTarget('Shared', 'docs/note.crv', 'Shared.crv')
  assert.equal(resolved, '/Shared.crv')
  assert.equal(convertLegacyWiki('![[Shared]]\n', undefined, () => resolved).text, '{{ /Shared.crv }}\n')
  assert.equal(wikiDropSource('![[Shared]]', true, undefined, () => resolved), '{{ /Shared.crv }}')
  const unresolved = convertLegacyWiki('![[Gone]]\n', undefined, () => null)
  assert.equal(unresolved.text, ':wiki[Gone]{embed}\n')
  assert.equal(unresolved.includes, 0)
  assert.equal(unresolved.unresolvedEmbeds, 1)
})

test('an inline id is not a section target for a converted embed', () => {
  const target = '[link](x){#foo}\n\n{#block-id}\nA block.\n'
  assert.equal(headingIdFromSource(target, 'foo'), null)
  assert.equal(headingIdFromSource(target, 'block-id'), 'block-id')
  assert.equal(convertLegacyWiki('![[Note#foo]]\n', (_target, heading) => headingIdFromSource(target, heading)).text, ':wiki[Note#foo]{embed}\n')
})

test('include paths with spaces are quoted for the Carve parser', () => {
  const converted = convertLegacyWiki('![[My Note#Auto Heading]]\n', (_target, heading) => heading === 'Auto Heading' ? 'Auto-Heading' : null)
  assert.equal(converted.text, '{{ "My Note.crv"#Auto-Heading }}\n')
  assert.deepEqual(parse(converted.text).children.map((node) => [node.type, node.path, node.section]), [['include', 'My Note.crv', 'Auto-Heading']])
  assert.equal(wikiDropSource('![[My Note]]', true), '{{ "My Note.crv" }}')
})

test('whole-vault conversion selects the open buffer with unsaved edits', () => {
  const cached = 'Saved [[Old]]\n'
  const stale = { getViewData: () => cached }
  const edited = { getViewData: () => 'Unsaved change [[Old]]\n' }
  assert.equal(preferChangedWikiBuffer([stale, edited], cached), edited)
  assert.equal(preferChangedWikiBuffer([stale], cached), stale)
})

test('internal source drags keep CodeMirror moves while vault-file drops convert', () => {
  const transfer = (marker, text) => ({ getData: (type) => type === INTERNAL_SOURCE_DRAG ? marker : type === 'text/plain' ? text : '' })
  assert.equal(wikiDropFromTransfer(transfer('1', '[[Old]]')), null)
  assert.equal(wikiDropFromTransfer(transfer('', '[[Old]]')), ':wiki[Old]')
  assert.equal(wikiDropFromTransfer(transfer('', 'notes/Guide.crv')), ':wiki[notes/Guide]')
})

test('a mixed note reads canonical wiki links and old links through their respective readers', () => {
  const html = renderCarve('See :wiki[Guide] and [[Old]].\n')
  assert.match(html, /href="Guide" class="carve-wikilink" data-wikilink="Guide"/)
  assert.match(html, /href="Old" class="carve-wikilink">Old<\/a>/)
})

test('canonical links are indexed, previewed, renamed, and can be dropped', () => {
  const source = ':wiki[Old#Top|Label] :wiki[Part]{embed} `:wiki[Code]`\n'
  assert.deepEqual(extractMetadata(source).links.map(({ target, label, embed }) => [target, label, embed]), [['Old', 'Label', false], ['Part', 'Part', true]])
  assert.deepEqual(wikilinkMatches(source).map(({ target, legacy }) => [target, legacy]), [['Old', false], ['Part', false]])
  const renamed = rewriteRenamedLinks(source, wikilinkMatches(source), 'note.crv', 'Old.crv', 'New.crv', (target) => target === 'Old' ? 'Old.crv' : null, (target) => target === 'New' ? 'New.crv' : null)
  assert.match(renamed, /^:wiki\[New#Top\|Label\]/)
  assert.equal(wikiDropSource('[[Old|Label]]'), ':wiki[Old|Label]')
  assert.equal(wikiDropSource('folder/New.crv'), ':wiki[folder/New]')
  assert.ok(livePresentations(':wiki[Old|Label]\n', []).some((item) => item.kind === 'widget' && item.target === 'Old'))
  const visual = sourceToVisualDocument(':wiki[Old|Label]\n')
  assert.equal(visual.opaque[0]?.source, ':wiki[Old|Label]')
  assert.equal(visual.semanticLoss, false)
})

test('escaped canonical targets keep the same target in the index, preview, and rename', () => {
  const source = ':wiki[Foo\\]Bar] and :wiki[Foo\\]Bar#Top|Label] and :wiki[[draft]].\n'
  assert.deepEqual(extractMetadata(source).links.map(({ target }) => target), ['Foo]Bar', 'Foo]Bar', '[draft]'])
  assert.deepEqual(wikilinkMatches(source).map(({ target, legacy }) => [target, legacy]), [['Foo]Bar', false], ['Foo]Bar', false], ['[draft]', false]])
  assert.ok(livePresentations(source, []).some((item) => item.kind === 'widget' && item.target === 'Foo]Bar' && item.label === '↗ Foo]Bar'))
  const renamed = rewriteRenamedLinks(source, wikilinkMatches(source), 'note.crv', 'Foo]Bar.crv', 'New.crv', (target) => target === 'Foo]Bar' ? 'Foo]Bar.crv' : null, (target) => target === 'New' ? 'New.crv' : null)
  assert.match(renamed, /^:wiki\[New\] and :wiki\[New#Top\|Label\] and :wiki\[\[draft\]\]/)
  const nestedRenamed = rewriteRenamedLinks(':wiki[[draft]]', wikilinkMatches(':wiki[[draft]]'), 'note.crv', '[draft].crv', 'New.crv', (target) => target === '[draft]' ? '[draft].crv' : null, (target) => target === 'New' ? 'New.crv' : null)
  assert.equal(nestedRenamed, ':wiki[New]')
  const bracketRenamed = rewriteRenamedLinks(':wiki[Old]', wikilinkMatches(':wiki[Old]'), 'note.crv', 'Old.crv', 'New]Bar.crv', (target) => target === 'Old' ? 'Old.crv' : null, (target) => target === 'New]Bar' ? 'New]Bar.crv' : null)
  assert.equal(bracketRenamed, ':wiki[New\\]Bar]')
  assert.match(renderCarve(bracketRenamed), /data-wikilink="New\]Bar"/)
  assert.equal(convertLegacyWiki(':wiki[[draft]]').text, ':wiki[[draft]]')
  assert.equal(wikiDropSource('New]Bar.crv'), ':wiki[New\\]Bar]')
  const standard = render(source, { rawHtml: false, ...wikilinks({ urlGenerator: (page) => page.split('/').map(encodeURIComponent).join('/'), cssClass: 'carve-wikilink' }) })
  assert.equal(renderCarve(source), standard)
})

test('canonical links in includes resolve relative to their own file and flatten with the same label', async () => {
  const files = new Map([['book/sub/child.crv', 'See :wiki[Sibling] and :wiki[Sibling#Top] and :wiki[Foo\\]Bar].\n'], ['book/sub/Sibling.crv', 'Sibling.\n'], ['book/sub/Foo]Bar.crv', 'Other.\n']])
  const gateway = { mtime: (path) => files.has(path) ? 1 : null, read: async (path) => files.get(path) }
  const source = '{{ sub/child.crv }}\n'
  const options = { sourcePath: 'book/root.crv', gateway }
  const preview = await renderCarveWithIncludes(source, options)
  assert.match(preview.html, /data-carve-origin="book\/sub\/child.crv"/)
  const flat = await flattenDocument(source, options)
  assert.match(flat.text, /:wiki\[\/book\/sub\/Sibling\|Sibling\]/)
  assert.match(flat.text, /:wiki\[\/book\/sub\/Sibling#Top\|Sibling#Top\]/)
  assert.match(flat.text, /:wiki\[\/book\/sub\/Foo\\\]Bar\|Foo\\\]Bar\]/)
  assert.match(renderCarve(flat.text), />Sibling<\/a>/)
})

test('conversion escapes heading fragments and drops keep .crv after a dotted name', () => {
  assert.equal(convertLegacyWiki('[[Page#A[B]]\n').text.includes(':wiki[Page#A\\[B'), true)
  assert.equal(wikiDropSource('notes/Guide.v1.crv'), ':wiki[notes/Guide.v1.crv]')
  assert.equal(wikiDropSource('notes/Guide.crv'), ':wiki[notes/Guide]')
})

test('an unfinished legacy link does not reach a later one', () => {
  const source = '[[draft\n\nSee [[Real|link]].\n'
  assert.equal(convertLegacyWiki(source).text, '[[draft\n\nSee :wiki[Real|link].\n')
  assert.deepEqual(wikilinkMatches(source).map(({ target, alias }) => [target, alias]), [['Real', 'link']])
  assert.match(renderCarve(source), /<p>\[\[draft<\/p>\s*<p>See <a href="Real"/)
  for (const line of ['[[draft [[Real]]', '[[a#b [[Real]]', '[[a|b [[Real]]']) assert.deepEqual(wikilinkMatches(line).map(({ target }) => target), ['Real'], line)
})

test('a backslash escape in a legacy link is not part of its target', () => {
  for (const [source, target] of [['[[\\/Rooted]]', '/Rooted'], ['[[a\\_b]]', 'a_b'], ['[[\\/Rooted#h\\*x|label]]', '/Rooted']]) {
    const [match] = wikilinkMatches(source)
    assert.equal(match.target, target)
    assert.equal(extractMetadata(source).links[0].target, target)
    assert.doesNotMatch(renderCarve(source), /%5C/)
    assert.equal(livePresentations(source, []).find((item) => item.kind === 'widget').target.split('#')[0], target)
  }
  assert.equal(convertLegacyWiki('[[\\/Rooted]] and [[A|b\\*c]]').text, ':wiki[/Rooted] and :wiki[A|b\\*c]')
  assert.match(renderCarve(':wiki[A|b\\*c]'), />b\*c<\/a>/)
})

test('a labeled legacy link in a table stays one cell when it is converted or renamed', () => {
  const cells = (text) => parse(text).children[0].children.flatMap((group) => group.children).map((row) => row.children.length)
  for (const source of ['| [[Old|label]] | b |\n', '| [[Old\\|label]] | b |\n', '|= [[Old|label]] |= b |\n']) {
    const converted = convertLegacyWiki(source).text
    assert.match(converted, /:wiki\[Old\\\|label\]/)
    assert.deepEqual(cells(converted), [2])
    assert.match(renderCarve(converted), /href="Old"[^>]*>label<\/a>/)
    const renamed = rewriteRenamedLinks(source, wikilinkMatches(source), 'note.crv', 'Old.crv', 'New.crv', (target) => target === 'Old' ? 'Old.crv' : null, (target) => target === 'New' ? 'New.crv' : null)
    assert.match(renamed, /:wiki\[New\\\|label\]/)
    assert.deepEqual(cells(renamed), [2])
  }
  assert.equal(convertLegacyWiki('x [[Old\\|label]] y').text, 'x :wiki[Old|label] y')
})

const PUNCTUATED = ["Don't", 'a -- b', 'wait...', '5 != 6', 'x => y', 'at :smile: time', '100%% sure', 'a *b* c', 'say `x`', '{=x=}', "it's [draft]", 'x /a b/ c', '1 +- 2', 'a_b']
const wikiTarget = (source) => wikilinkMatches(source)[0].target

test('a file name with quotes, dashes, dots or markup stays the link target', () => {
  for (const name of PUNCTUATED) {
    assert.equal(wikiTarget(wikiDropSource(`${name}.crv`)), name, name)
    assert.equal(wikiTarget(wikiInsertion('[[x', 2, 3, name).insert), name, name)
    assert.equal(wikiTarget(`:wiki[${wikiInsertion(':wiki[x', 6, 7, name).insert}`), name, name)
    const renamed = rewriteRenamedLinks('[[Old]] and :wiki[Old|l]', wikilinkMatches('[[Old]] and :wiki[Old|l]'), 'note.crv', 'Old.crv', `${name}.crv`, (target) => target === 'Old' ? 'Old.crv' : null, (target) => target === name ? `${name}.crv` : null)
    assert.deepEqual(wikilinkMatches(renamed).map(({ target }) => target), [name, name], renamed)
  }
  for (const name of ["Don't", 'a -- b', 'wait...', '5 != 6']) assert.equal(wikiTarget(convertLegacyWiki(`[[${name}]]`).text), name)
  assert.equal(wikiDropSource("Don't.crv"), ":wiki[Don\\'t]")
  assert.equal(wikiDropSource('notes/2026/Guide v1.2 (draft).crv'), ':wiki[notes/2026/Guide v1.2 (draft)]')
})

test('a converted table link can still be renamed inside its cell', () => {
  const source = '| :wiki[Old\\|label] | b |\n'
  assert.equal(wikiTarget(source), 'Old')
  const renamed = rewriteRenamedLinks(source, wikilinkMatches(source), 'note.crv', 'Old.crv', 'New.crv', (target) => target === 'Old' ? 'Old.crv' : null, (target) => target === 'New' ? 'New.crv' : null)
  assert.equal(renamed, '| :wiki[New\\|label] | b |\n')
  assert.equal(wikiInsertion(source, 8, 11, 'New').insert, 'New')
  assert.equal(wikiInsertion('| [[Old\\|label]] | b |', 4, 7, 'New').insert, ':wiki[New\\|label]')
})

test('the visual prompts keep an unchanged label as written', async () => {
  const keep = (source, answers = []) => editOpaqueWithPrompts({ kind: 'wikilink', source, standalone: false }, (_label, value) => answers.length ? answers.shift() : value)
  assert.equal(await keep('[[A|\\*b\\*]]'), ':wiki[A|\\*b\\*]')
  assert.equal(await keep(':wiki[A|\\*b\\*]'), ':wiki[A|\\*b\\*]')
  assert.equal(await keep(':wiki[Don\\\'t|x]'), ':wiki[Don\\\'t|x]')
  assert.equal(await keep('[[A\\|b]]'), ':wiki[A\\|b]')
  assert.equal(await keep(':wiki[A\\|b]', ['New', 'b']), ':wiki[New\\|b]')
  assert.equal(await keep('[[A|b]]', ['A', '*new*']), ':wiki[A|\\*new\\*]')
})

test('a task label keeps code that spells the same link', () => {
  const source = '- [ ] `[[Page|x]]` or [[Page|x]]\n'
  assert.equal(extractVaultMetadata(source).tasks[0].text, '[[Page|x]] or x')
})

test('flatten rebases a child link however its target and label are escaped', async () => {
  const names = ['A', "Don't", 'a -- b', 'x => y', 'wait...', '(draft)']
  const flat = async (child) => {
    const files = new Map([['book/sub/child.crv', child], ...names.map((name) => [`book/sub/${name}.crv`, 'Text.\n'])])
    return flattenDocument('{{ sub/child.crv }}\n', { sourcePath: 'book/root.crv', gateway: { mtime: (path) => files.has(path) ? 1 : null, read: async (path) => files.get(path) } })
  }
  for (const name of names) {
    for (const source of [convertLegacyWiki(`[[${name}]]`).text, convertLegacyWiki(`[[${name}|l]]`).text]) {
      const result = await flat(`see ${source}\n`)
      const [match] = wikilinkMatches(result.text)
      assert.equal(match.target, `/book/sub/${name}`, source)
      assert.equal(match.alias, source.includes('|') ? 'l' : name, source)
      assert.equal(result.ambiguous.length, 0)
    }
  }
  assert.equal(wikilinkMatches((await flat('see :wiki[A|a\\*b\\*]\n')).text)[0].alias, 'a*b*')
  assert.equal(wikilinkMatches((await flat('see :wiki[A|a\\.\\.\\.b]\n')).text)[0].alias, 'a...b')
  assert.equal(wikilinkMatches((await flat('see :wiki[A#`p|q`] and `x` z\n')).text)[0].alias, 'q')
  assert.match((await flat('see :wiki[A|:smile: x]\n')).text, /\|:smile: x\]/)
  assert.equal(wikilinkMatches((await flat("see :wiki[A|it's]\n")).text)[0].alias, 'it\u2019s')
})

test('escaping a long run of comparison signs stays linear', () => {
  const started = performance.now()
  for (const part of ['<', '!<>', '-', '.', '/', ':', '%', '+']) convertLegacyWiki(`[[${part.repeat(60000)}]]`)
  assert.ok(performance.now() - started < 5000)
})

test('an escaped fragment, an unchanged target and a heading completion keep the link', async () => {
  const rename = (source) => rewriteRenamedLinks(source, wikilinkMatches(source), 'note.crv', 'Old.crv', 'New.crv', (target) => target === 'Old' ? 'Old.crv' : null, (target) => target === 'New' ? 'New.crv' : null)
  assert.deepEqual(wikilinkMatches(rename(':wiki[Old\\#sec|lab]')).map(({ target, fragment, alias }) => [target, fragment, alias]), [['New', '#sec', 'lab']])
  const keep = (source, answers = []) => editOpaqueWithPrompts({ kind: 'wikilink', source, standalone: false }, (_label, value) => answers.length ? answers.shift() : value)
  for (const source of [":wiki[Don't|x]", ':wiki[a -- b]', ':wiki[*A*|x]', ':wiki[A\\|b]']) assert.equal(await keep(source), source)
  assert.equal(await keep(':wiki[A\\|b]', ['A', 'x|y']), ':wiki[A\\|x\\|y]')
  assert.equal(wikiInsertion("[[Don't#H]]", 8, 9, 'Head', true).insert, ":wiki[Don\\'t#Head]")
  assert.equal(wikiInsertion('[[a \\-- b#H]]', 10, 11, 'Head', true).insert, ':wiki[a \\-\\- b#Head]')
  assert.equal(wikiDropSource("![[Don\\'t]]", true), "{{ Don't.crv }}")
})

test('a task label keeps bracketed code and math next to a link', () => {
  assert.equal(extractVaultMetadata('- [ ] `[[[Page|x]]` or [[Page|x]]\n').tasks[0].text, '[[[Page|x]] or x')
  assert.equal(extractVaultMetadata('- [ ] $`[[Page|x]]` or [[Page|x]]\n').tasks[0].text, '[[Page|x]] or x')
})

test('a backslash in a name, fragment or label survives', async () => {
  const keep = (source, answers = []) => editOpaqueWithPrompts({ kind: 'wikilink', source, standalone: false }, (_label, value) => answers.length ? answers.shift() : value)
  for (const source of [':wiki[A#dir\\\\]', ':wiki[C:\\\\]', ':wiki[A#dir\\\\|x]']) assert.equal(await keep(source), source)
  assert.equal(await keep(':wiki[A#dir\\\\]', ['A#dir\\', 'lab']), ':wiki[A#dir\\\\|lab]')
  assert.equal(await keep(':wiki[A|b]', ['A', 'x\\/y']), ':wiki[A|x\\\\/y]')
  assert.equal(wikiInsertion('[[A#x]]', 4, 5, 'Regex \\/ use', true).insert, ':wiki[A#Regex \\\\/ use]')
  assert.equal(convertLegacyWiki('[[A#a\\\\/b]]').text, ':wiki[A#a\\\\/b]')
})
