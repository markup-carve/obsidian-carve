import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '@markup-carve/carve'
import { markdownToCarve, availableNotePath, currentConversionSource, folderLossLines, replaceConvertedNote } from '../dist-test/markdown-convert.js'

test('resolves cross-folder wiki includes from the source note', () => {
  const result = markdownToCarve('![[B/Note.crv]]', { sourcePath: 'A/Source.md', resolvePath: () => 'B/Note.crv' })
  assert.match(result.source, /\{\{ \/B\/Note\.crv \}\}/)
  assert.deepEqual(result.losses, [])
})

test('keeps indented code in lists and quotes literal', () => {
  for (const source of ['- item\n\n      %%hidden%%\n      ![[photo.png]]\n', '> item\n>\n>     %%hidden%%\n>     ![[photo.png]]\n']) {
    const result = markdownToCarve(source)
    assert.match(result.source, /%%hidden%%/)
    assert.match(result.source, /!\[\[photo\.png\]\]/)
    assert.doesNotMatch(result.source, /\{% hidden %\}/)
    assert.deepEqual(result.losses, [])
  }
})

test('restores a note path when replacement content cannot be written', async () => {
  const file = { path: 'A/Note.md', content: 'original' }
  const names = []
  await assert.rejects(replaceConvertedNote(file, 'A/Note.crv', 'converted', async (note, path) => { note.path = path; names.push(path) }, async () => { throw new Error('write failed') }), /write failed/)
  assert.equal(file.path, 'A/Note.md')
  assert.equal(file.content, 'original')
  assert.deepEqual(names, ['A/Note.crv', 'A/Note.md'])
})

test('lists the first five losses for each folder note', () => {
  assert.deepEqual(folderLossLines([{ path: 'A.md', losses: ['one', 'two', 'three', 'four', 'five', 'six'] }, { path: 'B.md', losses: ['other'] }]), ['A.md: 6 losses', '  one', '  two', '  three', '  four', '  five', '  +1 more', 'B.md: 1 losses', '  other'])
})

