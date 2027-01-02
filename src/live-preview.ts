import { type MappedNode as EditorMappedNode, mappedNodes } from './engine.js'
import { attributedItem, BULLET_MARKER, ORDERED_MARKER } from './editor-commands.js'
import { EditorSelection, EditorState, type Extension, Prec, type SelectionRange, StateEffect, StateField, type Transaction, type TransactionSpec } from '@codemirror/state'
import { type Command, Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType, keymap } from '@codemirror/view'
import { openFenceBefore } from './fences.js'
import type { InlineExtensionNode } from '@markup-carve/carve'
import { legacyWikiText, unescapePunctuation } from './wiki-source.js'

export type LivePresentation =
  | { kind: 'heading'; from: number; to: number; level: number }
  | { kind: 'line'; at: number; className: string }
  | { kind: 'hide'; from: number; to: number }
  | { kind: 'mark'; from: number; to: number; className: string }
  | { kind: 'widget'; at: number; label: string; className: string; target?: string; style?: string }
  | { kind: 'task'; at: number; state: string }
  | { kind: 'image'; at: number; destination: string; alt: string }

export const LIVE_PREVIEW_IDLE_MS = 120
export const LIVE_PREVIEW_MAX_SOURCE_LENGTH = 250_000
export function livePreviewDelay(sourceLength: number): number | null {
  return sourceLength <= LIVE_PREVIEW_MAX_SOURCE_LENGTH ? LIVE_PREVIEW_IDLE_MS : null
}

/** Above this length the Live Preview parses a window around the viewport, not the whole note. */
export const LIVE_PREVIEW_WINDOW_THRESHOLD = 40_000
/** Text parsed beyond each side of the viewport. */
export const LIVE_PREVIEW_WINDOW_MARGIN = 10_000

/** A line after a blank line that starts at column 0, so no list item or quote above can own it. */
function blockStartBefore(source: string, at: number): number {
  let index = at
  while (index > 0) {
    const blank = source.lastIndexOf('\n\n', index - 1)
    if (blank === -1) return 0
    const start = blank + 2
    if (start < source.length && !/\s/.test(source[start])) {
      const fence = openFenceBefore(source, start)
      if (fence === null) return start
      index = fence
      continue
    }
    index = blank
  }
  return 0
}

/**
 * The part of `source` the Live Preview parses for a viewport: all of it for a
 * short note; otherwise from a top-level block start a margin ahead of the
 * viewport to the first blank line a margin past it. A code fence open at the
 * start moves the start back to its opener.
 */
export function livePreviewWindow(source: string, viewFrom: number, viewTo: number): { from: number; to: number } {
  if (source.length <= LIVE_PREVIEW_WINDOW_THRESHOLD) return { from: 0, to: source.length }
  const from = blockStartBefore(source, Math.max(0, viewFrom - LIVE_PREVIEW_WINDOW_MARGIN))
  const blank = source.indexOf('\n\n', Math.min(source.length, viewTo + LIVE_PREVIEW_WINDOW_MARGIN))
  return { from, to: blank === -1 ? source.length : blank + 1 }
}

function shifted(nodes: readonly EditorMappedNode[], offset: number): EditorMappedNode[] {
  if (offset === 0) return nodes.slice()
  return nodes.map((node) => ({ ...node, start: node.start + offset, end: node.end + offset, tokens: node.tokens.map((token) => ({ ...token, start: token.start + offset, end: token.end + offset })) }))
}

/** Nodes touching one of `ranges`; ancestors contain what they touch, so a node keeps its parents. */
export function nodesInRanges(nodes: readonly EditorMappedNode[], ranges: readonly { from: number; to: number }[]): EditorMappedNode[] {
  return nodes.filter((node) => ranges.some((range) => node.start <= range.to && node.end >= range.from))
}

function active(range: { start: number; end: number }, selections: readonly Pick<SelectionRange, 'from' | 'to'>[]): boolean {
  return selections.some((selection) => selection.from === selection.to
    ? selection.from >= range.start && selection.from < range.end
    : selection.from < range.end && selection.to > range.start)
}

interface TaskBox { state: string; hideEnd: number; content: { start: number; end: number } | null }

/**
 * The task box of a list item. A box with nothing after it (`- [ ] `, what Enter
 * writes after a task) is a plain item whose text is `[ ]` to the engine, since a
 * task needs content; it is still drawn as a checkbox while the author fills it in.
 */
function taskBox(source: string, node: EditorMappedNode, children: readonly EditorMappedNode[] | undefined): TaskBox | null {
  const content = children?.find((candidate) => candidate.type === 'paragraph')
  if (!content || content.start <= node.start) return null
  const marker = source.slice(node.start, content.start)
  const task = /^[-*] [ \t]*\[([ xX_>?/!-])\]( [ \t]*)$/.exec(marker)
  if (task) return { state: task[1], hideEnd: content.start, content }
  // A 0.2 paragraph range keeps the item's trailing blanks.
  const text = source.slice(content.start, content.end).replace(/[ \t]+$/, '')
  const pending = /^\[([ xX_>?/!-])\]$/.exec(text)
  // Only a box and, at most, nested lists: a later paragraph makes it ordinary item text.
  if (!pending || !/^[-*] [ \t]*$/.test(marker) || children!.some((child) => child !== content && child.type !== 'list')) return null
  const textEnd = content.start + text.length
  const blank = /^[ \t]*/.exec(source.slice(textEnd))![0]
  return { state: pending[1], hideEnd: textEnd + blank.length, content: null }
}

function childrenByParent(nodes: readonly EditorMappedNode[]): Map<string, EditorMappedNode[]> {
  const byParent = new Map<string, EditorMappedNode[]>()
  for (const node of nodes) {
    const slash = node.path.lastIndexOf('/')
    const parent = slash < 0 ? '' : node.path.slice(0, slash)
    const siblings = byParent.get(parent) ?? []
    siblings.push(node)
    byParent.set(parent, siblings)
  }
  return byParent
}

export interface TaskMarker { from: number; to: number; itemEnd: number; content: { start: number; end: number } | null }

/** The hidden `- [ ] ` of every task item: from the bullet to where the item's text starts. */
export function liveTaskMarkers(source: string, mapped?: readonly EditorMappedNode[]): TaskMarker[] {
  const nodes = mapped ?? mappedNodes(source)
  const byParent = childrenByParent(nodes)
  const markers: TaskMarker[] = []
  for (const node of nodes) {
    if (node.type !== 'list_item') continue
    const box = taskBox(source, node, byParent.get(`${node.path}/children`))
    if (box) markers.push({ from: node.start, to: box.hideEnd, itemEnd: node.end, content: box.content })
  }
  return markers
}

