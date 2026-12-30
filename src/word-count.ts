/**
 * Word and character counts for a Carve note, read from the parse tree.
 *
 * Obsidian's core counter reads raw source, so markup, link targets and
 * comments inflate it. Only text a reader sees is counted here: comments, code
 * blocks, math, frontmatter and raw blocks stay out.
 */
import { NODE_TYPES, type DocumentNode } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'
import { unescapePunctuation } from './wiki-source.js'

export interface TextCount { words: number; characters: number }

interface Segment { text: string; from: number; to: number; block: number; partial?: boolean }
interface Node { type: string; value?: string; name?: string; glyph?: string; href?: string; key?: string; text?: string; title?: Node[]; caption?: Node; target?: string; attrs?: { keyValues?: [string, string][] }; children?: Node[]; pos?: { startOffset: number; endOffset: number } }

const SKIPPED = new Set(['comment', 'code_block', 'math', 'frontmatter', 'raw_block', 'raw_inline', 'html_block', 'html_inline', 'image'])
/** CJK and other scripts written without spaces count one word per character, like Obsidian's own counter. */
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]|[\p{L}\p{N}\p{M}]+(?:['’_.-][\p{L}\p{N}\p{M}]+)*/gu

/** Visible text runs in document order, each tagged with the block it sits in. */
export function textSegments(document: DocumentNode, source: string): Segment[] {
  const toUtf16 = byteToUtf16(source)
  const segments: Segment[] = []
  let block = 0
  const visit = (node: Node): void => {
    if (SKIPPED.has(node.type)) {
      // An image or inline math between two letters still separates them.
      if (INLINE.has(node.type) && node.pos) segments.push({ text: BOUNDARY, from: toUtf16(node.pos.startOffset), to: toUtf16(node.pos.endOffset), block })
      return
    }
    if (node.type === 'inline_extension' && (node.name === 'wiki' || node.name === 'carve.wiki')) { visitWiki(node); return }
    const at = segments.at(-1)?.to ?? 0
    const from = node.pos ? toUtf16(node.pos.startOffset) : at, to = node.pos ? toUtf16(node.pos.endOffset) : at
    if (node.type === 'text') { pushText(node.value ?? '', from, to); return }
    // `[[A]]{#id}` parses as a span around the text `[A]`.
    const only = node.children?.length === 1 ? node.children[0] : undefined
    if (node.type === 'span' && source.startsWith('[[', from) && only?.type === 'text' && only.pos && /^\[[^\]]*\]$/su.test(only.value ?? '')) {
      pushText(`[${only.value ?? ''}]`, toUtf16(only.pos.startOffset) - 1, toUtf16(only.pos.endOffset) + 1)
      return
    }
    const text = visibleText(node)
    if (text !== undefined) {
      const shown = shownRange(node.type, source, from, to)
      segments.push({ text, from: shown.from, to: shown.to, block, partial: shown.exact })
      return
    }
    const isBlock = !INLINE.has(node.type)
    if (isBlock) block++
    // An admonition title and a caption show outside `children`.
    if (Array.isArray(node.title)) { node.title.forEach(visit); block++ }
    for (const child of node.children ?? []) visit(child)
    if (node.caption) visit(node.caption)
    if (isBlock) block++
  }
  /**
   * Plain text, split at escapes and Obsidian `[[...]]` links so each shown
   * part keeps its own source range: a selection over a hidden target counts nothing.
   * When the source holds more than the value and its escapes, the value counts whole.
   */
  const pushText = (value: string, from: number, to: number): void => {
    const span = source.slice(from, to)
    if (span === value && !span.includes('[[')) { segments.push({ text: value, from, to, block, partial: true }); return }
    if (span.replace(/\\(.)/gsu, '$1') !== value) { segments.push({ text: value, from, to, block }); return }
    let last = 0
    const plain = (end: number): void => { if (end > last) segments.push({ text: span.slice(last, end), from: from + last, to: from + end, block, partial: true }) }
    for (const match of span.matchAll(LEGACY)) {
      const start = match.index, end = start + match[0].length
      plain(start)
      const [, escaped, embed, target, alias] = match as unknown as [string, string | undefined, string, string, string | undefined]
      if (escaped !== undefined) segments.push({ text: escaped, from: from + start, to: from + end, block })
      else if (embed) segments.push({ text: BOUNDARY, from: from + start, to: from + end, block })
      else {
        const labelAt = alias === undefined ? start + 2 : end - 2 - alias.length
        const raw = alias ?? noteName(target)
        const label = unescapePunctuation(raw)
        segments.push({ text: label, from: from + labelAt, to: from + labelAt + raw.length, block, partial: label === raw })
      }
      last = end
    }
    plain(span.length)
  }
  /** `:wiki[target|label]` shows the label, else the target without its fragment, and an embed shows nothing. */
  const visitWiki = (node: Node): void => {
    const range = node.pos ? { from: toUtf16(node.pos.startOffset), to: toUtf16(node.pos.endOffset) } : null
    if (node.attrs?.keyValues?.some(([key]) => key === 'embed')) {
      if (range) segments.push({ text: BOUNDARY, ...range, block })
      return
    }
    const children = node.children ?? []
    const barAt = children.findIndex((child) => child.type === 'text' && (child.value ?? '').includes('|'))
    if (barAt === -1) {
      const hashAt = children.findIndex((child) => child.type === 'text' && (child.value ?? '').includes('#'))
      if (hashAt === -1) { children.forEach(visit); return }
      children.slice(0, hashAt).forEach(visit)
      pushCut(children[hashAt], 0, (children[hashAt].value ?? '').indexOf('#'))
      return
    }
    const value = children[barAt].value ?? ''
    pushCut(children[barAt], value.indexOf('|') + 1, value.length)
    children.slice(barAt + 1).forEach(visit)
  }
  /** Push the `[start, end)` part of a text node, keeping exact offsets when its source has no escapes. */
  const pushCut = (node: Node, start: number, end: number): void => {
    if (!node.pos || start >= end) return
    const from = toUtf16(node.pos.startOffset), to = toUtf16(node.pos.endOffset), value = node.value ?? ''
    const exact = source.slice(from, to) === value
    segments.push({ text: value.slice(start, end), from: exact ? from + start : from, to: exact ? from + end : to, block, partial: exact })
  }
  visit(document)
  return segments
}

/** Inline nodes: text on either side of one joins into the same word. */
const INLINE = new Set<string>(NODE_TYPES.inline)

function visibleText(node: Node): string | undefined {
  switch (node.type) {
    case 'code': return node.value
    case 'tag': return `#${node.name ?? ''}`
    case 'symbol': return `:${node.name ?? ''}:`
    case 'abbreviation': return node.key
    case 'mention': return `@${node.target ?? ''}`
    case 'smart_punctuation': return node.glyph
    case 'autolink': return node.text ?? node.href
    case 'soft_break': case 'hard_break': case 'non_breaking_space': return ' '
    default: return undefined
  }
}

/**
 * Where a leaf's shown text sits in its source, so a selection can cut it:
 * a tag, symbol or mention is shown as written, code and autolinks lose their
 * delimiters. Anything else is counted whole when a selection touches it.
 */
function shownRange(type: string, source: string, from: number, to: number): { from: number; to: number; exact: boolean } {
  const span = source.slice(from, to)
  if (type === 'tag' || type === 'symbol' || type === 'mention' || type === 'abbreviation') return { from, to, exact: true }
  if (type === 'autolink' && span.startsWith('<') && span.endsWith('>')) return { from: from + 1, to: to - 1, exact: true }
  if (type === 'code') {
    const ticks = /^`+/u.exec(span)?.[0].length ?? 0
    const inner = span.slice(ticks, span.length - ticks)
    const pad = inner.length > 1 && inner.startsWith(' ') && inner.endsWith(' ') ? 1 : 0
    return { from: from + ticks + pad, to: to - ticks - pad, exact: ticks > 0 }
  }
  return { from, to, exact: false }
}

/** A word boundary that is not a visible character: embeds show no text, and the count drops it from characters. */
const BOUNDARY = '\n'

function noteName(target: string): string { return target.replace(/#.*$/su, '') }

/** Obsidian `[[...]]` links reach the engine as plain text; an escape keeps them literal. */
const LEGACY = /\\(.)|(!?)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gsu

/**
 * Count the segments, clipped to `[from, to)` when a selection is given.
 * A run cut by the selection keeps the part inside it when its text is its
 * source; any other run touched by the selection counts whole.
 */
export function countSegments(segments: Segment[], source: string, range?: { from: number; to: number }): TextCount {
  let text = '', lastBlock = -1
  for (const segment of segments) {
    let piece = segment.text
    if (range) {
      const from = Math.max(range.from, segment.from), to = Math.min(range.to, segment.to)
      if (from >= to) continue
      // A segment without a known source range (smart punctuation, escaped wiki labels) counts whole.
      if (segment.partial && (from > segment.from || to < segment.to)) {
        const span = source.slice(segment.from, segment.to)
        if (span === segment.text) piece = segment.text.slice(from - segment.from, to - segment.from)
      }
    }
    if (lastBlock !== -1 && segment.block !== lastBlock) text += '\n'
    lastBlock = segment.block
    text += piece
  }
  return { words: text.match(WORD)?.length ?? 0, characters: [...text.replaceAll(BOUNDARY, '')].length }
}

export function formatCount(count: TextCount): string {
  return `${count.words.toLocaleString()} word${count.words === 1 ? '' : 's'} · ${count.characters.toLocaleString()} character${count.characters === 1 ? '' : 's'}`
}
