import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractVaultMetadata as extractMetadata } from '../dist-test/metadata.js'
import { isOpenTask } from '../dist-test/tasks.js'
import { tagRenameMissed, renameTagEdits, validTagName } from '../dist-test/tag-rename.js'

const apply = (source, edits) => [...edits].sort((a, b) => b.from - a.from).reduce((text, edit) => text.slice(0, edit.from) + edit.insert + text.slice(edit.to), source)

/**
 * `run` takes a number of lines. Eight times as many may take at most 18 times as long: linear work took about 8 times,
 * a scan of the note for each line takes up to 64. Both sizes run in turn, and the best of three counts, in CPU time, so load does not count.
 */
function assertNotQuadratic(run) {
  const time = (lines) => { const started = process.cpuUsage(); run(lines); const { user, system } = process.cpuUsage(started); return (user + system) / 1000 }
  time(2500)
  let part = Infinity, whole = Infinity
  for (let round = 0; round < 3; round++) { part = Math.min(part, time(2500)); whole = Math.min(whole, time(20000)) }
  assert.ok(whole < 18 * part, `${part} ms for 2500 lines, ${whole} ms for 20000`)
}

test('indexes every task box state, nested tasks, tags and dates', () => {
  const source = '- [ ] Ship é #work [due]{due=2026-12-10}\n- [_] b\n- [x] c\n- [X] d\n- [/] e\n  - [!] f {scheduled=2026-12-01}\n- [-] g\n- [>] h\n- [?] i\n- plain\n\n```\n- [ ] code\n```\n'
  const { tasks } = extractMetadata(source)
  assert.deepEqual(tasks.map((task) => task.state), ['todo', 'todo', 'done', 'done', 'in-progress', 'blocked', 'canceled', 'partial', 'other'])
  assert.equal(tasks[0].text, 'Ship é #work due')
  assert.deepEqual(tasks[0].tags, ['work'])
  assert.deepEqual(tasks[0].dates, { due: '2026-12-10' })
  assert.equal(tasks[0].line, 1)
  assert.equal(tasks[5].line, 6)
  assert.equal(source.slice(tasks[5].offset).split('\n')[0], '  - [!] f {scheduled=2026-12-01}'.trimStart())
  assert.equal(source.slice(tasks[1].offset, tasks[1].offset + 7), '- [_] b')
  assert.deepEqual(tasks.filter(isOpenTask).length, 6)
  assert.equal(extractMetadata('- [ ]{due=2026-12-10} not a task\n').tasks.length, 0)
})

test('task labels show wiki labels, mentions and autolinks', () => {
  assert.deepEqual(extractMetadata('- [ ] :wiki[Foo|Label] @alice <https://x.y>\n').tasks.map((task) => task.text), ['Label @alice https://x.y'])
})

test('counts open review marks; code and replies do not add', () => {
  assert.equal(extractMetadata('plain #x').reviewMarks, 0)
  assert.equal(extractMetadata('{+a+} {-b-}{+c+}{#reply#} {=x=}{#note#} `{+code+}`').reviewMarks, 3)
  assert.equal(extractMetadata(':wiki[foo|{+x+}]').reviewMarks, 1)
})

test('renames tags in text and frontmatter, nowhere else', () => {
  const source = '---\ntags: [old, other]\nnote: old\n---\n\nSee #old and #older, `#old`, #old.\n\n- [ ] #old task\n'
  assert.equal(apply(source, renameTagEdits(source, 'old', 'new-tag')), '---\ntags: [new-tag, other]\nnote: old\n---\n\nSee #new-tag and #older, `#old`, #new-tag.\n\n- [ ] #new-tag task\n')
  assert.deepEqual(extractMetadata(apply(source, renameTagEdits(source, 'old', 'other'))).tags, ['other', 'older'])
  assert.deepEqual(renameTagEdits('no tags here', 'old', 'new'), [])
})

test('accepts only names that read back as one tag', () => {
  assert.equal(validTagName('ok-tag_1'), true)
  for (const name of ['', '#x', 'two words', 'a/b', 'x}']) assert.equal(validTagName(name), false, name)
})