test('imports Obsidian Markdown constructs and leaves code alone', () => {
  const source = '---\ntitle: Note\n---\n\n# Heading\n\n[[Note]] [[Note|Label]] ![[Note]]\n\n> [!note] Title\n> Body\n\n==bright== $x$\n\n%%inline%%\n\n%%\nblock\n%%\n\n`[[Code]]`\n\n```\n[[Fence]]\n```\n'
  const result = markdownToCarve(source)
  assert.match(result.source, /^---\ntitle: Note\n---/)
  assert.match(result.source, /:wiki\[Note\] :wiki\[Note\|Label\] :wiki\[Note\]\{embed\}/)
  assert.match(result.source, /::: note \"Title\"\nBody\n:::/)
  assert.match(result.source, /\{=bright=\} \$`x`/)
  assert.match(result.source, /\{% inline %\}/)
  assert.match(result.source, /^%% block$/m)
  assert.match(result.source, /`\[\[Code\]\]`/)
  assert.match(result.source, /```\n\[\[Fence\]\]\n```/)
  assert.deepEqual(result.losses, [])
})

test('converts comments inside a sentence and leaves them in code', () => {
  const result = markdownToCarve('a %%x%% b `%%kept%%`\n')
  assert.match(result.source, /^a \{% x %\} b `%%kept%%`/)
})

test('preserves comments and embeds inside multiline code spans', () => {
  const source = '`first\n%%hidden%%\n![[photo.png]]\nlast` outside %%visible%% ![[shown.png]]\n'
  const result = markdownToCarve(source)
  assert.match(result.source, /`first %%hidden%% !\[\[photo\.png\]\] last`/)
  assert.match(result.source, /\{% visible %\}/)
  assert.match(result.source, /!\[shown\.png\]\(shown\.png\)/)
  assert.deepEqual(result.losses, [])
})

test('leaves block comment markers inside fences alone', () => {
  const result = markdownToCarve('```\n%%\ninside\n%%\n```\n\n%%\noutside\n%%\n')
  assert.match(result.source, /```\n%%\ninside\n%%\n```/)
  assert.match(result.source, /^%% outside$/m)
})

test('preserves a comment spanning paragraph breaks', () => {
  const result = markdownToCarve('%%\nsecret\n\nmore\n%%')
  assert.match(result.source, /^%% secret$/m)
  assert.match(result.source, /^%% more$/m)
  assert.doesNotMatch(result.source, /^(?:secret|more)$/m)
  assert.deepEqual(result.losses, [])
})

test('preserves an inline comment spanning paragraph breaks', () => {
  const result = markdownToCarve('Before %%secret\n\nmore%% after')
  assert.doesNotMatch(result.source, /%%secret|more%%/)
  assert.match(result.source, /\{% secret more %\}/)
  assert.deepEqual(result.losses, [])
})

test('retains the full wiki alias after an escaped pipe', () => {
  const result = markdownToCarve('[[Note|A\\|B]]')
  assert.match(result.source, /:wiki\[Note\|A\\?\|B\]/)
  assert.deepEqual(result.losses, [])
})

test('converts wiki links and image embeds inside table cells', () => {
  const result = markdownToCarve('| Link | Image |\n| --- | --- |\n| [[Note]] | ![[photo.png]] |')
  assert.match(result.source, /:wiki\[Note\]/)
  assert.match(result.source, /!\[photo.png\]\(photo.png\)/)
  assert.deepEqual(result.losses, [])
})

test('reports a dropped or degraded import construct', () => {
  const result = markdownToCarve('[bad](javascript:alert(1))')
  assert.ok(result.losses.length > 0)
})

test('chooses a free note name', () => {
  const existing = new Set(['Folder/Note.crv', 'Folder/Note 1.crv'])
  assert.equal(availableNotePath('Folder/Note.crv', (path) => existing.has(path)), 'Folder/Note 2.crv')
  assert.equal(availableNotePath('Folder/New.md', (path) => existing.has(path)), 'Folder/New.md')
})

test('keeps a labeled standalone embed as a wiki embed', () => {
  const result = markdownToCarve('![[Note|Alias]]\n')
  assert.match(result.source, /:wiki\[Note\|Alias\]\{embed\}/)
  assert.doesNotMatch(result.source, /\{\{/)
})

test('keeps malformed percent escapes in Markdown links', () => {
  const result = markdownToCarve('[link](foo%ZZ.md)', { sourcePath: 'Note.md', resolvePath: () => null })
  assert.match(result.source, /foo%ZZ.md/)
})

test('imports formatted callout titles without moving them into the body', () => {
  const result = markdownToCarve('> [!note] **Important**\n> Body')
  assert.match(result.source, /::: note "\*Important\*"\nBody\n:::/)
  assert.deepEqual(result.losses, [])
})

test('imports image embeds as images and other file embeds as links', () => {
  const result = markdownToCarve('![[photo a.png]] ![[diagram.svg|Chart]] ![[file.pdf]]')
  assert.match(result.source, /!\[photo a.png\]\(photo%20a.png\)/)
  assert.match(result.source, /!\[Chart\]\(diagram.svg\)/)
  assert.match(result.source, /\[file.pdf\]\(file.pdf\)/)
  assert.deepEqual(result.losses, ['embed of file.pdf converted to a link'])
})

test('encodes parentheses in generated image destinations', () => {
  const result = markdownToCarve('![[image).png]] ![[image(1.png]]')
  assert.match(result.source, /image%29.png/)
  assert.match(result.source, /image%281.png/)
})

test('imports image sizes as rendered Carve attributes', async () => {
  const { parse, render } = await import('@markup-carve/carve')
  const result = markdownToCarve('![[photo.png|640]] ![[photo.png|640x480]] ![[photo.png|Portrait]]')
  assert.match(result.source, /!\[photo.png\]\(photo.png\)\{width=640\}/)
  assert.match(result.source, /!\[photo.png\]\(photo.png\)\{width=640 height=480\}/)
  assert.match(result.source, /!\[Portrait\]\(photo.png\)/)
  const html = render(parse(result.source))
  assert.match(html, /width="640"/)
  assert.match(html, /height="480"/)
  assert.deepEqual(result.losses, [])
})

test('keeps links to Markdown notes explicit when resolved', () => {
  const result = markdownToCarve('[[Other#H|Label]] [[Converted]]', { resolve: (target) => target === 'Other' ? 'markdown' : 'carve' })
  assert.match(result.source, /:wiki\[Other.md#H\|Label\] :wiki\[Converted\]/)
})

test('converts embeds of Markdown notes to ordinary links', () => {
  const result = markdownToCarve('![[Other]]\nInline ![[Sub/Other.md|Read this]]', { resolve: () => 'markdown' })
  assert.match(result.source, /\[Other.md\]\(Other.md\)/)
  assert.match(result.source, /\[Read this\]\(Sub\/Other.md\)/)
  assert.doesNotMatch(result.source, /\{embed\}/)
  assert.deepEqual(result.losses, ['embed of Other.md converted to a link', 'embed of Sub/Other.md converted to a link'])
})

test('keeps section fragments on links replacing Markdown embeds', () => {
  const result = markdownToCarve('![[Other#Section|Read]]', { resolve: () => 'markdown' })
  assert.match(result.source, /\[Read\]\(Other.md#Section\)/)
  assert.deepEqual(result.losses, ['embed of Other.md converted to a link'])
})

test('reports standalone section embeds that cannot become includes', () => {
  const result = markdownToCarve('![[Other#Heading]]\n')
  assert.match(result.source, /:wiki\[Other#Heading\]\{embed\}/)
  assert.deepEqual(result.losses, ['1 section embeds kept as link embeds'])
})

test('protects code spans opened after an even run of backslashes', () => {
  const result = markdownToCarve('\\\\`%%hidden%% ![[photo.png]]` %%visible%%')
  assert.match(result.source, /`%%hidden%% !\[\[photo\.png\]\]`/)
  assert.match(result.source, /\{% visible %\}/)
  assert.deepEqual(result.losses, [])
})

test('reports lost callout fold state', () => {
  const result = markdownToCarve('> [!note]- Title\n> Body\n\n> [!tip]+ More\n> Text')
  assert.match(result.source, /::: note "Title"\nBody\n:::/)
  assert.match(result.source, /::: tip "More"\nText\n:::/)
  assert.deepEqual(result.losses, ['callout fold state dropped', 'callout fold state dropped'])
})

test('imports bare quote markers as blank callout lines', () => {
  const result = markdownToCarve('> [!note]\n> first\n>\n> second')
  assert.match(result.source, /::: note\nfirst\n\nsecond\n:::/)
  assert.deepEqual(result.losses, [])
})

test('keeps nested quotes and lazy continuation inside callouts', () => {
  const result = markdownToCarve('> [!note]\n> Outer\n> > Nested\n> After\nlazy continuation')
  assert.match(result.source, /::: note\nOuter\n\n> Nested\n\nAfter\nlazy continuation\n:::/)
})

test('reports unsupported callout kinds and uses a recognized admonition', () => {
  for (const kind of ['question', 'todo', 'bug']) {
    const result = markdownToCarve(`> [!${kind}]\n> Body`)
    assert.match(result.source, /::: note\nBody\n:::/)
    assert.deepEqual(result.losses, [`callout kind ${kind} converted to note`])
  }
})

test('keeps embed text inside raw HTML tags literal', () => {
  const result = markdownToCarve('<span title="![[photo.png]]">text</span>')
  assert.doesNotMatch(result.source, /!\[photo\.png\]\(photo\.png\)/)
  assert.match(result.source, /!\[\[photo\.png\]\]/)
})

test('uses the active editor buffer for the matching note', async () => {
  let reads = 0
  const read = async () => { reads++; return 'saved' }
  assert.equal(await currentConversionSource('Note.md', 'Note.md', () => 'unsaved', read), 'unsaved')
  assert.equal(reads, 0)
  assert.equal(await currentConversionSource('Note.md', 'Other.md', () => 'other buffer', read), 'saved')
  assert.equal(reads, 1)
})

test('keeps indented Markdown code out of preprocessing', () => {
  const result = markdownToCarve('Before\n\n    > [!note] Title\n    %%hidden%%\n    ![[image.png]]\n\nAfter')
  assert.match(result.source, /```\n> \[!note\] Title\n%%hidden%%\n!\[\[image.png\]\]\n```/)
  assert.deepEqual(result.losses, [])
})

test('does not close a fence with trailing text', () => {
  const result = markdownToCarve('```\n``` not a close\n> [!note] Hidden\n%%hidden%%\n![[image.png]]\n```\n')
  assert.match(result.source, /``` not a close\n> \[!note\] Hidden\n%%hidden%%\n!\[\[image.png\]\]/)
  assert.deepEqual(result.losses, [])
})

test('folder source reads use an unsaved active buffer', async () => {
  const { readFolderConversionSources } = await import('../dist-test/markdown-convert.js')
  const files = [{ path: 'A.md' }, { path: 'B.md' }]
  const result = await readFolderConversionSources(files, new Map([['A.md', [() => 'saved A.md', () => 'unsaved A']], ['B.md', [() => 'unsaved B']]]), async (file) => `saved ${file.path}`)
  assert.deepEqual(result.sources.map(({ source }) => source), ['unsaved A', 'unsaved B'])
})

test('folder conversion set excludes notes that failed to read', async () => {
  const { readFolderConversionSources } = await import('../dist-test/markdown-convert.js')
  const files = [{ path: 'A.md' }, { path: 'B.md' }]
  const { sources, failed } = await readFolderConversionSources(files, new Map(), async (file) => {
    if (file.path === 'B.md') throw new Error('unreadable')
    return '[[B]]'
  })
  const converting = new Set(sources.map(({ file }) => file.path))
  const result = markdownToCarve(sources[0].source, { resolve: () => converting.has('B.md') ? 'carve' : 'markdown' })
  assert.match(result.source, /:wiki\[B.md\]/)
  assert.deepEqual(failed, [files[1]])
})

test('keeps comments and embeds literal inside quoted fences', () => {
  for (const prefix of ['> ', '> > ']) {
    const source = `${prefix}\`\`\`\n${prefix}%%hidden%%\n${prefix}![[image.png]]\n${prefix}\`\`\`\n`
    const result = markdownToCarve(source)
    assert.match(result.source, /%%hidden%%/)
    assert.match(result.source, /!\[\[image\.png\]\]/)
    assert.doesNotMatch(result.source, /\{% hidden %\}/)
    assert.deepEqual(result.losses, [])
  }
})

test('keeps comments and embeds literal inside list item fences', () => {
  for (const marker of ['- ', '1. ']) {
    const indent = ' '.repeat(marker.length)
    const result = markdownToCarve(`${marker}item\n${indent}\`\`\`\n${indent}%%hidden%%\n${indent}![[photo.png]]\n${indent}\`\`\`\n`)
    assert.match(result.source, /%%hidden%%/)
    assert.match(result.source, /!\[\[photo\.png\]\]/)
    assert.doesNotMatch(result.source, /\{% hidden %\}/)
  }
})

test('renders a callout inside a list item', async () => {
  const { parse, render } = await import('@markup-carve/carve')
  const result = markdownToCarve('- item\n  > [!note] Title\n  > Body\n')
  assert.match(result.source, /  ::: note "Title"\n  Body\n  :::/)
  const html = render(parse(result.source))
  assert.match(html, /<li>[\s\S]*class="[^\"]*admonition[^\"]*"[\s\S]*Body[\s\S]*<\/li>/)
})

test('converts multiline comments without crossing code', () => {
  const result = markdownToCarve('a %% secret\ncontinues %% b\n\n```\n%% code\n```\noutside %% done %%')
  assert.match(result.source, /a \{% secret\ncontinues %\} b/)
  assert.match(result.source, /```\n%% code\n```/)
  assert.match(result.source, /outside \{% done %\}/)
})

test('preserves YAML and TOML front matter through preprocessing', () => {
  for (const delimiter of ['---', '+++']) {
    const source = `${delimiter}\ntitle: "%%foo%%"\ncover: "![[photo.png]]"\n${delimiter}\n\nBody %%comment%%`
    const result = markdownToCarve(source)
    assert.match(result.source, /title: "%%foo%%"\ncover: "!\[\[photo.png\]\]"/)
    assert.match(result.source, /Body \{% comment %\}/)
  }
})

test('retargets explicit self-links when the source note is replaced', () => {
  const result = markdownToCarve('[[Note.md]]', { sourcePath: 'Folder/Note.md', resolvePath: () => 'Folder/Note.md' })
  assert.match(result.source, /:wiki\[Note.crv\]/)
})

test('retargets ordinary Markdown self-links when replacing a note', () => {
  const result = markdownToCarve('[self](Note.md) [section](./Note.md#part) `\u005bcode](Note.md)`', { sourcePath: 'Folder/Note.md', resolvePath: () => 'Folder/Note.md' })
  assert.match(result.source, /\[self\]\(Note.crv\) \[section\]\(\.\/Note.crv#part\)/)
  assert.match(result.source, /`\[code\]\(Note.md\)`/)
  assert.deepEqual(result.losses, [])
})

test('retargets self-links when fragments contain slashes', () => {
  const result = markdownToCarve('[self](Note.md#A/B) [nested](./Note.md#A/B)', { sourcePath: 'Folder/Note.md', resolvePath: () => 'Folder/Note.md' })
  assert.match(result.source, /\[self\]\(Note.crv#A\/B\) \[nested\]\(\.\/Note.crv#A\/B\)/)
})

test('closes an unclosed quoted fence at the quote boundary', () => {
  const result = markdownToCarve('> [!note]\n> ```\n> code\nOutside paragraph\n')
  assert.match(result.source, /::: note\n```\ncode\n```\n:::\n\nOutside paragraph/)
})

test('retargets explicit self-links to the selected copy path', () => {
  const path = availableNotePath('Folder/Note.crv', (candidate) => candidate === 'Folder/Note.crv')
  const result = markdownToCarve('[[Note.md]] [self](Note.md)', { sourcePath: 'Folder/Note.md', targetPath: path, resolvePath: () => 'Folder/Note.md' })
  assert.equal(path, 'Folder/Note 1.crv')
  assert.match(result.source, /:wiki\[Note 1.crv\] \[self\]\(Note%201.crv\)/)
  assert.deepEqual(result.losses, [])
})

test('imports callouts nested inside blockquotes', async () => {
  const { parse, render } = await import('@markup-carve/carve')
  const result = markdownToCarve('> > [!note] Inner\n> > Body\n')
  assert.match(result.source, /> ::: note "Inner"\n> Body\n> :::/)
  assert.match(render(parse(result.source)), /class="[^"]*admonition[^"]*"/)
})

test('requires a quote marker for a callout', () => {
  const result = markdownToCarve('[!note]\nordinary text')
  assert.doesNotMatch(result.source, /::: note/)
  assert.match(result.source, /\[!note\]/)
  assert.deepEqual(result.losses, [])
})

test('converts a callout nested inside another callout', async () => {
  const { parse, render } = await import('@markup-carve/carve')
  const result = markdownToCarve('> [!note]\n> > [!tip]\n> > B')
  assert.match(result.source, /::: note[\s\S]*::: tip\nB\n:::[\s\S]*:::/)
  assert.equal((render(parse(result.source)).match(/class="[^"]*admonition[^"]*"/g) ?? []).length, 2)
  assert.deepEqual(result.losses, [])
})

test('retargets extensionless and explicit self-links to the selected copy', () => {
  const result = markdownToCarve('[[Note]] [[Note.md]]', { sourcePath: 'Folder/Note.md', targetPath: 'Folder/Note 1.crv', resolve: () => 'markdown', resolvePath: () => 'Folder/Note.md' })
  assert.match(result.source, /:wiki\[Note 1\.crv\] :wiki\[Note 1\.crv\]/)
  assert.deepEqual(result.losses, [])
})

test('keeps comment markers inside HTML attributes literal', () => {
  const result = markdownToCarve('<span title="%%secret%%">text</span> %%visible%%')
  assert.match(result.source, /title="%%secret%%"/)
  assert.match(result.source, /\{% visible %\}/)
  assert.ok(result.losses.every((loss) => loss.startsWith('raw HTML shown as code')))
})

test('pairs comment markers around emphasis', () => {
  const result = markdownToCarve('a %% *x* %% b')
  assert.match(result.source, /a \{% \*x\* %\} b/)
  assert.deepEqual(result.losses, [])
})

test('keeps wiki syntax inside a comment literal', () => {
  const result = markdownToCarve('before %% [[X]] %% after')
  assert.match(result.source, /\{% \[\[X\]\] %\}/)
  assert.doesNotMatch(result.source, /:wiki\[X\]/)
})

test('imports nested callouts inside a list', async () => {
  const { parse, render } = await import('@markup-carve/carve')
  const result = markdownToCarve('- item\n  > [!note]\n  > > [!tip]\n  > > Body')
  assert.equal((render(parse(result.source)).match(/class="[^"]*admonition[^"]*"/g) ?? []).length, 2)
  assert.deepEqual(result.losses, [])
})

test('leaves Obsidian markers in raw HTML and multiline code spans', () => {
  for (const source of ['<div>\n%%literal%% [[x]]\n</div>', '`start\n%%literal%% [[x]]\nend`']) {
    const result = markdownToCarve(source)
    assert.match(result.source, /%%literal%% \[\[x\]\]/)
    assert.doesNotMatch(result.source, /:wiki\[x\]|\{% literal %\}/)
    assert.ok(result.losses.every((loss) => loss.startsWith('raw HTML shown as code')))
  }
})

test('leaves front matter values untouched', () => {
  const result = markdownToCarve('---\ntitle: "%%x%% [[x]]"\n---\n\nBody')
  assert.match(result.source, /^---\ntitle: "%%x%% \[\[x\]\]"\n---/)
  assert.deepEqual(result.losses, [])
})

test('a standalone image embed converts to an image block', () => {
  assert.equal(markdownToCarve('![[photo.png]]\n').source, '![photo.png](photo.png)\n')
  assert.equal(markdownToCarve('![[photo.png|640]]\n').source, '![photo.png](photo.png){width=640}\n')
})

test('a file embed keeps its fragment when it becomes a link', () => {
  assert.equal(markdownToCarve('![[file.pdf#page=2]]\n').source, '[file.pdf](file.pdf#page=2)\n')
})

test('a self-embed in a Carve copy points at the copy', () => {
  const options = { sourcePath: 'Note.md', resolve: () => 'markdown', resolvePath: () => 'Note.md' }
  assert.equal(markdownToCarve('![[Note]]\n', options).source.includes(':wiki[Note.crv]{embed}'), true)
})

test('escaped Obsidian markers stay literal', () => {
  const result = markdownToCarve('a \\[[Note]] b\n\n> \\[!note] T\n> x\n\n```\n\\[[code]]\n```\n')
  assert.match(result.source, /a \\\[\[Note\]\] b/)
  assert.doesNotMatch(result.source, /:wiki\[|^:::/m)
  assert.match(result.source, /\\\[\[code\]\]/)
})

test('a comment around headings, lists and code stays hidden', () => {
  const fence = '```'
  const source = ['%%', '# Secret', '', '- a', '', fence, 'code', fence, '%%', '', 'visible', ''].join('\n')
  const nodes = parse(markdownToCarve(source).source).children
  assert.deepEqual(nodes.map((node) => node.type).filter((type) => type !== 'comment'), ['paragraph'])
  assert.ok(nodes.some((node) => node.type === 'comment' && node.value.includes('Secret')))
})

test('Obsidian tags become Carve tags and nested tags are reported', () => {
  const result = markdownToCarve('a #tag and #nested/x and `#code` b\n')
  const children = parse(result.source).children[0].children
  assert.ok(children.some((node) => node.type === 'tag' && node.name === 'tag'))
  assert.ok(result.losses.some((loss) => loss.includes('#nested/x')))
  assert.match(result.source, /`#code`/)
})

test('escaped brackets and pipes inside wiki links survive', () => {
  assert.match(markdownToCarve('[[Note|A\\]B]]\n').source, /^:wiki\[Note\|A\\\]B\]/)
})

test('an inline comment across a heading and a list stays hidden', () => {
  const result = markdownToCarve('Before %%secret\n\n# Hidden\n\n- item\n\nend%% after\n')
  const nodes = parse(result.source).children
  assert.deepEqual(nodes.map((node) => node.type).filter((type) => type !== 'comment'), ['paragraph', 'paragraph'])
  assert.ok(nodes.some((node) => node.type === 'comment' && node.value.includes('Hidden')))
})

test('image embeds keep the file Obsidian resolved', () => {
  const options = { sourcePath: 'Notes/A.md', resolvePath: (target) => target === 'Assets/photo.png' ? 'Assets/photo.png' : target === 'pic.png' ? 'Notes/sub/pic.png' : null }
  assert.equal(markdownToCarve('![[Assets/photo.png]]\n', options).source, '![photo.png](/Assets/photo.png)\n')
  assert.equal(markdownToCarve('![[pic.png]]\n', options).source, '![pic.png](sub/pic.png)\n')
})

test('a comment that closes inside a heading hides the heading and reports it', () => {
  const result = markdownToCarve('Before %%\n\n# Hidden %%\n\nafter\n')
  assert.deepEqual(parse(result.source).children.map((node) => node.type).filter((type) => type !== 'comment'), ['paragraph', 'paragraph'])
  assert.equal(result.losses.length, 1)
})

test('explicit .md links to notes converted in the same batch point at the Carve copies', () => {
  const options = { sourcePath: 'A.md', resolve: (target) => target.startsWith('B') ? 'carve' : 'markdown', resolvePath: (target) => target }
  assert.equal(markdownToCarve('[[B.md]] and [B](B.md) and [[C.md]]\n', options).source, ':wiki[B.crv] and [B](B.crv) and :wiki[C.md]\n')
})

test('hyphenated custom callout types convert and report the fallback kind', () => {
  const result = markdownToCarve('> [!custom-type] Title\n> body\n')
  assert.match(result.source, /^::: note "Title"/)
  assert.ok(result.losses.some((loss) => loss.includes('custom-type')))
})

test('escaped embed and tag markers stay literal', () => {
  const result = markdownToCarve('\\![[photo.png]] and \\#tag\n')
  assert.doesNotMatch(result.source, /!\[photo|^#tag/)
  assert.ok(!parse(result.source).children[0].children.some((node) => node.type === 'tag' || node.type === 'image'))
})

test('a lazy line check reads only the lines of its own callout', () => {
  const source = '> After\n\n> [!note] Outer\n> > [!tip] Inner\n> > first\n> > After\n'
  const tree = parse(markdownToCarve(source).source)
  const outer = tree.children.find((node) => node.type === 'admonition')
  const inner = outer.children.find((node) => node.type === 'admonition')
  assert.ok(inner)
  assert.match(JSON.stringify(inner), /After/)
})

test('escaped comment markers and bracketed embed labels stay visible', () => {
  const visible = markdownToCarve('Start \\%%not a comment%% end\n').source
  assert.match(visible, /not a comment/)
  assert.ok(!parse(visible).children[0].children.some((node) => node.type === 'comment'))
  const image = parse(markdownToCarve('![[img.png|A\\[B]]\n').source).children[0].children[0]
  assert.equal(image.type, 'image')
  assert.equal(image.alt, 'A[B')
})

test('a reference definition moves with the links that use it', () => {
  const options = { sourcePath: 'A.md', resolve: (target) => target === 'B.md' ? 'carve' : 'markdown', resolvePath: (target) => target }
  const source = markdownToCarve('[B][ref]\n\n[ref]: B.md\n', options).source
  assert.match(source, /\[ref\]: B\.crv/)
  assert.doesNotMatch(source, /B\.md/)
})

test('a nested quote line that repeats an outer line stays nested', () => {
  const tree = parse(markdownToCarve('> [!note]\n> > Inner\n> > Repeat\n> Repeat\n').source)
  const callout = tree.children[0]
  const quote = callout.children.find((node) => node.type === 'block_quote')
  assert.match(JSON.stringify(quote), /Inner[^]*Repeat/)
  assert.ok(callout.children.some((node) => node.type === 'paragraph' && JSON.stringify(node).includes('Repeat')))
})

test('raw HTML is reported because the Carve preview shows it as code', () => {
  assert.ok(markdownToCarve('<img src="photo.png">\n').losses.some((loss) => loss.includes('raw HTML')))
})

test('callout titles get the same conversion as their bodies', () => {
  const options = { sourcePath: 'A.md', resolve: (target) => target === 'B.md' ? 'carve' : 'markdown', resolvePath: (target) => target }
  const source = markdownToCarve('> [!note] See [B](B.md) %%secret%%\n> body\n', options).source
  assert.match(source, /B\.crv/)
  assert.ok(source.includes('{%'))
})

test('a callout marker inside a code block does not shift the real callout', () => {
  const fence = '```'
  const source = [fence, '> [!note] not a callout', fence, '', '> [!note]', '> > Inner', '> After', ''].join('\n')
  const callout = parse(markdownToCarve(source).source).children.find((node) => node.type === 'admonition')
  const quote = callout.children.find((node) => node.type === 'block_quote')
  assert.doesNotMatch(JSON.stringify(quote), /After/)
})

test('dotted note names convert as notes, not attachments', () => {
  const options = { sourcePath: 'A.md', resolve: () => 'carve', resolvePath: (target) => target === 'Guide.v1' ? 'Guide.v1.md' : null }
  assert.equal(markdownToCarve('[[Guide.v1]] and ![[Guide.v1]]\n', options).source, ':wiki[Guide.v1.crv] and :wiki[Guide.v1.crv]{embed}\n')
})

test('an extensionless embed of an image converts to that image', () => {
  const options = { sourcePath: 'Notes/A.md', resolvePath: (target) => target === 'photo' ? 'Attachments/photo.png' : null }
  assert.equal(markdownToCarve('![[photo]]\n', options).source, '![photo.png](/Attachments/photo.png)\n')
})

test('a comment opened in a heading hides the blocks after it', () => {
  const nodes = parse(markdownToCarve('# Heading %%\n\nsecret\n\n%%\n').source).children
  assert.equal(nodes[0].type, 'heading')
  assert.ok(!nodes.some((node) => node.type === 'paragraph' && JSON.stringify(node).includes('secret')))
})

test('a comment that closes on its own line after a list writes no empty paragraph', () => {
  const nodes = parse(markdownToCarve('a %%\n\n- secret\n\n%%\n').source).children
  assert.deepEqual(nodes.map((node) => node.type).filter((type) => type !== 'comment'), ['paragraph'])
})

test('a comment closed right after a quote keeps the quote hidden', () => {
  const nodes = parse(markdownToCarve('%%\n> secret\n%%\n\nvisible\n').source).children
  assert.deepEqual(nodes.map((node) => node.type).filter((type) => type !== 'comment'), ['paragraph'])
})

test('a comment marker inside code does not close a comment', () => {
  const fence = '```'
  const source = ['Before %%', '', fence, '%% inside code', fence, '', 'Hidden', '', '%%', '', 'after', ''].join('\n')
  const nodes = parse(markdownToCarve(source).source).children
  assert.ok(!nodes.some((node) => node.type === 'paragraph' && JSON.stringify(node).includes('Hidden')))
  assert.ok(nodes.some((node) => node.type === 'paragraph' && JSON.stringify(node).includes('after')))
})

test('a callout marker inside an HTML comment does not shift the real callout', () => {
  const source = ['<!--', '> [!note] fake', '-->', '', '> [!note]', '> > Nested', '> outer', ''].join('\n')
  const callout = parse(markdownToCarve(source).source).children.find((node) => node.type === 'admonition')
  const quote = callout.children.find((node) => node.type === 'block_quote')
  assert.doesNotMatch(JSON.stringify(quote), /outer/)
})

test('an even run of backslashes leaves the wiki marker live', () => {
  assert.match(markdownToCarve('\\\\[[Note]]\n').source, /:wiki\[Note\]/)
  assert.match(markdownToCarve('\\[[Note]]\n').source, /^\\\[\[Note/)
})

test('a fence line with text after it does not close a code block', () => {
  const fence = '```'
  const source = [fence, fence + ' not a close', '> [!note] in code', fence, '', '> [!note]', '> > Nested', '> outer', ''].join('\n')
  const callout = parse(markdownToCarve(source).source).children.find((node) => node.type === 'admonition')
  const quote = callout.children.find((node) => node.type === 'block_quote')
  assert.doesNotMatch(JSON.stringify(quote), /outer/)
})

test('a block comment closed mid-paragraph keeps the text after it visible', () => {
  const nodes = parse(markdownToCarve('%%\n# Hidden\n%%\nAfter\n').source).children
  assert.ok(!nodes.some((node) => node.type === 'heading'))
  assert.ok(nodes.some((node) => node.type === 'paragraph' && JSON.stringify(node).includes('After')))
})

test('block ids are reported and percent-encoded .md links are retargeted', () => {
  assert.ok(markdownToCarve('Paragraph ^my-block\n').losses.some((loss) => loss.includes('^my-block')))
  const options = { sourcePath: 'A.md', resolve: (target) => target === 'Other.md' ? 'carve' : 'markdown', resolvePath: (target) => target }
  assert.match(markdownToCarve('[other](Other%2Emd)\n', options).source, /\(Other\.crv\)/)
})

test('a caret id inside code is not reported as a block id', () => {
  const fence = '```'
  assert.deepEqual(markdownToCarve([fence, 'x ^not-a-block', fence, ''].join('\n')).losses, [])
})

test('an unresolved Markdown embed stays a wiki embed and is reported', () => {
  const result = markdownToCarve('![[Missing.md]]\n', { sourcePath: 'A.md', resolve: () => null, resolvePath: () => null })
  assert.doesNotMatch(result.source, /\{\{/)
  assert.ok(result.losses.some((loss) => loss.includes('Missing.md')))
})

test('callout lines that alternate between nested and outer depth keep their depth', () => {
  const callout = parse(markdownToCarve('> [!note]\n> > B\n> A\n> > C\n').source).children[0]
  const kinds = callout.children.map((node) => node.type)
  assert.deepEqual(kinds, ['block_quote', 'paragraph', 'block_quote'])
  assert.match(JSON.stringify(callout.children[2]), /C/)
})

test('an unresolved extensionless embed stays a wiki embed', () => {
  const result = markdownToCarve('![[Missing]]\n', { sourcePath: 'A.md', resolve: () => null, resolvePath: () => null })
  assert.doesNotMatch(result.source, /\{\{/)
  assert.ok(result.losses.some((loss) => loss.includes('Missing')))
})

test('a comment with a line break before a list converts without a writer error', () => {
  const nodes = parse(markdownToCarve('a %%\ncontinued\n\n- item\n\n%% after\n').source).children
  assert.ok(!nodes.some((node) => node.type === 'list'))
  assert.ok(nodes.some((node) => node.type === 'paragraph' && JSON.stringify(node).includes('after')))
})

test('a dotted name that resolves to a Carve note gets its extension', () => {
  const options = { sourcePath: 'A.md', resolve: () => 'carve', resolvePath: (target) => target === 'Guide.v1' ? 'Guide.v1.crv' : null }
  assert.equal(markdownToCarve('[[Guide.v1]]\n', options).source, ':wiki[Guide.v1.crv]\n')
})

test('brackets in wiki targets and aliases are escaped', () => {
  const link = parse(markdownToCarve('[[Note|A[B]]\n').source).children[0].children[0]
  assert.equal(link.type, 'inline_extension')
})

test('escaped punctuation survives at the end of a block and inside inline markup', () => {
  for (const [markdown, carve] of [
    ['Total 50\\%', 'Total 50\\%\n'], ['text \\!', 'text \\!\n'], ['# x\\!', '= x\\!\n'], ['- a\\#', '- a\\#\n'], ['> a\\%', '> a\\%\n'],
    ['a \\!\nb', 'a \\!\nb\n'], ['\\!\\!', '\\!\\!\n'], ['**a\\!**', '*a\\!*\n'], ['http://a.b/\\#c', '[http://a.b/\\#c](http://a.b/\\#c)\n'],
    ['foo\\!_important_', 'foo\\!/important/\n'], ['foo\\!__bold__', 'foo\\!*bold*\n'],
    ['![[image.png|Nice _image_\\!]]', '![Nice _image_\\!](image.png)\n'], ['[[Note|a _b_\\! c]] \\!_d_', ':wiki[Note|a _b_\\! c] \\!/d/\n'],
    ['[[_hello_\\!]](https://example.com)', '[[/hello/\\!]](https://example.com)\n'], ['![[\\#b]]', '{{ "\\#b.crv" }}\n'],
    ['a\\![[X]]', 'a\\!:wiki[X]\n'],
  ]) assert.deepEqual(markdownToCarve(markdown), { source: carve, losses: [] }, markdown)
})

test('an escape in an embed path leaves no internal token in the note or the report', () => {
  assert.equal(markdownToCarve('![[p\\#q.png]]').source, '![p\\#q.png](p%23q.png)\n')
  const sized = markdownToCarve('![[p.png\\|100]]')
  assert.doesNotMatch(JSON.stringify(sized), /CarveEscaped/)
})
