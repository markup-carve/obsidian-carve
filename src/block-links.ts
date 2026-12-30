import { NODE_TYPES, parse, type Block, type Node } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'
import { encodePathHref } from './export-html.js'

export interface BlockLinkEdit { id: string; label: string; change?: { from: number; insert: string } }

/** Find the smallest editable block containing the caret, then give it a stable authored id. */
export function blockLinkEdit(source: string, cursor: number): BlockLinkEdit | null {
  const tree = parse(source, { positions: true })
  const offset = byteToUtf16(source)
  const selected: { node: Block | null } = { node: null }
  const used = new Set<string>()
  const collectIds = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      if (node.attrs?.id) used.add(node.attrs.id)
      if (node.type === 'heading' && node.generatedId) used.add(node.generatedId)
      if ('children' in node && Array.isArray(node.children)) collectIds(node.children)
    }
  }
  collectIds(tree.children)
  const visit = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      if (!node.pos) continue
      const start = offset(node.pos.startOffset), end = offset(node.pos.endOffset)
      if (cursor < start || cursor > end) continue
      if (NODE_TYPES.block.includes(node.type) && !['list', 'block_quote', 'frontmatter', 'comment', 'include', 'link_reference_definition', 'abbreviation_def', 'snippet_definition', 'citation_definition'].includes(node.type)) selected.node = node as Block
      if ('children' in node && Array.isArray(node.children)) visit(node.children)
    }
  }
  visit(tree.children)
  const chosen = selected.node
  if (!chosen?.pos) return null
  const start = offset(chosen.pos.startOffset)
  const lineStart = source.lastIndexOf('\n', start - 1) + 1
  const content = source.slice(start, offset(chosen.pos.endOffset)).replace(/^(?:\{[^\n]*\}\n)+/, '').split('\n', 1)[0]
  const label = content.replace(/^[=#>*+\-\d.)\s]+/, '').trim().slice(0, 60) || 'Block'
  if (chosen.attrs?.id) return { id: chosen.attrs.id, label }
  const base = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'block'
  let id = base, next = 2
  while (used.has(id)) id = `${base}-${next++}`
  // Only quote markers repeat on the next line; a list marker, its attributes, a task box or a footnote label would open another block.
  const continuation = source.slice(lineStart, start).replace(/\{(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^"'}])*\}|\[[^\]]*\]/g, (marker) => ' '.repeat(marker.length)).replace(/[^>\t]/g, ' ')
  return { id, label, change: { from: start, insert: `{#${id}}\n${continuation}` } }
}

export function blockLink(path: string, target: BlockLinkEdit): string {
  const label = target.label.replace(/[\\[\]]/g, '\\$&')
  const destination = encodePathHref(path)
  return `[${label}](/${destination}#${encodeURIComponent(target.id)})`
}
