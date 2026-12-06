import { foldEffect, foldGutter, foldService, foldedRanges, foldAll, toggleFold, unfoldAll } from '@codemirror/language'
import { type Extension } from '@codemirror/state'
import { type EditorView } from '@codemirror/view'
import { mappedNodes } from './engine.js'

export interface SourceFoldRange { kind: 'heading' | 'block' | 'list'; line: number; from: number; to: number }

function lineEnd(source: string, from: number): number {
  const end = source.indexOf('\n', from)
  return end < 0 ? source.length : end
}

export function sourceFoldRanges(source: string): SourceFoldRange[] {
  const nodes = mappedNodes(source)
  const headings = nodes.filter((node) => node.type === 'heading' && typeof node.node.level === 'number')
  const ranges: SourceFoldRange[] = []
  for (let index = 0; index < headings.length; index++) {
    const node = headings[index]
    const lastAttribute = node.tokens.filter((token) => token.block).at(-1)
    const markerStart = lastAttribute ? source.indexOf('\n', lastAttribute.end) + 1 : node.start
    const from = lineEnd(source, markerStart)
    const next = headings.slice(index + 1).find((candidate) => (candidate.node.level as number) <= (node.node.level as number))
    const to = next ? source.lastIndexOf('\n', next.start - 1) : source.length
    if (to > from) ranges.push({ kind: 'heading', line: source.slice(0, markerStart).split('\n').length, from, to })
  }
  for (const node of nodes) {
    const kind = node.type === 'code_block' || node.type === 'div' || node.type === 'admonition' ? 'block'
      : node.type === 'list_item' && nodes.some((child) => child.path.startsWith(`${node.path}/children/`) && child.type === 'list') ? 'list' : null
    if (!kind) continue
    const lastAttribute = kind === 'block' ? node.tokens.filter((token) => token.block).at(-1) : undefined
    const markerStart = lastAttribute ? source.indexOf('\n', lastAttribute.end) + 1 : node.start
    const from = lineEnd(source, markerStart)
    if (node.end > from) ranges.push({ kind, line: source.slice(0, markerStart).split('\n').length, from, to: node.end })
  }
  return ranges
}

let cachedSource = ''
let cachedRanges: SourceFoldRange[] = []
function rangesFor(source: string): SourceFoldRange[] {
  if (source !== cachedSource) { cachedSource = source; cachedRanges = sourceFoldRanges(source) }
  return cachedRanges
}

export const sourceFolding: Extension = [foldGutter(), foldService.of((state, lineStart) => {
  const range = rangesFor(state.doc.toString()).find((item) => state.doc.line(item.line).from === lineStart)
  return range ? { from: range.from, to: range.to } : null
})]

export function runSourceFold(view: EditorView, action: 'all' | 'unfold' | 'headings' | 'toggle'): boolean {
  if (action === 'all') return foldAll(view)
  if (action === 'unfold') return unfoldAll(view)
  if (action === 'toggle') return toggleFold(view)
  const folded = foldedRanges(view.state)
  const effects = rangesFor(view.state.doc.toString()).filter((range) => {
    if (range.kind !== 'heading') return false
    let present = false
    folded.between(range.from, range.to, (from, to) => { if (from === range.from && to === range.to) present = true })
    return !present
  })
    .map((range) => foldEffect.of({ from: range.from, to: range.to }))
  if (effects.length) view.dispatch({ effects })
  return true
}