/** The trimmed cell texts of one table source line, split at pipes outside code spans. */
function tableLineCells(source: string, lineStart: number, lineEnd: number): { start: number; end: number }[] {
  const line = source.slice(lineStart, lineEnd)
  const lead = /^[ \t]*(?:\+[ \t]*\|?|\|=?)/.exec(line)
  if (!lead) return []
  const spans: { start: number; end: number }[] = []
  let cellStart = lead[0].length
  const close = (at: number): void => {
    const text = line.slice(cellStart, at)
    const start = cellStart + (text.length - text.trimStart().length)
    const end = cellStart + text.trimEnd().length
    if (start < end) spans.push({ start: lineStart + start, end: lineStart + end })
    else if (at < line.length) spans.push({ start: lineStart + cellStart, end: lineStart + cellStart })
  }
  for (let index = cellStart; index < line.length; index++) {
    const char = line[index]
    if (char === '\\') { index++; continue }
    if (char === '`') {
      const run = /^`+/.exec(line.slice(index))![0]
      const closer = line.indexOf(run, index + run.length)
      if (closer > 0) index = closer + run.length - 1
      continue
    }
    if (char !== '|') continue
    close(index)
    cellStart = index + 1 + (line[index + 1] === '=' ? 1 : 0)
  }
  close(line.length)
  return spans
}

const combiningMark = /\p{M}/u
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function codePointWidth(ch: string): number {
  const point = ch.codePointAt(0)!
  if (ch === '\t') return 4
  if (combiningMark.test(ch) || (point >= 0x200b && point <= 0x200f) || point === 0x2060 || point === 0xfeff) return 0
  if ((point >= 0x1100 && point <= 0x115f)
    || (point >= 0x2e80 && point <= 0xa4cf && point !== 0x303f)
    || (point >= 0xac00 && point <= 0xd7a3)
    || (point >= 0xf900 && point <= 0xfaff)
    || (point >= 0xfe30 && point <= 0xfe4f)
    || (point >= 0xff00 && point <= 0xff60)
    || (point >= 0xffe0 && point <= 0xffe6)
    || (point >= 0x1f1e6 && point <= 0x1f1ff)
    || (point >= 0x1f300 && point <= 0x1faff)
    || (point >= 0x20000 && point <= 0x3fffd)) return 2
  return 1
}

/** Monospace columns, per grapheme: a joined emoji or a letter with its marks is one glyph. Tabs count 4. */
function displayWidth(text: string): number {
  let width = 0
  for (const { segment } of graphemes.segment(text)) {
    let widest = 0
    for (const ch of segment) widest = Math.max(widest, codePointWidth(ch))
    width += widest
  }
  return width
}

const tableWidthCache = new Map<string, number[]>()
let tableWidthCacheMisses = 0
export function liveTableWidthCacheMisses(): number { return tableWidthCacheMisses }

/** Semantic presentation derived from carve-js's document-space source map. */
function presentNodes(
  source: string,
  selections: readonly Pick<SelectionRange, 'from' | 'to'>[],
  nodes: readonly EditorMappedNode[],
  tableWidths?: ReadonlyMap<string, number[]>,
  visibleRanges?: readonly { from: number; to: number }[],
): { presentations: LivePresentation[]; widths: Map<string, number[]> } {
  const all: LivePresentation[] = []
  const byParent = childrenByParent(nodes)
  const textByAncestor = new Map<string, { start: number; end: number }>()
  for (const node of nodes) {
    if (node.type !== 'text') continue
    let ancestor = node.path.slice(0, Math.max(0, node.path.lastIndexOf('/')))
    while (ancestor) {
      const bounds = textByAncestor.get(ancestor)
      textByAncestor.set(ancestor, bounds
        ? { start: Math.min(bounds.start, node.start), end: Math.max(bounds.end, node.end) }
        : { start: node.start, end: node.end })
      ancestor = ancestor.slice(0, ancestor.lastIndexOf('/'))
    }
  }
  const textBounds = (node: EditorMappedNode): { start: number; end: number } | null => {
    return textByAncestor.get(node.path) ?? null
  }
  const tableCells: { tablePath: string; column: number; start: number; end: number; header: boolean }[] = []
  const nodesByPath = new Map(nodes.map((node) => [node.path, node]))
  const cellContent = (cell: EditorMappedNode): { start: number; end: number } | null => {
    return byParent.get(`${cell.path}/children`)?.find((child) => child.type === 'cell_paragraph') ?? textBounds(cell)
  }
  const tableWidgetClass = (node: EditorMappedNode): string | null => {
    let path = node.path
    while (path) {
      path = path.slice(0, path.lastIndexOf('/'))
      const cell = nodesByPath.get(path)
      if (cell?.type !== 'table_cell') continue
      const content = cellContent(cell)
      if (content?.start !== node.start || content.end !== node.end) return null
      return cell.node.header === true ? 'carve-live-table-header' : 'carve-live-table-cell'
    }
    return null
  }
  // A node under the cursor reveals its markers but keeps its line styling, so
  // a heading does not change size (and shift the text below) on click.
  const lineOnly: Pick<LivePresentation[], 'push'> = { push: (...items) => all.push(...items.filter((item) => item.kind === 'heading' || item.kind === 'line')) }
  for (const node of nodes) {
    if (!node.type) continue
    const box = node.type === 'list_item' ? taskBox(source, node, byParent.get(`${node.path}/children`)) : null
    // A task keeps its checkbox under the cursor, as in Obsidian: the caret never rests on the
    // marker, so only a selection across the marker reveals it.
    const revealed = box ? selections.some((selection) => selection.from < selection.to && selection.from < box.hideEnd && selection.to > node.start) : active(node, selections)
    const presentations = node.type !== 'text' && revealed ? lineOnly : all
    const authored = source.slice(node.start, node.end)
    for (const token of node.tokens) {
      if (token.role !== 'attribute' || active(token, selections)) continue
      const label = source.slice(token.start + 1, token.end - 1)
      presentations.push({ kind: 'line', at: token.start, className: 'carve-live-attribute-line' })
      presentations.push({ kind: 'widget', at: token.start, label, className: 'carve-live-attribute' })
      presentations.push({ kind: 'hide', from: token.start, to: token.end })
    }
    if (node.type === 'text') {
      const wikilink = /(!?)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g
      for (const match of authored.matchAll(wikilink)) {
        const start = node.start + match.index
        const end = start + match[0].length
        if (active({ start, end }, selections)) continue
        const embed = match[1] === '!'
        const target = legacyWikiText(match[2], match[3] !== undefined)
        const label = match[3] === undefined ? target : unescapePunctuation(match[3])
        if (embed) presentations.push({ kind: 'image', at: start, destination: target, alt: label })
        else presentations.push({ kind: 'widget', at: start, label: `↗ ${label}`, className: 'carve-live-wikilink', target })
        presentations.push({ kind: 'hide', from: start, to: end })
      }
      continue
    }
    if (node.type === 'inline_extension' && node.node.name === 'carve.wiki') {
      const wiki = node.node as InlineExtensionNode & typeof node.node
      const target = wiki.props?.target
      if (typeof target === 'string' && !active(node, selections)) {
        const fallback = wiki.fallback?.[0]
        const label = fallback?.type === 'text' ? fallback.value : target
        if (wiki.attrs?.keyValues?.some(([key]) => key === 'embed')) presentations.push({ kind: 'image', at: node.start, destination: target, alt: label })
        else {
          const tableClass = tableWidgetClass(node)
          presentations.push({ kind: 'widget', at: node.start, label: `↗ ${label}`, className: tableClass ? `carve-live-wikilink ${tableClass}` : 'carve-live-wikilink', target })
        }
        presentations.push({ kind: 'hide', from: node.start, to: node.end })
      }
      continue
    }
    if (node.type === 'heading') {
      // The range starts at the attribute lines; `=` is the 0.2 marker and `#` is accepted (C2-B-151, C2-B-152).
      const lastAttribute = node.tokens.filter((token) => token.block).at(-1)
      const lineStart = lastAttribute ? source.indexOf('\n', lastAttribute.end) + 1 : node.start
      const marker = /^(#{1,6}|={1,6})[ \t]+/.exec(source.slice(lineStart, node.end))
      if (marker) {
        presentations.push({ kind: 'heading', from: lineStart, to: node.end, level: marker[1].length })
        presentations.push({ kind: 'hide', from: lineStart, to: lineStart + marker[0].length })
      }
      continue
    }
    if (node.type === 'list_item') {
      if (box) {
        presentations.push({ kind: 'line', at: node.start, className: 'carve-live-list-item' })
        presentations.push({ kind: 'task', at: node.start, state: box.state })
        presentations.push({ kind: 'hide', from: node.start, to: box.hideEnd })
        if (box.content && /[xX-]/.test(box.state)) presentations.push({ kind: 'mark', from: box.content.start, to: box.content.end, className: box.state === '-' ? 'carve-live-task-cancelled' : 'carve-live-task-done' })
        continue
      }
      const content = byParent.get(`${node.path}/children`)?.find((candidate) => candidate.type === 'paragraph')
      if (!content || content.start <= node.start) continue
      const marker = source.slice(node.start, content.start)
      const ordered = /^(\d+|[A-Za-z])[.)][ \t]+$/.exec(marker)
      const bullet = /^[-*] [ \t]*$/.exec(marker)
      if (!ordered && !bullet) continue
      presentations.push({ kind: 'line', at: node.start, className: 'carve-live-list-item' })
      presentations.push({ kind: 'widget', at: node.start, label: ordered ? marker.trim() : '•', className: 'carve-live-list-marker' })
      presentations.push({ kind: 'hide', from: node.start, to: content.start })
      continue
    }
    if (node.type === 'link') {
      const text = textBounds(node)
      if (!text || source[node.start] !== '[' || source[text.end] !== ']') continue
      presentations.push({ kind: 'hide', from: node.start, to: text.start })
      presentations.push({ kind: 'mark', from: text.start, to: text.end, className: 'carve-live-link' })
      presentations.push({ kind: 'hide', from: text.end, to: node.end })
      continue
    }
    if (node.type === 'table_head' || node.type === 'table_body' || node.type === 'table_foot') {
      const tablePath = node.path.slice(0, node.path.lastIndexOf('/children/'))
      // A row with a cell spanning continuation lines has no source range in the
      // tree, nor has text joined across them, so its source lines split at their pipes.
      const rows = byParent.get(`${node.path}/children`)?.filter((candidate) => candidate.type === 'table_row') ?? []
      let rowIndex = 0
      for (let lineStart = node.start; lineStart < node.end;) {
        const breakAt = source.indexOf('\n', lineStart)
        const lineEnd = breakAt < 0 || breakAt >= node.end ? node.end : breakAt
        if (visibleRanges && !visibleRanges.some((range) => lineStart <= range.to && lineEnd >= range.from)) {
          lineStart = lineEnd + 1
          continue
        }
        while (rowIndex < rows.length && rows[rowIndex].end <= lineStart) rowIndex++
        const row = rows[rowIndex]
        const spans = row && row.start <= lineStart && lineStart < row.end ? [] : tableLineCells(source, lineStart, lineEnd)
        if (spans.length && presentations === all && !active({ start: lineStart, end: lineEnd + 1 }, selections)) {
          presentations.push({ kind: 'line', at: lineStart, className: 'carve-live-table-row' })
          if (node.type === 'table_head') presentations.push({ kind: 'line', at: lineStart, className: 'carve-live-table-header-row' })
          let cursor = lineStart
          for (const [column, span] of spans.entries()) {
            if (cursor < span.start) presentations.push({ kind: 'hide', from: cursor, to: span.start })
            const header = node.type === 'table_head'
            if (span.start < span.end) presentations.push({ kind: 'mark', from: span.start, to: span.end, className: header ? 'carve-live-table-header' : 'carve-live-table-cell' })
            tableCells.push({ tablePath, column, start: span.start, end: span.end, header })
            cursor = span.end
          }
          if (cursor < lineEnd) presentations.push({ kind: 'hide', from: cursor, to: lineEnd })
        } else if (spans.length) {
          presentations.push({ kind: 'line', at: lineStart, className: 'carve-live-table-row' })
          if (node.type === 'table_head') presentations.push({ kind: 'line', at: lineStart, className: 'carve-live-table-header-row' })
        }
        lineStart = lineEnd + 1
      }
      continue
    }
    if (node.type === 'table_row') {
      const sectionPath = node.path.slice(0, node.path.lastIndexOf('/children/'))
      const tablePath = sectionPath.slice(0, sectionPath.lastIndexOf('/children/'))
      const cells = byParent.get(`${node.path}/children`)?.filter((candidate) => candidate.type === 'table_cell') ?? []
      if (!cells.length) continue
      presentations.push({ kind: 'line', at: node.start, className: 'carve-live-table-row' })
      if (cells.some((cell) => cell.node.header === true)) presentations.push({ kind: 'line', at: node.start, className: 'carve-live-table-header-row' })
      let cursor = node.start
      for (const [column, cell] of cells.entries()) {
        if (cursor < cell.start) presentations.push({ kind: 'hide', from: cursor, to: cell.start })
        const text = cellContent(cell)
        if (text) {
          if (cell.start < text.start) presentations.push({ kind: 'hide', from: cell.start, to: text.start })
          const header = cell.node.header === true
          presentations.push({ kind: 'mark', from: text.start, to: text.end, className: header ? 'carve-live-table-header' : 'carve-live-table-cell' })
          if (presentations === all) tableCells.push({ tablePath, column, start: text.start, end: text.end, header })
          if (text.end < cell.end) presentations.push({ kind: 'hide', from: text.end, to: cell.end })
        } else {
          if (presentations === all) tableCells.push({ tablePath, column, start: cell.start, end: cell.start, header: cell.node.header === true })
          if (cell.start < cell.end) presentations.push({ kind: 'hide', from: cell.start, to: cell.end })
        }
        cursor = cell.end
      }
      if (cursor < node.end) presentations.push({ kind: 'hide', from: cursor, to: node.end })
      continue
    }
    if (node.type === 'code_block') {
      const firstBreak = authored.indexOf('\n')
      const lastBreak = authored.lastIndexOf('\n')
      const openingFence = /^(`{3,}|~{3,})/.exec(authored)?.[0]
      if (firstBreak < 0 || !openingFence) continue
      const openingEnd = node.start + firstBreak
      const closingStart = node.start + lastBreak + 1
      const closingBreak = source.indexOf('\n', closingStart)
      const closingEnd = closingBreak < 0 ? node.end : Math.min(node.end, closingBreak)
      const closingMatch = /^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})\s*$/.exec(source.slice(closingStart, closingEnd))
      const closingFence = closingMatch !== null && closingMatch[2][0] === openingFence[0] && closingMatch[2].length >= openingFence.length
      const closingRunStart = closingStart + (closingMatch?.[1].length ?? 0)
      const contentEnd = closingFence ? node.start + lastBreak : node.end
      const fenceClass = 'carve-live-code-block carve-live-code-fence'
      const lineStart = (pos: number): number => source.lastIndexOf('\n', pos - 1) + 1
      all.push({ kind: 'line', at: lineStart(node.start), className: fenceClass })
      // A long block decorates only the lines in view; caret moves rebuild these.
      const contentStop = closingFence ? closingStart : node.end
      for (let at = openingEnd + 1; at < contentStop;) {
        const view = visibleRanges?.find((range) => range.to >= at)
        if (visibleRanges && !view) break
        if (view && view.from > at) at = Math.max(at, lineStart(Math.min(view.from, contentStop)))
        if (at >= contentStop) break
        all.push({ kind: 'line', at: lineStart(at), className: 'carve-live-code-block' })
        const next = source.indexOf('\n', at)
        at = next < 0 ? node.end : next + 1
      }
      if (closingFence) all.push({ kind: 'line', at: lineStart(closingStart), className: fenceClass })
      if (!active({ start: node.start, end: openingEnd + 1 }, selections)) {
        const label = authored.slice(openingFence.length, firstBreak).trim()
        if (label) all.push({ kind: 'widget', at: node.start, label, className: 'carve-live-code-language' })
        all.push({ kind: 'hide', from: node.start, to: openingEnd })
      }
      if (!revealed && openingEnd + 1 < contentEnd) all.push({ kind: 'mark', from: openingEnd + 1, to: contentEnd, className: 'carve-live-code-block-content' })
      if (closingFence && !active({ start: closingRunStart, end: closingEnd }, selections)) all.push({ kind: 'hide', from: closingRunStart, to: closingEnd })
      continue
    }
    if (node.type === 'image') {
      const image = /^!\[([^\]]*)\]\(([^)]*)\)$/.exec(authored)
      if (!image) continue
      presentations.push({ kind: 'image', at: node.start, destination: image[2], alt: image[1] || image[2] })
      presentations.push({ kind: 'hide', from: node.start, to: node.end })
      continue
    }
    if (node.type === 'footnote_ref') {
      const reference = /^\[\^([^\]]+)\]$/.exec(authored)
      if (!reference) continue
      presentations.push({ kind: 'widget', at: node.start, label: reference[1], className: 'carve-live-footnote-ref' })
      presentations.push({ kind: 'hide', from: node.start, to: node.end })
      continue
    }
    if (node.type === 'footnote') {
      const content = byParent.get(`${node.path}/children`)?.[0]
      const marker = /^\[\^([^\]]+)\]:[ \t]*/.exec(authored)
      if (!content || !marker || content.start <= node.start) continue
      presentations.push({ kind: 'widget', at: node.start, label: `↳ ${marker[1]}`, className: 'carve-live-footnote-def' })
      presentations.push({ kind: 'hide', from: node.start, to: content.start })
      continue
    }
    if (node.type === 'admonition') {
      const firstBreak = authored.indexOf('\n')
      const lastBreak = authored.lastIndexOf('\n')
      if (firstBreak < 0 || lastBreak <= firstBreak || !authored.startsWith(':::')) continue
      const label = authored.slice(3, firstBreak).trim() || 'block'
      presentations.push({ kind: 'widget', at: node.start, label, className: 'carve-live-container-label' })
      presentations.push({ kind: 'hide', from: node.start, to: node.start + firstBreak + 1 })
      presentations.push({ kind: 'line', at: node.start + firstBreak + 1, className: 'carve-live-container' })
      presentations.push({ kind: 'hide', from: node.start + lastBreak, to: node.end })
      continue
    }
    if (node.type === 'figure') {
      const target = byParent.get(node.path)?.find((candidate) => candidate.path === `${node.path}/target`)
      const caption = textBounds({ ...node, path: `${node.path}/caption` })
      if (target && caption && target.end < caption.start) {
        presentations.push({ kind: 'hide', from: target.end, to: caption.start })
        presentations.push({ kind: 'mark', from: caption.start, to: caption.end, className: 'carve-live-caption' })
      }
      continue
    }
    if (node.type === 'caption' && node.path.endsWith('/caption')) {
      // A 0.2 image paragraph holds its caption (C2-H-020); 0.1 wrapped both in a figure.
      const owner = node.path.slice(0, -'/caption'.length)
      const image = byParent.get(`${owner}/children`)?.find((candidate) => candidate.type === 'image')
      const caption = textBounds(node)
      if (image && caption && image.end < caption.start) {
        presentations.push({ kind: 'hide', from: image.end, to: caption.start })
        presentations.push({ kind: 'mark', from: caption.start, to: caption.end, className: 'carve-live-caption' })
      }
      continue
    }
    if (node.type === 'math') {
      const math = /^(\$+`)([\s\S]*)(`)$/.exec(authored)
      if (!math) continue
      const contentStart = node.start + math[1].length
      const contentEnd = node.end - math[3].length
      presentations.push({ kind: 'hide', from: node.start, to: contentStart })
      presentations.push({ kind: 'mark', from: contentStart, to: contentEnd, className: 'carve-live-math' })
      presentations.push({ kind: 'hide', from: contentEnd, to: node.end })
      continue
    }
    if (node.type === 'comment') {
      if (authored.startsWith('{%') && authored.endsWith('%}')) {
        presentations.push({ kind: 'hide', from: node.start, to: node.start + 2 })
        presentations.push({ kind: 'mark', from: node.start + 2, to: node.end - 2, className: 'carve-live-comment' })
        presentations.push({ kind: 'hide', from: node.end - 2, to: node.end })
      } else if (authored.startsWith('%%')) {
        const marker = /^%%[ \t]*/.exec(authored)![0]
        presentations.push({ kind: 'hide', from: node.start, to: node.start + marker.length })
        presentations.push({ kind: 'mark', from: node.start + marker.length, to: node.end, className: 'carve-live-comment' })
      }
      continue
    }
    if (node.type === 'insert' || node.type === 'delete') {
      const content = textBounds(node)
      if (!content) continue
      presentations.push({ kind: 'hide', from: node.start, to: content.start })
      presentations.push({ kind: 'mark', from: content.start, to: content.end, className: node.type === 'insert' ? 'carve-live-insert' : 'carve-live-delete' })
      presentations.push({ kind: 'hide', from: content.end, to: node.end })
      continue
    }
    if (node.type === 'critic_comment' && authored.startsWith('{#') && authored.endsWith('#}')) {
      presentations.push({ kind: 'hide', from: node.start, to: node.start + 2 })
      presentations.push({ kind: 'mark', from: node.start + 2, to: node.end - 2, className: 'carve-live-comment' })
      presentations.push({ kind: 'hide', from: node.end - 2, to: node.end })
      continue
    }
    if ((node.type === 'tag' && authored.startsWith('#')) || (node.type === 'mention' && authored.startsWith('@'))) {
      presentations.push({ kind: 'hide', from: node.start, to: node.start + 1 })
      presentations.push({ kind: 'mark', from: node.start + 1, to: node.end, className: node.type === 'tag' ? 'carve-live-tag' : 'carve-live-mention' })
      continue
    }
    if (node.type === 'raw_inline') {
      const raw = /^`([\s\S]*)`\{=([^}]+)\}$/.exec(authored)
      if (!raw) continue
      const contentStart = node.start + 1
      const contentEnd = contentStart + raw[1].length
      presentations.push({ kind: 'widget', at: node.start, label: raw[2], className: 'carve-live-raw-format' })
      presentations.push({ kind: 'hide', from: node.start, to: contentStart })
      presentations.push({ kind: 'mark', from: contentStart, to: contentEnd, className: 'carve-live-raw' })
      presentations.push({ kind: 'hide', from: contentEnd, to: node.end })
      continue
    }
    const classes: Record<string, string> = {
      emphasis: 'carve-live-emphasis', strong: 'carve-live-strong',
      strikethrough: 'carve-live-strikethrough', code: 'carve-live-code',
    }
    const className = classes[node.type]
    if (!className || authored.length < 2 || authored[0] !== authored.at(-1)) continue
    presentations.push({ kind: 'hide', from: node.start, to: node.start + 1 })
    presentations.push({ kind: 'mark', from: node.start + 1, to: node.end - 1, className })
    presentations.push({ kind: 'hide', from: node.end - 1, to: node.end })
  }
  const hides = all.filter((item): item is Extract<LivePresentation, { kind: 'hide' }> => item.kind === 'hide')
    .sort((a, b) => a.from - b.from || a.to - b.to)
  const mergedHides: { from: number; to: number }[] = []
  for (const hide of hides) {
    const last = mergedHides.at(-1)
    if (last && hide.from <= last.to) last.to = Math.max(last.to, hide.to)
    else mergedHides.push({ from: hide.from, to: hide.to })
  }
  const widgets = all.filter((item): item is Extract<LivePresentation, { kind: 'widget' | 'image' }> => item.kind === 'widget' || item.kind === 'image')
    .sort((a, b) => a.at - b.at)
  const firstAtOrAfter = <T>(items: readonly T[], at: number, position: (item: T) => number): number => {
    let low = 0
    let high = items.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (position(items[middle]) < at) low = middle + 1
      else high = middle
    }
    return low
  }
  const widths = new Map<string, number[]>()
  const displayedWidths = tableCells.map((cell) => {
    let width = 0
    let cursor = cell.start
    for (let index = firstAtOrAfter(mergedHides, cell.start, (hide) => hide.to); index < mergedHides.length && mergedHides[index].from < cell.end; index++) {
      const hide = mergedHides[index]
      if (cursor < hide.from) width += displayWidth(source.slice(cursor, Math.min(cell.end, hide.from)))
      cursor = Math.max(cursor, Math.min(cell.end, hide.to))
    }
    if (cursor < cell.end) width += displayWidth(source.slice(cursor, cell.end))
    for (let index = firstAtOrAfter(widgets, cell.start, (widget) => widget.at); index < widgets.length && widgets[index].at < cell.end; index++) {
      const widget = widgets[index]
      width += widget.kind === 'image' ? 12 : displayWidth(widget.label)
    }
    const columns = widths.get(cell.tablePath) ?? []
    columns[cell.column] = Math.max(columns[cell.column] ?? 7, width)
    widths.set(cell.tablePath, columns)
    return width
  })
  tableCells.forEach((cell, index) => {
    const remaining = (tableWidths?.get(cell.tablePath)?.[cell.column] ?? widths.get(cell.tablePath)?.[cell.column] ?? 7) - displayedWidths[index]
    if (remaining > 0) all.push({ kind: 'widget', at: cell.end, label: '', className: cell.header ? 'carve-live-table-pad carve-live-table-header' : 'carve-live-table-pad', style: `width: ${remaining}ch` })
    all.push({ kind: 'widget', at: cell.end, label: '', className: 'carve-live-table-gap' })
  })
  return { presentations: all, widths }
}

export function livePresentations(
  source: string,
  selections: readonly Pick<SelectionRange, 'from' | 'to'>[],
  mapped?: readonly EditorMappedNode[],
  fullNodes?: readonly EditorMappedNode[],
  visibleRanges?: readonly { from: number; to: number }[],
): LivePresentation[] {
  const nodes = mapped ?? mappedNodes(source)
  const allNodes = fullNodes ?? nodes
  const widths = new Map<string, number[]>()
  for (const table of nodes) {
    if (table.type !== 'table') continue
    const key = source.slice(table.start, table.end)
    let columns = tableWidthCache.get(key)
    if (columns) {
      tableWidthCache.delete(key)
      tableWidthCache.set(key, columns)
    } else {
      const tableNodes = allNodes.filter((node) => node.path === table.path || node.path.startsWith(`${table.path}/`))
      columns = presentNodes(source, [], tableNodes).widths.get(table.path) ?? []
      tableWidthCacheMisses++
      tableWidthCache.set(key, columns)
      if (tableWidthCache.size > 32) {
        const oldest = tableWidthCache.keys().next()
        if (!oldest.done) tableWidthCache.delete(oldest.value)
      }
    }
    widths.set(table.path, columns)
  }
  return presentNodes(source, selections, nodes, widths, visibleRanges).presentations
}

class MarkerWidget extends WidgetType {
  constructor(private label: string, private className: string, private destination?: string, private resolved = true, private style?: string) { super() }
  toDOM(): HTMLElement { const span = createSpan(); span.className = this.className; span.textContent = this.label; if (this.style) span.setAttribute('style', this.style); if (this.destination !== undefined) { span.dataset.carveTarget = this.destination; span.classList.add('internal-link'); span.classList.toggle('is-unresolved', !this.resolved) } return span }
  eq(other: MarkerWidget): boolean { return this.label === other.label && this.className === other.className && this.destination === other.destination && this.resolved === other.resolved && this.style === other.style }
}

/** The edit that toggles the task marker of the list item starting at `at`: `x` unchecks, any other state checks. */
export function taskToggle(source: string, at: number): { from: number; to: number; insert: string } | null {
  const rest = /[^\r\n]*/y
  rest.lastIndex = at
  const line = rest.exec(source)?.[0] ?? ''
  const marker = new RegExp(String.raw`^(?:${BULLET_MARKER}|${ORDERED_MARKER}) [ \t]*\[([ xX_>?/!-])\]`).exec(line)
  const box = marker ? marker[0].length - 3 : attributedItem(line)?.box
  if (box === undefined || box === null) return null
  const from = at + box + 1
  return { from, to: from + 1, insert: /[xX]/.test(source[from]) ? ' ' : 'x' }
}

class TaskWidget extends WidgetType {
  constructor(private state: string) { super() }
  toDOM(view: EditorView): HTMLElement {
    const box = createEl('input')
    box.type = 'checkbox'
    box.className = 'task-list-item-checkbox carve-live-task-checkbox'
    box.checked = /[xX]/.test(this.state)
    box.tabIndex = -1
    if (!/[ xX]/.test(this.state)) box.dataset.taskState = this.state
    // Keep the caret where it is; the click edits the source, like Obsidian's own tasks.
    box.addEventListener('mousedown', (event) => event.preventDefault())
    // The box only mirrors the source: a native toggle would outlive an undo, since eq() reuses this DOM.
    box.addEventListener('click', (event) => {
      event.preventDefault()
      const change = view.state.readOnly ? null : taskToggle(view.state.doc.toString(), view.posAtDOM(box))
      if (change) view.dispatch({ changes: change, userEvent: 'input' })
    })
    return box
  }
  eq(other: TaskWidget): boolean { return this.state === other.state }
}

/** Where a caret left of a task box belongs: the indentation before the bullet counts too. */
function caretZoneStart(source: string, marker: Pick<TaskMarker, 'from'>): number {
  const lineStart = source.lastIndexOf('\n', marker.from - 1) + 1
  return /^[ \t]*$/.test(source.slice(lineStart, marker.from)) ? lineStart : marker.from
}

/** Where a caret that landed left of a task box, or on its hidden marker, goes: after the box. */
export function taskCaretTarget(source: string, markers: readonly Pick<TaskMarker, 'from' | 'to'>[], head: number): number | null {
  for (const marker of markers) {
    if (marker.from < marker.to && head >= caretZoneStart(source, marker) && head < marker.to) return marker.to
  }
  return null
}

export interface TaskBackspaceEdit { changes: { from: number; to: number; insert: string }[]; head: number }

const BLANK_LINE = /^[ \t>]*$/

/**
 * Backspace at the start of a task's text removes the box and the bullet together.
 * The text becomes its own paragraph, so it gets blank lines where the engine would
 * otherwise fold it into the item above or the next item into it. An empty task
 * line loses its marker, like Enter on it. Null when `head` is not at a task's text.
 */
export function taskBackspaceEdit(source: string, head: number): TaskBackspaceEdit | null {
  const lineStart = source.lastIndexOf('\n', head - 1) + 1
  if (!/^[ \t>]*[-*] [ \t]*\[[ xX_>?/!-]\][ \t]*$/.test(source.slice(lineStart, head))) return null
  const marker = liveTaskMarkers(source).find((candidate) => candidate.to === head)
  if (!marker) return null
  const prefix = source.slice(lineStart, marker.from)
  if (!/^[ \t>]*$/.test(prefix)) return null
  const lineEnd = source.indexOf('\n', head) < 0 ? source.length : source.indexOf('\n', head)
  if (!marker.content) return emptyTaskEdit(source, lineStart, lineEnd, marker.itemEnd)
  // A blank line inside a quote keeps the quote markers.
  const blank = prefix.includes('>') ? prefix.replace(/[ \t]+$/, '') : ''
  const changes: TaskBackspaceEdit['changes'] = []
  let shift = 0
  if (lineStart > 0) {
    const previousStart = source.lastIndexOf('\n', lineStart - 2) + 1
    if (!BLANK_LINE.test(source.slice(previousStart, lineStart - 1))) { changes.push({ from: lineStart, to: lineStart, insert: `${blank}\n` }); shift = blank.length + 1 }
  }
  changes.push({ from: marker.from, to: marker.to, insert: '' })
  // After the text, and after the rest of the item, so neither folds what follows.
  const separate = (end: number): void => {
    const lineEnd = source.indexOf('\n', end)
    if (lineEnd < 0 || changes.some((change) => change.from === lineEnd)) return
    const nextEnd = source.indexOf('\n', lineEnd + 1)
    if (!BLANK_LINE.test(source.slice(lineEnd + 1, nextEnd < 0 ? source.length : nextEnd))) changes.push({ from: lineEnd, to: lineEnd, insert: `\n${blank}` })
  }
  separate(marker.content.end)
  separate(Math.max(marker.content.end, source[marker.itemEnd - 1] === '\n' ? marker.itemEnd - 1 : marker.itemEnd))
  const result = { changes, head: marker.from + shift }
  let next = source
  for (const change of [...changes].reverse()) next = next.slice(0, change.from) + change.insert + next.slice(change.to)
  // The engine decides: the text opens a paragraph of its own and no other item is lost.
  const items = (nodes: readonly EditorMappedNode[]): number => nodes.filter((node) => node.type === 'list_item').length
  const reparsed = mappedNodes(next)
  return reparsed.some((node) => node.type === 'paragraph' && node.start === result.head) && items(reparsed) === items(mappedNodes(source)) - 1 ? result : null
}

/**
 * The empty task line loses its marker, like Enter on it. Its nested items move out
 * to its column, so they do not become children of the item above.
 */
function emptyTaskEdit(source: string, lineStart: number, lineEnd: number, itemEnd: number): TaskBackspaceEdit | null {
  // A blockquote prefix stays; indentation is measured inside it.
  const QUOTE = /^(?:[ \t]*>[ \t]?)*/
  const quote = QUOTE.exec(source.slice(lineStart, lineEnd))![0]
  const changes: TaskBackspaceEdit['changes'] = [{ from: lineStart, to: lineEnd, insert: quote.replace(/[ \t]+$/, '') }]
  const indent = /^[ \t]*/.exec(source.slice(lineStart + quote.length, lineEnd))![0].length
  const restEnd = source[itemEnd - 1] === '\n' ? itemEnd - 1 : itemEnd
  if (restEnd > lineEnd + 1) {
    const lines = source.slice(lineEnd + 1, restEnd).split('\n').map((line) => ({ line, quote: QUOTE.exec(line)![0].length }))
    const content = lines.filter(({ line, quote: length }) => line.slice(length).trim())
    const shift = Math.min(...content.map(({ line, quote: length }) => /^ */.exec(line.slice(length))![0].length)) - indent
    if (!Number.isFinite(shift) || shift < 0) return null
    let offset = lineEnd + 1
    for (const { line, quote: length } of lines) {
      if (shift && line.slice(length).trim()) changes.push({ from: offset + length, to: offset + length + shift, insert: '' })
      offset += line.length + 1
    }
  }
  const result = { changes, head: lineStart + changes[0].insert.length }
  let next = source
  for (const change of [...changes].reverse()) next = next.slice(0, change.from) + change.insert + next.slice(change.to)
  // Only the task's ancestors may span the emptied line; any other item there adopted its children.
  const spanning = (text: string): number => mappedNodes(text).filter((node) => node.type === 'list_item' && node.start < lineStart && node.end > lineStart).length
  return spanning(next) <= spanning(source) ? result : null
}

const setTaskMarkers = StateEffect.define<DecorationSet>()
const TASK_MARKER = Decoration.mark({})

/** The hidden task markers, refreshed with the decorations and mapped through edits in between. */
const taskMarkerField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setTaskMarkers)) return effect.value
    // Past the size limit the preview is off and the markers are plain source again.
    if (tr.docChanged && livePreviewDelay(tr.newDoc.length) === null) return Decoration.none
    return tr.docChanged ? value.map(tr.changes) : value
  },
})

function markerList(set: DecorationSet): Array<{ from: number; to: number }> {
  const list: Array<{ from: number; to: number }> = []
  for (const cursor = set.iter(); cursor.value; cursor.next()) list.push({ from: cursor.from, to: cursor.to })
  return list
}

/** A caret never rests on a hidden task marker or left of its box, as in Obsidian. */
const taskCaretFilter = EditorState.transactionFilter.of((tr): Transaction | readonly (Transaction | TransactionSpec)[] => {
  const effect = tr.effects.find((candidate) => candidate.is(setTaskMarkers))
  if (!tr.selection && !tr.docChanged && !effect) return tr
  const set = (effect?.value) ?? tr.startState.field(taskMarkerField, false)?.map(tr.changes)
  if (!set || set.size === 0) return tr
  const markers = markerList(set)
  const source = tr.newDoc.toString()
  let changed = false
  const ranges = tr.newSelection.ranges.map((range) => {
    if (!range.empty) return range
    const target = taskCaretTarget(source, markers, range.head)
    if (target === null) return range
    changed = true
    return EditorSelection.cursor(target)
  })
  return changed ? [tr, { selection: EditorSelection.create(ranges, tr.newSelection.mainIndex), sequential: true }] : tr
})

/** ArrowLeft at a task's text goes to the end of the line above, not onto the box. */
const leftOverTask: Command = (view) => {
  const selection = view.state.selection.main
  if (!selection.empty || view.state.selection.ranges.length > 1) return false
  const marker = markerList(view.state.field(taskMarkerField)).find((candidate) => candidate.from < candidate.to && candidate.to === selection.head)
  if (!marker) return false
  const zone = caretZoneStart(view.state.doc.toString(), marker)
  if (zone > 0) view.dispatch({ selection: EditorSelection.cursor(zone - 1), scrollIntoView: true, userEvent: 'select' })
  return true
}

const backspaceTask: Command = (view) => {
  const selection = view.state.selection.main
  if (!selection.empty || view.state.selection.ranges.length > 1 || view.state.readOnly) return false
  const edit = taskBackspaceEdit(view.state.doc.toString(), selection.head)
  if (!edit) return false
  view.dispatch({ changes: edit.changes, selection: EditorSelection.cursor(edit.head), scrollIntoView: true, userEvent: 'delete.backward' })
  return true
}

class ImageWidget extends WidgetType {
  constructor(private source: string | null, private alt: string, private destination?: string, private resolved = true) { super() }
  toDOM(): HTMLElement {
    if (!this.source) { const badge = createSpan(); badge.className = 'carve-live-image'; badge.textContent = `🖼 ${this.alt}`; if (this.destination) { badge.dataset.carveTarget = this.destination; badge.classList.add('internal-link'); badge.classList.toggle('is-unresolved', !this.resolved) } return badge }
    const image = createEl('img'); image.className = 'carve-live-image-preview'; image.src = this.source; image.alt = this.alt; image.loading = 'lazy'; return image
  }
  eq(other: ImageWidget): boolean { return this.source === other.source && this.alt === other.alt && this.destination === other.destination && this.resolved === other.resolved }
}

export type ImageResolver = (destination: string) => string | null
export type WikiResolver = (destination: string) => boolean
export const refreshWikiLinks = StateEffect.define<void>()

function decorations(source: string, nodes: readonly EditorMappedNode[], selections: readonly SelectionRange[], fullNodes: readonly EditorMappedNode[], visibleRanges: readonly { from: number; to: number }[], resolveImage?: ImageResolver, resolveWiki?: WikiResolver): DecorationSet {
  const ranges = livePresentations(source, selections, nodes, fullNodes, visibleRanges).flatMap((item) => {
    if (item.kind === 'hide') {
      // ViewPlugin decorations cannot replace a line break. Keep each break in
      // place and hide only the marker text on either side of it.
      const hidden = []
      for (let from = item.from; from < item.to;) {
        const breakAt = source.indexOf('\n', from)
        const to = breakAt < 0 || breakAt >= item.to ? item.to : breakAt
        if (from < to) hidden.push(Decoration.replace({}).range(from, to))
        from = to + 1
      }
      return hidden
    }
    if (item.kind === 'mark') return [Decoration.mark({ class: item.className }).range(item.from, item.to)]
    if (item.kind === 'widget') { const target = item.target; return [Decoration.widget({ widget: new MarkerWidget(item.label, item.className, target, target ? resolveWiki?.(target) ?? true : true, item.style), side: -1 }).range(item.at)] }
    if (item.kind === 'task') return [Decoration.widget({ widget: new TaskWidget(item.state), side: -1 }).range(item.at)]
    if (item.kind === 'image') { const wiki = source.slice(item.at).startsWith('![[') || source.slice(item.at).startsWith(':wiki['); return [Decoration.widget({ widget: new ImageWidget(resolveImage?.(item.destination) ?? null, item.alt, wiki ? item.destination : undefined, wiki ? resolveWiki?.(item.destination) ?? true : true), side: -1 }).range(item.at)] }
    if (item.kind === 'line') return [Decoration.line({ class: item.className }).range(item.at)]
    return [Decoration.line({ class: `carve-live-heading carve-live-heading-${item.level}` }).range(item.from)]
  })
  return Decoration.set(ranges, true)
}

interface ParsedWindow { source: string; from: number; to: number; nodes: EditorMappedNode[] }

class LivePreviewState {
  decorations: DecorationSet = Decoration.none
  private parsed: ParsedWindow | null = null
  private source: string
  private timer: number | null = null
  constructor(view: EditorView, private resolveImage?: ImageResolver, private resolveWiki?: WikiResolver) {
    this.source = view.state.doc.toString()
    this.schedule(view)
  }

  update(update: ViewUpdate): void {
    if (update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(refreshWikiLinks))) && this.parsed?.source === this.source) this.decorations = this.present(update.view)
    if (update.docChanged) {
      this.source = update.state.doc.toString()
      // A break typed inside a hidden range maps it across the break, which a
      // ViewPlugin may not decorate; drop those until the next parse redraws.
      const doc = update.state.doc
      this.decorations = this.decorations.map(update.changes).update({
        filter: (from, to, value) => !(value.point && from < to && doc.sliceString(from, to).includes('\n')),
      })
      this.schedule(update.view)
      return
    }
    const parsed = this.parsed
    if (!parsed || parsed.source !== this.source) return
    if (update.viewportChanged) {
      const { from, to } = update.view.viewport
      if (from < parsed.from || to > parsed.to) this.schedule(update.view)
    }
    // Only what is on screen is presented, so a caret move on a large note
    // costs the visible nodes rather than every node in the document.
    if (update.selectionSet || update.viewportChanged) this.decorations = this.present(update.view)
  }

  destroy(): void { if (this.timer !== null) window.clearTimeout(this.timer) }

  private present(view: EditorView): DecorationSet {
    const parsed = this.parsed!
    return decorations(parsed.source, nodesInRanges(parsed.nodes, view.visibleRanges), view.state.selection.ranges, parsed.nodes, view.visibleRanges, this.resolveImage, this.resolveWiki)
  }

  private schedule(view: EditorView): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    const delay = livePreviewDelay(this.source.length)
    if (delay === null) {
      this.parsed = null
      this.decorations = Decoration.none
      return
    }
    const expected = this.source
    this.timer = window.setTimeout(() => {
      this.timer = null
      if (view.state.doc.toString() !== expected) return
      const { from, to } = livePreviewWindow(expected, view.viewport.from, view.viewport.to)
      const nodes = shifted(mappedNodes(expected.slice(from, to)), from)
      this.parsed = { source: expected, from, to, nodes }
      const markers = Decoration.set(liveTaskMarkers(expected, nodes).filter((marker) => marker.from < marker.to).map((marker) => TASK_MARKER.range(marker.from, marker.to)), true)
      this.decorations = this.present(view)
      // Also asks CodeMirror to sample the updated provider. A caret the markers now
      // cover moves after its box, and update() redraws for that selection.
      view.dispatch({ effects: setTaskMarkers.of(markers) })
    }, delay)
  }
}

/** Live Preview that keeps Carve source authoritative and reveals syntax at the cursor. */
export function createCarveLivePreview(resolveImage?: ImageResolver, resolveWiki?: WikiResolver): Extension {
  return [
    taskMarkerField,
    taskCaretFilter,
    EditorView.atomicRanges.of((view) => view.state.field(taskMarkerField)),
    Prec.high(keymap.of([{ key: 'Backspace', run: backspaceTask }, { key: 'ArrowLeft', run: leftOverTask }])),
    ViewPlugin.define((view) => new LivePreviewState(view, resolveImage, resolveWiki), { decorations: (value) => value.decorations }),
  ]
}

export const carveLivePreview: Extension = createCarveLivePreview()