test('vault lists sort review notes by count and filter tasks by state and tag', async () => {
  const { filterTasks, reviewMarkNotes, vaultTags } = await import('../dist-test/vault-lists.js')
  const entries = new Map([
    ['b.crv', extractMetadata('{+a+} {+b+}\n\n- [ ] one #x\n- [x] two #x\n')],
    ['a.crv', extractMetadata('---\ntags: [fm, "#hash"]\n---\n\n{-c-}\n\n- [/] three #y\n')],
    ['c.crv', extractMetadata('nothing #z')],
  ])
  assert.deepEqual(reviewMarkNotes(entries), [{ path: 'b.crv', count: 2 }, { path: 'a.crv', count: 1 }])
  assert.deepEqual(filterTasks(entries, 'open', '').map((group) => [group.path, group.tasks.map((task) => task.text)]), [['a.crv', ['three #y']], ['b.crv', ['one #x']]])
  assert.deepEqual(filterTasks(entries, 'all', 'x')[0].tasks.length, 2)
  assert.deepEqual(filterTasks(entries, 'done', '').map((group) => group.path), ['b.crv'])
  assert.deepEqual(vaultTags(entries), ['fm', 'hash', 'x', 'y', 'z'])
})

test('review round 2: wiki fragments, unreachable frontmatter, task blocks, comments, CRLF offsets', () => {
  const wiki = '[[Note #old|here #old]] and #old'
  assert.equal(apply(wiki, renameTagEdits(wiki, 'old', 'new')), '[[Note #old|here #new]] and #new')
  assert.equal(tagRenameMissed('---\n{tags: [old]}\n---\n#old', 'old', 'new'), true)
  assert.equal(tagRenameMissed('---\ntags: [old]\n---\n#old', 'old', 'new'), false)
  assert.equal(tagRenameMissed('---\ntags: >-\n  old\n---\n', 'old', 'new'), true)
  const tasks = extractMetadata('- [ ] # Heading #work\n- [ ] Call {% private %} Alice\n').tasks
  assert.deepEqual(tasks.map((task) => [task.text, task.tags]), [['Heading #work', ['work']], ['Call  Alice', []]])
  const crlf = 'a\r\n\r\n- [ ] one\r\n- [ ] two\r\n'
  assert.deepEqual(extractMetadata(crlf).tasks.map((task) => task.offset), [3, 13].map((at) => crlf.replace(/\r\n/g, '\n').indexOf(at === 3 ? '- [ ] one' : '- [ ] two')))
})

test('review round 3: task tags skip legacy wiki fragments; LF offsets stay linear', () => {
  assert.deepEqual(extractMetadata('- [ ] [[Note #frag|Foo #work]]\n').tasks[0].tags, ['work'])
  assertNotQuadratic((lines) => {
    const many = '- [ ] t\n'.repeat(lines)
    assert.equal(extractMetadata(many).tasks.at(-1).offset, many.length - 8)
  })
})

test('review round 4: child tasks stay out of a quoted parent; fragments are not index tags', () => {
  const quoted = '- [ ] > test\n  >\n  > - [ ] another #kid\n'
  const tasks = extractMetadata(quoted).tasks
  assert.deepEqual(tasks.map((task) => [task.text, task.tags]), [['test', []], ['another #kid', ['kid']]])
  assert.deepEqual(extractMetadata('[[Page #frag|label]] #real').tags, ['real'])
})

test('review round 5: task labels keep punctuation and symbols', () => {
  assert.deepEqual(extractMetadata("- [ ] don't forget...\n- [ ] :heart:\n").tasks.map((task) => task.text), ['don\u2019t forget\u2026', ':heart:'])
})

test('review round 6: task labels show abbreviations', () => {
  assert.equal(extractMetadata('- [ ] Fix API\n\n*[API]: Application programming interface\n').tasks[0].text, 'Fix API')
})

test('review round 7: reference link labels keep their key', () => {
  const source = '[see #old][] and #old\n\n[see #old]: place.crv\n'
  assert.equal(apply(source, renameTagEdits(source, 'old', 'new')), '[see #old][] and #new\n\n[see #old]: place.crv\n')
})

test('review round 8: admonition task titles, empty tags, explicit references', () => {
  const task = extractMetadata('- [ ] ::: note "Do #work [now]{due=tomorrow}"\n  body\n  :::\n').tasks[0]
  assert.deepEqual([task.text, task.tags, task.dates], ['Do #work now body', ['work'], { due: 'tomorrow' }])
  assert.deepEqual(renameTagEdits('---\ntags: ""\n---\n', '', 'x'), [])
  const full = '[see #old][k]\n\n[k]: place.crv\n'
  assert.equal(apply(full, renameTagEdits(full, 'old', 'new')), '[see #new][k]\n\n[k]: place.crv\n')
})

test('review round 9: only tags on the task line file the task', () => {
  assert.deepEqual(extractMetadata('- [ ] Ship #now\n  Background #later\n').tasks[0].tags, ['now'])
})

