import assert from 'node:assert/strict'
import test from 'node:test'
import { history, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { parse } from '@markup-carve/carve'
import { calloutEdit, commentEdit, embedEdit, fencedBlockEdit, footnoteEdit, headingEdit, horizontalRuleEdit, imageEdit, includeEdit, inlineFormatEdit, linePrefixEdit, linePrefixEdits, linkFormatEdit, listContinuationEdit, listIndentEdit, simpleTableEdit, tableInsertEdit, taskToggleEdit, wrapCodeBlock } from '../dist-test/editor-commands.js'

function apply(source, changes) {
  for (const change of [...changes].reverse()) source = source.slice(0, change.from) + change.insert + source.slice(change.to)
  return source
}

test('new inline edits parse as Carve 0.2 nodes', () => {
  for (const [open, close, type] of [['{^', '^}', 'superscript'], ['{,', ',}', 'subscript']]) {
    const result = apply('text', inlineFormatEdit('text', 0, 4, open, close).changes)
    assert.equal(parse(result).children[0].children[0].type, type)
    assert.equal(apply(result, inlineFormatEdit(result, open.length, open.length + 4, open, close).changes), 'text')
  }
  const comment = apply('text', commentEdit('text', 0, 4).changes)
  assert.equal(parse(comment).children[0].children[0].type, 'comment')
  assert.equal(apply(comment, commentEdit(comment, 3, 7).changes), 'text')
  const empty = commentEdit('', 0, 0)
  assert.equal(apply('', empty.changes), '{%  %}')
  assert.equal(empty.head, 3)
  assert.equal(parse(apply('', empty.changes)).children[0].children[0].type, 'comment')
})

test('footnotes take the lowest free label and append one definition line', () => {
  for (const [source, number] of [['a', 1], ['a[^1]\n\n[^1]: one', 2], ['a[^1] [^3]\n\n[^1]: one\n[^3]: three', 2]]) {
    const edit = footnoteEdit(source, 1)
    const result = apply(source, edit.changes)
    assert.match(result, new RegExp(`\\[\\^${number}\\]: \\n$`))
    assert.equal(edit.head, result.length - 1)
    const nodes = parse(`${result.slice(0, -1)}n`).children
    assert.ok(nodes.some((node) => node.type === 'footnote' && node.key === String(number)))
    assert.ok(nodes.some((node) => node.type === 'paragraph' && node.children.some((child) => child.type === 'footnote_ref' && child.key === String(number))))
  }
})

test('a footnote at the end of an empty or unterminated note keeps the reference before its definition', () => {
  assert.equal(apply('', footnoteEdit('', 0).changes), '[^1]\n\n[^1]: \n')
  assert.equal(apply('Text', footnoteEdit('Text', 4).changes), 'Text[^1]\n\n[^1]: \n')
})

test('picked files write parseable image, include and embed syntax', () => {
  for (const [target, path] of [['Folder/img #1.png', 'img%20%231.png'], ['Other/img.png', '/Other/img.png']]) {
    const result = apply('alt', imageEdit('alt', 0, 3, 'Folder/note.crv', target).changes)
    assert.match(result, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    assert.equal(parse(result).children[0].children[0].type, 'image')
  }
  for (const target of ['Folder/part.crv', 'Other/part.crv']) {
    const result = apply('hello', includeEdit('hello', 5, 'Folder/note.crv', target).changes)
    assert.equal(parse(result).children.at(-1).type, 'include')
  }
  assert.equal(parse(apply('', embedEdit('', 0, 0, 'Note').changes)).children[0].children[0].type, 'inline_extension')
})

test('inline formatting wraps only the selection and preserves its logical selection', () => {
  const edit = inlineFormatEdit('human text', 0, 5, '*')
  assert.equal(apply('human text', edit.changes), '*human* text')
  assert.deepEqual([edit.anchor, edit.head], [1, 6])
})

test('inline formatting toggles off without rewriting selected content', () => {
  const edit = inlineFormatEdit('*human* text', 1, 6, '*')
  assert.equal(apply('*human* text', edit.changes), 'human text')
  assert.deepEqual([edit.anchor, edit.head], [0, 5])
})

test('link formatting writes the wiki extension form', () => {
  const edit = linkFormatEdit('human', 0, 5)
  assert.equal(apply('human', edit.changes), ':wiki[human]')
  assert.deepEqual([edit.anchor, edit.head], [11, 11])
  assert.equal(apply('[draft]', linkFormatEdit('[draft]', 0, 7).changes), ':wiki[\\[draft\\]]')
})

test('heading edits replace only an existing marker or insert a new one', () => {
  assert.equal(apply('=== Human\nnext', headingEdit('=== Human\nnext', 0, 9, 2).changes), '== Human\nnext')
  assert.equal(apply('Human\nnext', headingEdit('Human\nnext', 0, 5, 3).changes), '=== Human\nnext')
  assert.equal(apply('=== Human\nnext', headingEdit('=== Human\nnext', 0, 9, 0).changes), 'Human\nnext')
  assert.equal(apply('### Human\nnext', headingEdit('### Human\nnext', 0, 9, 1).changes), '= Human\nnext')
})

test('toolbar edits write Carve 0.2 syntax', () => {
  const sample = 'one word two'
  const wrapped = (open, close) => apply(sample, inlineFormatEdit(sample, 4, 8, open, close).changes)
  for (const [open, close, type] of [['*', '*', 'strong'], ['/', '/', 'emphasis'], ['{~', '~}', 'strike'], ['{=', '=}', 'highlight']]) {
    assert.equal(parse(wrapped(open, close)).children[0].children[1].type, type)
  }
  for (const level of [1, 2, 3, 4, 5, 6]) assert.equal(parse(apply('Title', headingEdit('Title', 0, 5, level).changes)).children[0].type, 'heading')
})

test('a horizontal rule keeps the line and gets blank lines around it', () => {
  for (const [source, at, expected] of [['text', 4, 'text\n\n***\n'], ['text\n\n', 5, 'text\n\n***\n'], ['', 0, '***\n']]) {
    const edit = horizontalRuleEdit(source, at)
    const out = apply(source, edit.changes)
    assert.equal(out, expected)
    assert.ok(parse(out).children.some((node) => node.type === 'thematic_break'))
    assert.equal(edit.head, out.indexOf('***') + 3)
  }
})

test('table row commands insert before and after the active row', () => {
  const source = '| A | B |\n| x | y |'
  assert.equal(apply(source, simpleTableEdit(source, 16, 'row-before').changes), '| A | B |\n|  |  |\n| x | y |')
  assert.equal(apply(source, simpleTableEdit(source, 16, 'row-after').changes), '| A | B |\n| x | y |\n|  |  |')
})

test('table column commands modify every row on the selected axis', () => {
  const source = '| A | B |\n| x | y |'
  assert.equal(apply(source, simpleTableEdit(source, 16, 'column-before').changes), '| A |  | B |\n| x |  | y |')
  assert.equal(apply(source, simpleTableEdit(source, 16, 'column-after').changes), '| A | B |  |\n| x | y |  |')
})

test('table column commands refuse ragged grids', () => {
  assert.equal(simpleTableEdit('| a | b |\n| x |', 3, 'column-after'), null)
})

test('table deletion protects the final row and column', () => {
  const source = '| A | B |\n| x | y |'
  assert.equal(apply(source, simpleTableEdit(source, 16, 'delete-row').changes), '| A | B |')
  assert.equal(apply(source, simpleTableEdit(source, 16, 'delete-column').changes), '| A |\n| x |')
  assert.equal(simpleTableEdit('| only |', 3, 'delete-row'), null)
  assert.equal(simpleTableEdit('| only |', 3, 'delete-column'), null)
  assert.equal(simpleTableEdit('| only |\n\n| unrelated |', 3, 'delete-row'), null)
})

test('line prefixes toggle without changing line content', () => {
  assert.equal(apply('human', linePrefixEdit('human', 0, 5, 'bullet').changes), '- human')
  assert.equal(apply('- human', linePrefixEdit('- human', 0, 7, 'bullet').changes), 'human')
  assert.equal(apply('- human', linePrefixEdit('- human', 0, 7, 'task').changes), '- [ ] human')
  assert.equal(apply('human', linePrefixEdit('human', 0, 5, 'quote').changes), '> human')
  assert.equal(apply('human', linePrefixEdit('human', 0, 5, 'ordered').changes), '. human')
  assert.equal(apply('1. human', linePrefixEdit('1. human', 0, 8, 'ordered').changes), 'human')
  assert.equal(apply('a.  human', linePrefixEdit('a.  human', 0, 9, 'ordered').changes), 'human')
  assert.equal(apply('ii) human', linePrefixEdit('ii) human', 0, 9, 'ordered').changes), 'human')
  // One space after a letter or roman dot marker is paragraph text (markup-carve/carve#4828).
  assert.equal(apply('a. human', linePrefixEdit('a. human', 0, 8, 'ordered').changes), '. a. human')
  assert.equal(apply('ii. human', linePrefixEdit('ii. human', 0, 9, 'ordered').changes), '. ii. human')
})

test('line prefixes toggle every line of a multi-line selection', () => {
  const source = 'one\ntwo\n\nthree\nafter'
  const quoted = apply(source, linePrefixEdits(source, 0, 15, 'quote').changes)
  assert.equal(quoted, '> one\n> two\n>\n> three\nafter')
  assert.equal(apply(quoted, linePrefixEdits(quoted, 0, quoted.indexOf('after'), 'quote').changes), source)
  assert.equal(apply(source, linePrefixEdits(source, 0, 15, 'ordered').changes), '. one\n. two\n\n. three\nafter')
  assert.equal(apply('- a\nb', linePrefixEdits('- a\nb', 0, 5, 'bullet').changes), '- a\n- b')
  assert.equal(apply('- a\n- b', linePrefixEdits('- a\n- b', 0, 7, 'bullet').changes), 'a\nb')
})

test('code fences wrap only the selected source', () => {
  const source = 'before\ncode\nafter'
  const edit = fencedBlockEdit(source, 7, 11, 'js')
  assert.equal(apply(source, edit.changes), 'before\n```js\ncode\n```\nafter')
})

// The engine is the oracle: the nesting depth of the list item that starts on `line`.
function itemDepth(source, line) {
  let found = null
  const visit = (value, depth) => {
    if (Array.isArray(value)) return value.forEach((entry) => visit(entry, depth))
    if (!value || typeof value !== 'object') return
    if (value.type === 'list_item' && value.pos?.startLine === line + 1 && found === null) found = depth
    for (const [key, child] of Object.entries(value)) if (key !== 'pos') visit(child, depth + (value.type === 'list' ? 1 : 0))
  }
  visit(parse(source, { positions: true }).children, 0)
  return found
}

function lineStart(source, line) {
  return source.split('\n').slice(0, line).reduce((offset, text) => offset + text.length + 1, 0)
}

function indentAt(source, line, outdent = false, lastLine = line) {
  const to = lineStart(source, lastLine) + source.split('\n')[lastLine].length
  const edit = listIndentEdit(source, lineStart(source, line), to, outdent)
  return edit && apply(source, edit.changes)
}

const indentCases = [
  ['bullet under a numbered item reaches its content column', '1. a\n- b', 1, false, '1. a\n   - b', 2],
  ['ten-wide parent needs four columns', '10. a\n11. b', 1, false, '10. a\n    1. b', 2],
  ['first child restarts at 1', '1. a\n2. b', 1, false, '1. a\n   1. b', 2],
  ['joining a child list takes the next ordinal', '1. a\n   1. x\n2. b', 2, false, '1. a\n   1. x\n   2. b', 2],
  ['alpha first child restarts at a', 'a.  x\nb.  y', 1, false, 'a.  x\n    a.  y', 2],
  ['roman first child restarts at i', 'i.  x\nii.  y', 1, false, 'i.  x\n    i.  y', 2],
  ['paren delimiter is kept', '1) a\n2) b', 1, false, '1) a\n   1) b', 2],
  ['bare-dot marker stays a bare dot', '. a\n. b', 1, false, '. a\n  . b', 2],
  ['nested list after a different marker kind', '- a\n  1. b\n  - c', 2, false, '- a\n  1. b\n     - c', 3],
  ['bullet keeps its character', '- a\n- b', 1, false, '- a\n  - b', 2],
  ['task item nests at the bullet content column', '- [ ] a\n- [x] b', 1, false, '- [ ] a\n  - [x] b', 2],
  ['bare marker after Enter', '- a\n- ', 1, false, '- a\n  - ', null],
  ['continuation lines and children move with the item', '- a\n- b\n  more\n  - c', 1, false, '- a\n  - b\n    more\n    - c', 2],
  ['marker width change keeps continuation lines in the item', '9. a\n10. b\n    more', 1, false, '9. a\n   1. b\n      more', 2],
  ['first item of a list keeps the default Tab', '- a', 0, false, null, 1],
  ['after a paragraph there is nothing to nest under', 'para\n- b', 1, false, null, 1],
  ['outdent to the parent marker column', '- a\n  - b', 1, true, '- a\n- b', 1],
  ['outdent takes the next ordinal in the parent list', '1. a\n   1. b', 1, true, '1. a\n2. b', 1],
  ['outdent from a ten-wide parent', '10. a\n    1. b\n       more', 1, true, '10. a\n11. b\n    more', 1],
  ['outdent of a bare marker', '- a\n  - x\n  - ', 2, true, '- a\n  - x\n- ', null],
  ['tab-indented child outdents', '- a\n\t- b', 1, true, '- a\n- b', 1],
  ['top-level outdent keeps the default', '- a', 0, true, null, 1],
]

for (const [name, source, line, outdent, expected, depth] of indentCases) {
  test(`list Tab: ${name}`, () => {
    const result = indentAt(source, line, outdent)
    assert.equal(result, expected)
    if (result === null) return
    // A bare marker is lazy text until it has content, so measure it with some.
    const measured = result.split('\n').map((text, index) => (index === line && /^[ \t]*\S+ ?(?:\[ \] )?$/.test(text) ? `${text}x` : text)).join('\n')
    assert.equal(itemDepth(measured, line), depth ?? (outdent ? itemDepth(source + 'x', line) - 1 : itemDepth(source + 'x', line) + 1))
  })
}

test('list Tab leaves non-items alone', () => {
  assert.equal(indentAt('paragraph', 0), null)
  assert.equal(indentAt('+ a\n+ b', 1), null)
  assert.equal(indentAt('(1) a\n(2) b', 1), null)
  assert.equal(indentAt('-\ta\n-\tb', 1), null)
  assert.equal(indentAt('```\n- a\n- b\n```', 2), null)
  assert.equal(indentAt('% - a\n% - b', 1), null)
})

test('list Tab moves each selected item once', () => {
  const ordered = indentAt('1. a\n2. b\n3. c\n   more\n4. d', 1, false, 3)
  assert.equal(ordered, '1. a\n   1. b\n   2. c\n      more\n4. d')
  assert.equal(itemDepth(ordered, 1), 2); assert.equal(itemDepth(ordered, 2), 2); assert.equal(itemDepth(ordered, 4), 1)
  const bullets = indentAt('- a\n  - b\n    - c\n  - d', 1, true, 3)
  assert.equal(bullets, '- a\n- b\n  - c\n- d')
  assert.equal(itemDepth(bullets, 1), 1); assert.equal(itemDepth(bullets, 2), 2); assert.equal(itemDepth(bullets, 3), 1)
})

test('source Enter continues bullets, numbering, and task state', () => {
  assert.equal(apply('- item', listContinuationEdit('- item', 0, 6, 6).changes), '- item\n- ')
  assert.equal(apply('9. item', listContinuationEdit('9. item', 0, 7, 7).changes), '9. item\n10. ')
  assert.equal(apply('- [x] done', listContinuationEdit('- [x] done', 0, 10, 10).changes), '- [x] done\n- [ ] ')
  assert.equal(apply('- [>] later', listContinuationEdit('- [>] later', 0, 11, 11).changes), '- [>] later\n- [ ] ')
  assert.equal(apply('a.  x', listContinuationEdit('a.  x', 0, 5, 5).changes), 'a.  x\nb.  ')
  // One space after a letter marker opens a list item in 0.2 (C2-B-036), so Enter continues it.
  assert.equal(apply('a. x', listContinuationEdit('a. x', 0, 4, 4).changes), 'a. x\nb. ')
  assert.equal(apply('iv) x', listContinuationEdit('iv) x', 0, 5, 5).changes), 'iv) x\nv)  ')
  assert.equal(apply('. x', listContinuationEdit('. x', 0, 3, 3).changes), '. x\n. ')
  // carve-lsp ends a list from an empty item and leaves the caret on the next line.
  assert.equal(apply('- a\n- [ ] ', listContinuationEdit('- a\n- [ ] ', 4, 10, 10).changes), '- a\n\n')
  // A lone marker with no list to end is text to carve-lsp, so the default Enter runs.
  assert.equal(listContinuationEdit('- ', 0, 2, 2), null)
})

/** Enter at `head` in `source`, applied, with the caret shown as `|`; null when the default Enter runs. */
function enter(source, head) {
  const lineFrom = source.lastIndexOf('\n', head - 1) + 1
  const end = source.indexOf('\n', head)
  const edit = listContinuationEdit(source, lineFrom, end === -1 ? source.length : end, head)
  if (!edit) return null
  const next = apply(source, edit.changes)
  return `${next.slice(0, edit.head)}|${next.slice(edit.head)}`
}

test('source Enter renumbers following Arabic siblings without editing before the caret', () => {
  const source = '1. One\n2. Two\n3. Three'
  const edit = listContinuationEdit(source, 0, 6, 6)
  assert.ok(edit.changes.every((change) => change.from >= 6))
  assert.equal(apply(source, edit.changes), '1. One\n2. \n3. Two\n4. Three')
  assert.equal(enter('1. One\n  1. Child\n2. Two', 6), '1. One\n2. |\n  1. Child\n3. Two')
})

test('source Enter renumbers past lazy continuation text but stops where Carve ends the list', () => {
  assert.equal(enter('1. One\n2. Two\ncontinued line\n3. Three', 6), '1. One\n2. |\n3. Two\ncontinued line\n4. Three')
  assert.equal(enter('1. One\n2. Two\n= Heading\n3. Later', 6), '1. One\n2. |\n3. Two\n= Heading\n4. Later')
  assert.equal(enter('1. One\n2. Two\n- dash\n3. Later', 6), '1. One\n2. |\n3. Two\n- dash\n3. Later')
  assert.equal(enter('1. One\n2. Two\n> Quote\n3. Three', 6), '1. One\n2. |\n3. Two\n> Quote\n4. Three')
  assert.equal(enter('1. One\n2. Two\n```\n3. example\n```\n3. Later', 6), '1. One\n2. |\n3. Two\n```\n3. example\n```\n3. Later')
})

test('source Enter renumbers zero-padded markers at their width', () => {
  assert.equal(enter('01. One\n02. Two\n03. Three', 7), '01. One\n02. |\n03. Two\n04. Three')
})

test('source Enter renumbers ordered siblings inside a quote', () => {
  assert.equal(enter('> 1. One\n> 2. Two\n> 3. Three', 8), '> 1. One\n> 2. |\n> 3. Two\n> 4. Three')
  assert.equal(enter('> 1. One\n> 2. Two\n\n2. Outside', 8), '> 1. One\n> 2. |\n> 3. Two\n\n2. Outside')
})

test('source Enter renumbers siblings past nested items and the blank lines of a loose list', () => {
  assert.equal(enter('1. One\n2. Two\n  1. Child\n3. Three', 6), '1. One\n2. |\n3. Two\n  1. Child\n4. Three')
  assert.equal(enter('1. One\n\n2. Two\n\n3. Three', 6), '1. One\n2. |\n\n3. Two\n\n4. Three')
  assert.equal(enter('1. One\n2. Two\n\nText\n\n3. Later', 6), '1. One\n2. |\n3. Two\n\nText\n\n3. Later')
})

test('source Enter before or inside a marker is a plain Enter', () => {
  // Enter at column 0 of `- a` used to write `\n- - a`.
  for (const head of [0, 1, 2]) assert.equal(enter('- a', head), null, `caret at ${head}`)
  assert.equal(enter('> - a', 2), null)
  assert.equal(enter('> text', 1), null)
})

test('source Enter mid-text moves the rest of the line behind the new marker', () => {
  assert.equal(enter('- abc', 4), '- ab\n- |c')
  assert.equal(enter('> abcd', 4), '> ab\n> |cd')
  assert.equal(enter('| a | b |', 4), null)
})

test('source Enter follows carve-lsp in quotes, attributed items, footnotes and description lists', () => {
  assert.equal(enter('> - a', 5), '> - a\n> - |')
  assert.equal(enter('-{.c} a', 7), '-{.c} a\n- |')
  assert.equal(enter('[^1]: - a', 9), '[^1]: - a\n  - |')
  assert.equal(enter(':: term', 7), ':: term\n: |')
  assert.equal(enter(':: term\n: def', 13), ':: term\n: def\n: |')
  assert.equal(enter('> text', 6), '> text\n> |')
  assert.equal(enter('> a\n> ', 6), '> a\n\n|')
  assert.equal(enter('| a | b |', 9), '| a | b |\n| |')
})

test('source Enter after a fence opener writes its closer below the caret', () => {
  assert.equal(enter('```js', 5), '```js\n|\n```')
  assert.equal(enter('::: note', 8), '::: note\n|\n:::')
  assert.equal(enter('```js\nx\n```', 5), null)
})

test('source Tab nests a quoted list item, and Shift-Tab moves it back out', () => {
  const tab = (source, line, outdent = false) => {
    const lineFrom = source.split('\n').slice(0, line).reduce((sum, text) => sum + text.length + 1, 0)
    const edit = listIndentEdit(source, lineFrom, lineFrom, outdent)
    return edit ? apply(source, edit.changes) : null
  }
  assert.equal(tab('> - a\n> - b', 1), '> - a\n>   - b')
  assert.equal(tab('> - a\n>   - b', 1, true), '> - a\n> - b')
  assert.equal(tab('- a\n- b', 0), null)
})

test('source Enter leaves non-markers to the default', () => {
  for (const line of ['+ x', '(1) x', '-\tx', 'iV. x', 'paragraph']) assert.equal(listContinuationEdit(line, 0, line.length, line.length), null, line)
  assert.equal(listContinuationEdit('```\n- x\n```', 4, 7, 7), null)
})

test('source task shortcut creates and toggles tasks without rewriting content', () => {
  assert.equal(apply('do it', taskToggleEdit('do it', 0, 5).changes), '- [ ] do it')
  assert.equal(apply('- item', taskToggleEdit('- item', 0, 6).changes), '- [ ] item')
  assert.equal(apply('- [ ] item', taskToggleEdit('- [ ] item', 0, 10).changes), '- [x] item')
  assert.equal(apply('- [x] item', taskToggleEdit('- [x] item', 0, 10).changes), '- [ ] item')
  assert.equal(apply('- [?] item', taskToggleEdit('- [?] item', 0, 10).changes), '- [x] item')
  assert.equal(apply('-{#r} [ ] item', taskToggleEdit('-{#r} [ ] item', 0, 14).changes), '-{#r} [x] item')
  for (const [source, expected] of [
    ['-{#r} item', '-{#r} [ ] item'],
    ['  -{#r}  item', '  -{#r} [ ] item'],
    ['-{title=a{b} [x] item', '-{title=a{b} [ ] item'],
    ['-{#r} [ ]', '-{#r} [x]'],
    ['-{#r}  [ ] item', '-{#r} [ ] [ ] item'],
    ['-{#r} ', '-{#r} [ ] '],
    ['-{#r} [ ] ', '-{#r} [x] '],
    ['-{} item', '- [ ] -{} item'],
  ]) assert.equal(apply(source, taskToggleEdit(source, 0, source.length).changes), expected)
  assert.equal(apply('+ item', taskToggleEdit('+ item', 0, 6).changes), '- [ ] + item')
})

test('source Enter on a line nothing continues skips the document parse', () => {
  const big = 'A paragraph of plain prose that goes on for a while.\n\n'.repeat(4000)
  const source = `${big}plain line\n\n- item`
  const plainEnd = source.indexOf('plain line') + 'plain line'.length
  const started = performance.now()
  assert.equal(listContinuationEdit(source, plainEnd - 'plain line'.length, plainEnd, plainEnd), null)
  const elapsed = performance.now() - started
  assert.ok(elapsed < 100, `a plain line took ${elapsed.toFixed(0)} ms`)
  assert.ok(enter(source, source.length).endsWith('- item\n- |'), 'a list line in the same note still continues')
})

test('task commands recognize progress and blocked markers', () => {
  for (const state of ['/', '!']) {
    const source = `- [${state}] work`
    assert.equal(apply(source, taskToggleEdit(source, 0, source.length).changes), '- [x] work')
    assert.equal(apply(source, linePrefixEdit(source, 0, source.length, 'task').changes), 'work')
  }
})

test('Enter at the end of an item inserts on that line, not inside the next item', () => {
  const source = '- Milk\n- [x] Done task\n'
  const edit = listContinuationEdit(source, 0, 6, 6)
  assert.deepEqual(edit.changes, [{ from: 6, to: 6, insert: '\n- ' }])
  assert.equal(edit.head, 9)
})

test('table commands follow the parsed cells through code, escapes, row attributes and captions', () => {
  const edit = (source, direction, at = 2) => apply(source, simpleTableEdit(source, at, direction).changes)
  assert.equal(edit('| `a|b` | c |', 'delete-column'), '| c |')
  assert.equal(edit('| a | b |\n| c \\| d | e |', 'delete-column'), '| b |\n| e |')
  assert.equal(edit('| a \\| b |', 'column-after'), '| a \\| b |  |')
  assert.equal(edit('| a | b |{.r}\n| c | d |\n^ cap', 'column-after'), '| a |  | b |{.r}\n| c |  | d |\n^ cap')
  assert.equal(edit('Text é😀\n\n| a | b |\n| c | d |\n\nafter', 'delete-row', 12), 'Text é😀\n\n| c | d |\n\nafter')
  assert.equal(edit('| a | b |', 'delete-column', 9), '| a |')
})

test('table commands leave text that is not a table row alone', () => {
  assert.equal(simpleTableEdit('```\n\n| a \\| b | c |\n```', 7, 'delete-column'), null, 'a fence that opens before a blank line')
  assert.ok(simpleTableEdit('```\nx\n\n```\n| a | b |', 13, 'delete-column'), 'a table right after a fence')
  for (const source of ['```\n| a | b |\n| c | d |\n```', '| a | b |\n+ | c | d |', '| a | b\n| c | d']) {
    for (const direction of ['row-after', 'column-after', 'delete-row', 'delete-column']) assert.equal(simpleTableEdit(source, 6, direction), null, source)
  }
})

test('table commands refuse edits that would separate merged cells', () => {
  const wide = '| a | < | c |\n| d | e | f |'
  for (const direction of ['column-after', 'delete-column']) assert.equal(simpleTableEdit(wide, 2, direction), null)
  assert.equal(simpleTableEdit(wide, 6, 'column-before'), null)
  assert.equal(apply(wide, simpleTableEdit(wide, 2, 'column-before').changes), '|  | a | < | c |\n|  | d | e | f |')
  assert.equal(apply(wide, simpleTableEdit(wide, 6, 'column-after').changes), '| a | < |  | c |\n| d | e |  | f |')
  assert.equal(apply(wide, simpleTableEdit(wide, 6, 'delete-column').changes), '| a | c |\n| d | f |')
  assert.equal(apply('| x | a | < |\n| d | e | f |', simpleTableEdit('| x | a | < |\n| d | e | f |', 2, 'delete-column').changes), '| a | < |\n| e | f |')
  assert.equal(simpleTableEdit('{header-rows=1}\n| a |\n| ^ |\n| ^ |', 18, 'delete-row'), null)
  assert.equal(simpleTableEdit('| a | b | < |\n| d | e | f |', 6, 'delete-column'), null, 'the marker would merge with another cell')
  assert.equal(apply(wide, simpleTableEdit(wide, 2, 'row-after').changes), '| a | < | c |\n|  |  |  |\n| d | e | f |')
  const tall = '| a | b |\n| ^ | c |\n| e | f |'
  for (const direction of ['row-after', 'delete-row']) assert.equal(simpleTableEdit(tall, 2, direction), null)
  assert.equal(simpleTableEdit(tall, 12, 'row-before'), null)
  assert.equal(apply(tall, simpleTableEdit(tall, 12, 'row-after').changes), '| a | b |\n| ^ | c |\n|  |  |\n| e | f |')
  assert.equal(apply(tall, simpleTableEdit(tall, 2, 'delete-column').changes), '| b |\n| c |\n| f |')
})

test('table commands read merges, comments and header rows from the parser', () => {
  assert.equal(simpleTableEdit('|= A |= < |{.r}\n| x | y |', 2, 'delete-column'), null)
  assert.equal(simpleTableEdit('| a | b |\n|{.m} ^ | c |', 2, 'delete-row'), null)
  assert.equal(simpleTableEdit('| a | b |\n%% note\n| ^ | c |', 2, 'delete-row'), null)
  const edit = (source, direction) => apply(source, simpleTableEdit(source, 2, direction).changes)
  assert.equal(edit('| a | b |\n%% note\n| c | d |', 'delete-column'), '| b |\n%% note\n| d |')
  const headed = edit('|= A |= B |{.r}\n| x | y |', 'column-after')
  assert.equal(headed, '|= A |=  |= B |{.r}\n| x |  | y |')
  assert.equal(parse(headed).children[0].children[0].type, 'table_head')
})

test('table commands refuse a continued row and a decorated lone marker', () => {
  for (const direction of ['delete-column', 'delete-row', 'column-after']) assert.equal(simpleTableEdit('| a | b |\n| c | d |\n+ e | f |', 2, direction), null)
  assert.equal(simpleTableEdit('|= < |= a |\n%% note\n| c | d |', 4, 'column-before'), null)
  for (const cell of ['{.a}{.b} <', '{t="}"} <', '= <']) assert.equal(simpleTableEdit(`|${cell} | a |`, 1, 'column-before'), null, cell)
  for (const cell of ['=^', ' \\^']) assert.notEqual(simpleTableEdit(`|${cell} | a |`, 5, 'row-before'), null, cell)
  assert.equal(simpleTableEdit('|{.m} ^ | a |\n| c | d |', 9, 'row-before'), null)
})

test('a fence around many backtick runs is built in one pass', () => {
  assert.ok(fencedBlockEdit('`x'.repeat(150_000), 0, 300_000).changes[0].insert.startsWith('```\n'))
})

test('a code fence holds exactly the selection', () => {
  const wrap = (source, from, to) => apply(source, fencedBlockEdit(source, from, to).changes)
  assert.equal(wrap('first\nsecond', 0, 6), '```\nfirst\n```\nsecond')
  assert.equal(wrap('one\n```\ntwo', 0, 11), '````\none\n```\ntwo\n````')
  assert.equal(wrap('ab cd ef', 3, 5), 'ab \n```\ncd\n```\n ef')
  for (const [source, from, to] of [['first\nsecond', 0, 6], ['one\n```\ntwo', 0, 11], ['ab cd ef', 3, 5], ['x\n````\ny', 2, 6], ['  first\n  second tail', 2, 16]]) {
    const edit = fencedBlockEdit(source, from, to)
    const blocks = parse(apply(source, edit.changes)).children.filter((node) => node.type === 'code_block')
    assert.deepEqual(blocks.map((node) => node.content ?? node.value), [source.slice(from, to).replace(/\n?$/, '\n')])
    assert.equal(apply(source, edit.changes).slice(edit.anchor, edit.head), source.slice(from, to))
  }
})

// The engine is the oracle: each code block's text with the quotes and items around it.
function codeIn(source) {
  const found = []
  const visit = (nodes, path) => { for (const node of nodes ?? []) {
    if (node.type === 'code_block') found.push([...path, node.value])
    visit(node.children, ['block_quote', 'list_item', 'footnote', 'definition_description'].includes(node.type) ? [...path, node.type] : path)
  } }
  visit(parse(source).children, [])
  return found
}

test('a code fence stays inside the quote or list item it wraps', () => {
  // « and » mark the selection, « alone the caret.
  for (const [marked, expected, ...code] of [
    ['- «one»\n- two', '- ```\n  «one»\n  ```\n- two', 'list_item', 'one\n'],
    ['«- one\n»- two', '- ```\n  «one»\n  ```\n- two', 'list_item', 'one\n'],
    ['- [ ] «task»', '- [ ] ```\n  «task»\n  ```', 'list_item', 'task\n'],
    ['1. a\n   «b\n     c»\n2. d', '1. a\n   ```\n   «b\n     c»\n   ```\n2. d', 'list_item', 'b\n  c\n'],
    ['10. a\n  «b»', '10. a\n  ```\n  «b»\n  ```', 'list_item', 'b\n'],
    ['- a\n\t«b»', '- a\n\t```\n\t«b»\n\t```', 'list_item', 'b\n'],
    ['-{.x} - «a\n        b»', '-{.x} - ```\n        «a\n        b»\n        ```', 'list_item', 'list_item', 'a\nb\n'],
    ['- x «y» z', '- x \n  ```\n  «y»\n  ```\n   z', 'list_item', 'y\n'],
    ['- a\n«lazy»', '- a\n  ```\n  «lazy»\n  ```', 'list_item', 'lazy\n'],
    ['> «a\n>\n>   b»\n> c', '> ```\n> «a\n>\n>   b»\n> ```\n> c', 'block_quote', 'a\n\n  b\n'],
    ['«> a\n> b\n»\nc', '> ```\n> «a\n> b»\n> ```\n\nc', 'block_quote', 'a\nb\n'],
    ['> «a\nlazy»', '> ```\n> «a\n> lazy»\n> ```', 'block_quote', 'a\nlazy\n'],
    ['> - a\n>   «b»', '> - a\n>   ```\n>   «b»\n>   ```', 'block_quote', 'list_item', 'b\n'],
    ['- > «a\n  > b»', '- > ```\n  > «a\n  > b»\n  > ```', 'list_item', 'block_quote', 'a\nb\n'],
    [':: t\n: «d»', ':: t\n: ```\n  «d»\n  ```', 'definition_description', 'd\n'],
    // A fence in the text needs a longer one around it.
    ['«- ```\n  x\n  ```»', '- ````\n  «```\n  x\n  ```»\n  ````', 'list_item', '```\nx\n```\n'],
    // Several items are wrapped whole, in the container that holds them all.
    ['- a\n- «b\n- c»\n- d', '- a\n```\n«- b\n- c»\n```\n- d', '- b\n- c\n'],
    ['- a\n  - «b\n  - c» d\n- e', '- a\n  ```\n  «- b\n  - c d»\n  ```\n- e', 'list_item', '- b\n- c d\n'],
    ['- «', '- ```\n  «\n  ```', 'list_item', '\n'],
    ['- a«\n- b', '- a\n  ```\n  «\n  ```\n- b', 'list_item', '\n'],
    ['- a\n\n  «', '- a\n\n  ```\n  «\n  ```', 'list_item', '\n'],
    ['> a\n>«', '> a\n> ```\n> «\n> ```', 'block_quote', '\n'],
    ['> é «ü»', '> é \n> ```\n> «ü»\n> ```', 'block_quote', 'ü\n'],
    ['- [ ] «[x] Hello»', '- [ ] ```\n  «[x] Hello»\n  ```', 'list_item', '[x] Hello\n'],
    ['> «a\n>>\n> b»', '> ```\n> «a\n> >>\n> b»\n> ```', 'block_quote', 'a\n>>\nb\n'],
    ['> «a\n> >>\n> b»', '> ```\n> «a\n> >>\n> b»\n> ```', 'block_quote', 'a\n>>\nb\n'],
    ['- one\n  «more\n- two»\n  continued', '```\n«- one\n  more\n- two\n  continued»\n```', '- one\n  more\n- two\n  continued\n'],
    ['- a\n  - b\n    «c\n  - d»\n    e\n- f', '- a\n  ```\n  «- b\n    c\n  - d\n    e»\n  ```\n- f', 'list_item', '- b\n  c\n- d\n  e\n'],
    ['> - a\n>   «b\n>\n> c»', '> ```\n> «- a\n>   b\n>\n> c»\n> ```', 'block_quote', '- a\n  b\n\nc\n'],
  ]) {
    const source = marked.replace(/[«»]/g, ''), from = marked.indexOf('«')
    const edit = fencedBlockEdit(source, from, marked.includes('»') ? marked.indexOf('»') - 1 : from)
    const result = apply(source, edit.changes)
    const shown = `${result.slice(0, edit.anchor)}«${result.slice(edit.anchor, edit.head)}${marked.includes('»') ? '»' : ''}${result.slice(edit.head)}`
    assert.equal(shown, expected)
    assert.deepEqual(codeIn(result), [code], marked)
  }
})

test('a fence around deeply indented lines is built in one pass', () => {
  const source = `- a\n${' '.repeat(60_000)}b\n${' '.repeat(60_000)}c`
  const started = performance.now()
  fencedBlockEdit(source, 4, source.length)
  assert.ok(performance.now() - started < 2000)
})

test('wrapping several lines in a code fence is one undo step, apart from typing before it', () => {
  const start = EditorState.create({ doc: '> a\nb', extensions: history() })
  const view = { state: start, dispatch(...specs) { this.state = this.state.update(...specs).state } }
  view.dispatch({ changes: { from: 5, insert: 'c' }, selection: { anchor: 2, head: 6 }, userEvent: 'input.type' })
  wrapCodeBlock(view)
  assert.equal(view.state.doc.toString(), '> ```\n> a\n> bc\n> ```')
  undo({ state: view.state, dispatch: (transaction) => view.dispatch(transaction) })
  assert.equal(view.state.doc.toString(), '> a\nbc')
})

test('a callout and a table inserted inside a line stand on lines of their own', () => {
  const callout = calloutEdit('hello world x', 6, 11)
  const wrapped = apply('hello world x', callout.changes)
  assert.equal(wrapped, 'hello \n::: note "Note"\nworld\n:::\n x')
  assert.equal(wrapped.slice(callout.anchor, callout.head), 'world')
  assert.deepEqual(parse(wrapped).children.map((node) => node.type), ['paragraph', 'admonition', 'paragraph'])
  assert.equal(apply('a\nb', calloutEdit('a\nb', 0, 3).changes), '::: note "Note"\na\nb\n:::')
  const table = tableInsertEdit('hello world', 5, 5)
  const inserted = apply('hello world', table.changes)
  assert.equal(inserted, 'hello\n|= Header |= Header |\n|  |  |\n world')
  assert.equal(inserted.slice(table.anchor, table.head), 'Header')
  assert.deepEqual(parse(inserted).children.map((node) => node.type), ['paragraph', 'table', 'paragraph'])
  assert.equal(apply('', tableInsertEdit('', 0, 0).changes), '|= Header |= Header |\n|  |  |')
})
