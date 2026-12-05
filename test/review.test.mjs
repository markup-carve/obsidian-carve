import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '@markup-carve/carve'
import { changeAt, collectReviewItems, reviewEdit, reviewAll, reviewAllSource, replyEdit, suggest } from '../dist-test/review.js'

const apply = (source, edits) => [...edits].sort((a, b) => b.from - a.from).reduce((text, edit) => text.slice(0, edit.from) + edit.insert + text.slice(edit.to), source)

test('collects changes, metadata, replies, and anchored comments', () => {
  const source = '{-**old**-}{author=Ann datetime=2026-11-20T10:00Z}{+_new_+}{author=Ann}{#reply#}{=mark=}{#note#}'
  const items = collectReviewItems(source)
  assert.equal(items.length, 2)
  assert.equal(items[0].kind, 'replace')
  assert.equal(items[0].old, '**old**')
  assert.equal(items[0].new, '_new_')
  assert.equal(items[0].author, 'Ann')
  assert.equal(items[0].replies[0].text, 'reply')
  assert.equal(items[1].anchor, 'mark')
  assert.equal(items[1].kind, 'comment')
  assert.equal(apply(source, [reviewEdit(items[1], 'resolve')]), source.slice(0, items[1].from) + 'mark')
})

test('ignores marks in code and resolves edits cleanly', () => {
  const source = '`{+code+}` {+add+} {-gone-} {-old-}{+new+} {#note#}'
  const items = collectReviewItems(source)
  assert.deepEqual(items.map((item) => item.kind), ['insert', 'delete', 'replace', 'comment'])
  assert.equal(apply(source, reviewAll(items, 'accept')), '`{+code+}` add  new {#note#}')
  assert.equal(apply(source, reviewAll(items, 'reject')), '`{+code+}`  gone old {#note#}')
  for (const item of items) for (const action of ['accept', 'reject']) parse(apply(source, [reviewEdit(item, action)]))
})

test('replies validate and carry optional metadata', () => {
  const item = collectReviewItems('{+a+}')[0]
  assert.equal(replyEdit(item, '', '') instanceof Error, true)
  assert.equal(replyEdit(item, 'bad #}', '') instanceof Error, true)
  assert.equal(replyEdit(item, 'ok', '').insert, '{#ok#}')
  const edit = replyEdit(item, 'ok', 'Ann Smith', new Date('2026-11-20T10:01:30Z'))
  assert.equal(edit.insert, '{#ok#}{author="Ann Smith" datetime=2026-11-20T10:01Z}')
  assert.equal(collectReviewItems(apply('{+a+}', [edit]))[0].replies.length, 1)
})

test('suggestions parse as review marks', () => {
  for (const kind of ['delete', 'replace', 'insert', 'comment']) {
    const source = kind === 'insert' ? '' : 'text'
    const result = suggest(kind, source, 0, source.length)
    const items = collectReviewItems(apply(source, [result.edit]))
    assert.equal(items[0].kind, kind)
    assert.ok(result.head >= result.anchor)
  }
})

test('ignores fenced and math examples', () => {
  const source = '```carve\n{+fence+}\n```\n\n$`{+math+}`$\n\n{+real+}'
  assert.deepEqual(collectReviewItems(source).map((item) => item.new), ['real'])
})

test('keeps reply chains with a comment', () => {
  const source = '{=word=}{#note#}{#first#}{#second#}'
  const [item] = collectReviewItems(source)
  assert.equal(item.anchor, 'word')
  assert.deepEqual(item.replies.map((reply) => reply.text), ['first', 'second'])
  assert.equal(apply(source, [reviewEdit(item, 'resolve')]), 'word')
})

test('bulk review edits only the outermost of nested changes', () => {
  const source = '{+outer {+inner+} text+} and {-gone-}'
  const items = collectReviewItems(source)
  const edits = reviewAll(items, 'accept')
  for (let i = 0; i < edits.length; i++) for (let j = i + 1; j < edits.length; j++) assert.ok(edits[i].to <= edits[j].from || edits[j].to <= edits[i].from)
  assert.equal(apply(source, edits), 'outer {+inner+} text and ')
})

test('suggestions refuse selections that would end the mark early', () => {
  for (const [kind, text] of [['delete', 'a-}b'], ['replace', 'a+}b'], ['replace', 'a-}b'], ['insert', 'x+}y'], ['comment', 'p=}q'], ['delete', 'end\\']]) {
    assert.ok(suggest(kind, text, 0, text.length) instanceof Error, `${kind} ${text}`)
  }
  for (const [kind, text] of [['delete', 'keep \\* star'], ['delete', 'escaped \\-} closer'], ['delete', 'two\\\\'], ['insert', 'a-}b']]) {
    const result = suggest(kind, text, 0, text.length)
    assert.ok(!(result instanceof Error), `${kind} ${text}`)
    const after = apply(text, [result.edit])
    const items = collectReviewItems(after)
    assert.equal(items.length, 1, after)
    assert.equal(items[0].to, after.length, after)
  }
  const wrapped = suggest('insert', 'abc', 0, 3)
  assert.equal(wrapped.edit.insert, '{+abc+}')
  assert.equal('{+abc+}'.slice(wrapped.anchor, wrapped.head), 'abc')
})