test('review round 10: reference labels are reported, images label tasks, many comments count fast', () => {
  assert.equal(tagRenameMissed('[see #old][] and #old\n\n[see #old]: place.crv\n', 'old', 'new'), true)
  assert.equal(tagRenameMissed('#old only', 'old', 'new'), false)
  assert.equal(extractMetadata('- [ ] ![Book the tickets](plane.svg)\n').tasks[0].text, 'Book the tickets')
  assertNotQuadratic((marks) => assert.equal(extractMetadata('x {#c#} '.repeat(marks)).reviewMarks, marks))
})

test('review round 11: many wiki links and tags rename in linear-logarithmic time', async () => {
  const { insideRanges } = await import('../dist-test/render.js')
  const inside = insideRanges([{ from: 10, to: 20 }, { from: 0, to: 30 }, { from: 40, to: 45 }])
  assert.deepEqual([5, 15, 25, 35, 42, 45].map(inside), [true, true, true, false, true, false])
  const time = (lines) => {
    const source = '- [ ] [[A]] #work\n'.repeat(lines)
    const started = performance.now()
    assert.equal(renameTagEdits(source, 'work', 'job').length, lines)
    return performance.now() - started
  }
  time(5000)
  // The baseline is an eighth of the note on the same machine, the best of three taken in turn.
  // The whole note took about 10 times as long; with a scan of all links for each tag it took 28 times.
  let part = Infinity, whole = Infinity
  for (let round = 0; round < 3; round++) { part = Math.min(part, time(5000)); whole = Math.min(whole, time(40000)) }
  assert.ok(whole < 18 * part, `${part} ms for 5000 lines, ${whole} ms for 40000`)
})

test('review round 14: a quoted admonition task keeps its title', () => {
  const task = extractMetadata('- [ ] > ::: note "Do #work [now]{due=tomorrow}"\n  > body\n  > :::\n').tasks[0]
  assert.deepEqual([task.text, task.tags, task.dates], ['Do #work now body', ['work'], { due: 'tomorrow' }])
})

test('review round 16: blocks in a task label are separated', () => {
  const { tasks } = extractMetadata('- [ ] > Book\n  >\n  > Tickets\n- [ ] ::: note\n  a\n\n  b\n  :::\n')
  assert.deepEqual(tasks.map((task) => task.text), ['Book Tickets', 'a b'])
})

test('review round 19: task labels show wiki labels, not fragments', () => {
  const { tasks } = extractMetadata('- [ ] Read [[Page#Section|instructions]] and [[Other#Frag]]\n- [ ] Read :wiki[Page#Section] and :wiki[P|Lab]\n')
  assert.deepEqual(tasks.map((task) => task.text), ['Read instructions and Other', 'Read Page and Lab'])
})

test('review round 20: code keeps wiki text in task labels', () => {
  const { tasks } = extractMetadata('- [ ] write `[[A|B]]` and [[C|D]]\n')
  assert.deepEqual(tasks.map((task) => task.text), ['write [[A|B]] and D'])
})

test('review round 21: a heading named by a reference link keeps its tag', () => {
  const source = '= Hello #old\n\n[Jump][Hello #old] and #old\n'
  assert.equal(apply(source, renameTagEdits(source, 'old', 'new')), '= Hello #old\n\n[Jump][Hello #old] and #new\n')
  assert.equal(tagRenameMissed(source, 'old', 'new'), true)
})

test('review round 22: heading tags stay, whatever names the heading', () => {
  for (const source of ['# Hello #old\n\n[Jump][Hello #old] and #old\n', '= *Hello* #old\n\n[Jump](#Hello-old) and #old\n']) {
    assert.match(apply(source, renameTagEdits(source, 'old', 'new')), /#old\n\n.*#new\n$/)
    assert.equal(tagRenameMissed(source, 'old', 'new'), true)
  }
})

test('review round 25: an unmerged duplicate is reported', () => {
  assert.equal(tagRenameMissed('---\ntags:\n  - old # important\n  - new\n---\n', 'old', 'new'), true)
})

test('review round 26: duplicates that were there before are not reported', () => {
  assert.equal(tagRenameMissed('---\ntags: [new, new]\n---\n\nold text\n', 'old', 'new'), false)
})

test('review round 27: duplicates are compared per tag name', () => {
  assert.equal(tagRenameMissed('---\ntags:\n  - new/old # keep\n  - new/old\n---\n', 'new/old', 'new'), true)
})
