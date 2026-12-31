import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from '@markup-carve/carve'
import { fencedBlockEdit } from '../dist-test/editor-commands.js'

// Notes are generated line by line with the quotes and items each line sits in, so the
// expected text comes from the generator and never from the code under test.
// FENCE_RUNS and FENCE_SEED widen the search by hand.
const RUNS = Number(process.env.FENCE_RUNS ?? 4000)
const SEED = Number(process.env.FENCE_SEED ?? 1)

function randomFrom(seed) {
  return (n) => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) % n
  }
}

const columns = (text) => { let at = 0; for (const char of text) at += char === '\t' ? 4 - at % 4 : 1; return at }
const indent = (text) => /^[ \t]*/.exec(text)[0]

/** Lines as `{ path, leads, text }`: the containers from the outside in, what each writes on the line, and the text. */
function note(random) {
  let ids = 0, words = 0
  const pick = (list) => list[random(list.length)]
  const word = () => `w${words++}`
  const paragraph = () => Array.from({ length: 1 + random(4) }, (_, index) => {
    if (!index) return { path: [], leads: [], text: `${pick(['', '', '', '[x] ', '[ ] '])}${word()} ${word()}` }
    if (random(8) === 0) return { path: [], leads: [], text: pick(['>>', '>', '>> >', '>>>']) }
    return { path: [], leads: [], text: `${pick(['', '', '', '  ', '\t', '       '])}${word()} ${word()}`, lazy: random(8) === 0 }
  })
  const blocks = (depth) => {
    const lines = []
    for (let count = 1 + random(2), index = 0; index < count; index++) {
      if (index) lines.push({ path: [], leads: [], text: '' })
      lines.push(...block(depth))
    }
    return lines
  }
  const block = (depth) => {
    const kind = depth > 2 ? 0 : random(4)
    if (kind < 1) return paragraph()
    if (kind === 1) {
      const quote = { id: ids++, type: 'block_quote' }
      return blocks(depth + 1).map((line) => ({ ...line, path: [quote, ...line.path], leads: ['> ', ...line.leads] }))
    }
    const marker = pick(['- ', '- ', '1. ', '10. ', '- [ ] ', '- [x] ', '-{.c} '])
    const ordered = /^\d+/.exec(marker)
    return Array.from({ length: 1 + random(3) }, (_, index) => {
      const own = ordered ? `${Number(ordered[0]) + index}. ` : marker
      const base = own.startsWith('-') ? 2 : own.length
      const inner = blocks(depth + 1)
      // Behind a plain marker a box would make the item a task.
      if (!own.includes('[') && !inner[0].leads.length) inner[0].text = inner[0].text.replace(/^\[.\] /, '')
      const nested = inner.some((line) => line.path.length)
      const below = nested ? ' '.repeat(own.length) : pick([' '.repeat(base), ' '.repeat(own.length), depth ? ' '.repeat(base) : '\t'])
      const item = { id: ids++, type: 'list_item', base, full: own.length }
      return inner.map((line, at) => ({ ...line, path: [item, ...line.path], leads: [at ? below : own, ...line.leads] }))
    }).flat()
  }
  return blocks(0).map((line) => {
    const leads = line.lazy && !/^\s/.test(line.text) ? line.leads.map(() => '') : line.leads
    const raw = `${leads.join('')}${line.text}`
    return { ...line, leads, raw: line.text ? raw : raw.trimEnd() }
  })
}

const types = (path) => path.map((item) => item.type)

/** The containers the engine sees around each line that has text. */
function enginePaths(source) {
  const paths = new Map()
  const visit = (node, path) => {
    const inside = ['block_quote', 'list_item'].includes(node.type) ? [...path, node.type] : path
    if (node.type === 'text') paths.set(node.pos.startLine - 1, inside)
    for (const child of node.children ?? []) visit(child, inside)
  }
  visit(parse(source, { positions: true }), [])
  return paths
}