test('an author with a backslash is quoted so its block attaches', () => {
  const edit = replyEdit(collectReviewItems('{+a+}')[0], 'ok', 'DOMAIN\\user', new Date('2026-11-20T10:01:30Z'))
  assert.equal(edit.insert, '{#ok#}{author="DOMAIN\\\\user" datetime=2026-11-20T10:01Z}')
  const [item] = collectReviewItems(apply('{+a+}', [edit]))
  assert.equal(item.replies[0].author, 'DOMAIN\\user')
})

test('accept all and reject all resolve nested changes in one edit', () => {
  const source = 'x {+outer {+inner+} text+} y {-gone {-deep-}-} z {#keep#}'
  const accepted = reviewAllSource(source, 'accept')
  assert.equal(accepted.length, 1)
  assert.equal(apply(source, accepted), 'x outer inner text y  z {#keep#}')
  assert.equal(apply(source, reviewAllSource(source, 'reject')), 'x  y gone deep z {#keep#}')
  assert.deepEqual(reviewAllSource('no marks {#note#}', 'accept'), [])
})

test('suggestions and replies refuse a blank line', () => {
  assert.ok(suggest('delete', 'alpha\n\nbeta', 0, 11) instanceof Error)
  assert.ok(suggest('comment', 'alpha\n  \nbeta', 0, 13) instanceof Error)
  assert.ok(!(suggest('delete', 'alpha\nbeta', 0, 10) instanceof Error))
  assert.ok(replyEdit(collectReviewItems('{+a+}')[0], 'first\n\nsecond') instanceof Error)
})

test('a reply after an outer nested change attaches to it', () => {
  const source = '{+outer {+inner+} text+}{#reply#}'
  const items = collectReviewItems(source)
  assert.equal(items.filter((item) => item.kind === 'comment').length, 0)
  const outer = items.find((item) => item.from === 0)
  assert.equal(outer.replies[0].text, 'reply')
})

test('the change at the cursor is the innermost one, and adjacent marks prefer the one starting there', () => {
  const nested = collectReviewItems('{+outer {+inner+} text+}')
  assert.equal(changeAt(nested, 11).new, 'inner')
  assert.equal(changeAt(nested, 3).from, 0)
  const adjacent = collectReviewItems('{+a+}{-b-}')
  assert.equal(changeAt(adjacent, 5).kind, 'delete')
  assert.equal(changeAt(adjacent, 10).kind, 'delete')
  assert.equal(changeAt(collectReviewItems('x {#c#}'), 3), undefined)
})

test('accept all resolves deep nesting', () => {
  let source = 'core'
  for (let i = 0; i < 40; i++) source = `{+${source}+}`
  assert.equal(apply(source, reviewAllSource(source, 'accept')), 'core')
})

test('a replacement keeps the deletion side metadata when it differs', () => {
  const [item] = collectReviewItems('{-old-}{author=Alice}{+new+}{author=Bob}')
  assert.equal(item.author, 'Bob')
  assert.deepEqual(item.deleted, { author: 'Alice' })
  assert.equal(collectReviewItems('{-old-}{author=Ann}{+new+}{author=Ann}')[0].deleted, undefined)
})

test('a suggestion Carve would not read as a mark is refused', () => {
  const source = 'say `hello` now'
  assert.ok(suggest('delete', source, 5, 10) instanceof Error)
  assert.ok(!(suggest('delete', source, 0, 3) instanceof Error))
})

test('an author with a pipe is quoted so its block attaches', () => {
  const edit = replyEdit(collectReviewItems('{+a+}')[0], 'ok', 'A|B', new Date('2026-11-20T10:01:30Z'))
  assert.equal(edit.insert, '{#ok#}{author="A|B" datetime=2026-11-20T10:01Z}')
  assert.equal(collectReviewItems(apply('{+a+}', [edit]))[0].replies[0].author, 'A|B')
})

test('a reply that would parse as attributes is refused', () => {
  const item = collectReviewItems('{+public release+}')[0]
  assert.ok(replyEdit(item, 'see k=v') instanceof Error)
  assert.ok(!(replyEdit(item, 'see the plan') instanceof Error))
})

test('a multi-line reply is written on one line', () => {
  const source = '{+a+}'
  const edit = replyEdit(collectReviewItems(source)[0], 'first\n```\nsecond')
  assert.equal(edit.insert, '{#first ``` second#}')
  assert.equal(collectReviewItems(apply(source, [edit]))[0].replies[0].text, 'first ``` second')
})