/** What a selection from `(first, start)` to `(last, end)` in the raw lines has to become. */
function expected(lines, first, start, last, end) {
  let depth = 0
  while (lines[first].path[depth] && lines[first].path[depth] === lines[last].path[depth]) depth++
  const left = (line) => lines[line].path.slice(depth).find((item) => item.type === 'list_item')
  const opening = left(first), closing = left(last)
  if (lines[first].path[depth]) start = 0
  if (lines[last].path[depth]) end = lines[last].raw.length
  if (opening) { first = lines.findIndex((line) => line.path.includes(opening)); start = 0 }
  if (closing) { last = lines.findLastIndex((line) => line.path.includes(closing) && line.text); end = lines[last].raw.length }
  const path = lines[first].path.slice(0, depth)
  const quote = path.findLastIndex((item) => item.type === 'block_quote')
  // Each line without the common quotes; indentation of common items still in front.
  const rest = lines.map((line) => { const text = line.leads.slice(quote + 1).join('') + line.text; return line.text ? text : text.trimEnd() })
  const skipped = lines.map((line, index) => line.raw.length - rest[index].length)
  const inner = path.at(-1)
  const opened = inner?.type === 'list_item' && lines.findIndex((line) => line.path.includes(inner)) === first
  const chosen = lines.map((_, index) => index).filter((index) => index >= first && index <= last)
  // Columns count from the line start, where a tab behind a quote marker is shorter.
  const wide = (index, text) => columns(lines[index].raw.slice(0, skipped[index]) + text) - columns(lines[index].raw.slice(0, skipped[index]))
  const from = start - skipped[first], to = end - skipped[last]
  const least = (from) => Math.min(Infinity, ...chosen.filter((index) => index >= from && lines[index].text).map((index) => wide(index, indent(rest[index]))))
  let width = depth ? least(first) : 0, head = 0
  if (inner?.type === 'list_item') {
    const top = lines.find((line) => line.path.includes(inner))
    const before = top.leads.slice(quote + 1, depth - 1).join('').length
    if (opened) {
      head = before + inner.full
      // Behind the marker the engine counts from the fence's column; on a line of its own the fence keeps the least indentation.
      width = rest[first].slice(head, Math.max(head, from)).trim() ? Math.max(before + inner.base, Math.min(head, least(first + 1))) : head
    } else if (width <= before) width = before + inner.base
  }
  if (!opened) {
    // A tab counts whole.
    while (wide(first, rest[first].slice(0, head)) < width && /[ \t]/.test(rest[first][head] ?? '')) head++
    width = Math.max(width, wide(first, rest[first].slice(0, head)))
  }
  const strip = (index) => {
    const text = rest[index]
    let cut = 0
    while (wide(index, text.slice(0, cut)) < width && /[ \t]/.test(text[cut] ?? '')) cut++
    return ' '.repeat(Math.max(0, wide(index, text.slice(0, cut)) - width)) + text.slice(cut)
  }
  const middle = depth > 0 ? rest[first].slice(head, Math.max(head, from)).trim() !== '' : from > 0
  const text = chosen.map((index) => {
    const text = index === first ? rest[index].slice(middle ? from : head) : depth ? strip(index) : rest[index]
    return index === last ? text.slice(0, text.length - (rest[index].length - to)) : text
  })
  return { path: types(path), text: `${text.join('\n')}\n`, first, last, before: middle ? lines[first].raw.slice(0, start) : null, after: lines[last].raw.slice(end) }
}

function codeBlocks(source) {
  const found = []
  const visit = (node, path) => {
    const inside = ['block_quote', 'list_item'].includes(node.type) ? [...path, node.type] : path
    if (node.type === 'code_block') found.push({ path: inside, text: node.value })
    for (const child of node.children ?? []) visit(child, inside)
  }
  visit(parse(source), [])
  return found
}

test(`random selections in lists and quotes keep their text and leave the rest alone (seed ${SEED})`, () => {
  const random = randomFrom(SEED)
  let checked = 0, drawn = 0
  while (checked < RUNS && drawn < RUNS * 4) {
    const lines = note(random)
    const source = lines.map((line) => line.raw).join('\n')
    drawn++
    // A generated line the engine reads as something else says nothing about the command.
    const seen = enginePaths(source)
    if (lines.some((line, index) => line.text && String(seen.get(index)) !== String(types(line.path)))) continue
    const written = lines.map((_, index) => index).filter((index) => lines[index].text)
    const pair = [written[random(written.length)], written[random(written.length)]].sort((a, b) => a - b)
    const [first, last] = random(3) ? pair : [pair[0], pair[0]]
    const textAt = (index) => lines[index].raw.length - lines[index].text.length + indent(lines[index].text).length
    const space = (index) => lines[index].raw.length - textAt(index)
    let start = textAt(first) + (random(2) ? random(space(first)) : 0)
    let end = random(2) ? lines[last].raw.length : textAt(last) + 1 + random(space(last))
    // Whole lines, markers included.
    if (random(4) === 0) { start = 0; end = lines[last].raw.length }
    if (first === last && end <= start) end = lines[last].raw.length
    // A caret opens an empty fence there.
    if (first === last && random(5) === 0) end = start = Math.max(start, textAt(first))
    checked++

    const offset = (index) => lines.slice(0, index).reduce((sum, line) => sum + line.raw.length + 1, 0)
    const from = offset(first) + start, to = offset(last) + end
    const edit = fencedBlockEdit(source, from, to)
    let result = source
    for (const change of [...edit.changes].reverse()) result = result.slice(0, change.from) + change.insert + result.slice(change.to)
    const want = expected(lines, first, start, last, end)
    const shown = `${source.slice(0, from)}«${source.slice(from, to)}»${source.slice(to)}\n-->\n${result}`
    assert.deepEqual(codeBlocks(result), [{ path: want.path, text: want.text }], shown)
    const out = result.split('\n')
    assert.deepEqual(out.slice(0, want.first), lines.slice(0, want.first).map((line) => line.raw), shown)
    const below = lines.slice(want.last + 1).map((line) => line.raw)
    assert.deepEqual(below.length ? out.slice(-below.length) : [], below, shown)
    if (want.before !== null) assert.equal(out[want.first], want.before, shown)
    const rest = out.slice(want.first + (want.before === null ? 0 : 1), out.length - below.length)
    assert.equal(rest.length, want.text.split('\n').length - 1 + 2 + (want.after.trim() ? 1 : 0), shown)
    if (want.after.trim()) assert.ok(rest.at(-1).endsWith(want.after), shown)
  }
  assert.equal(checked, RUNS, `${drawn} notes drawn`)
})
