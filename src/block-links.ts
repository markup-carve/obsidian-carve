import { NODE_TYPES, parse, type Block, type Node } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'
import { blocksFromDocument, headingsFromDocument } from './metadata.js'

export interface BlockLinkEdit { id: string; label: string; change?: { from: number; insert: string } }

/** Find the smallest editable block containing the caret, then give it a stable authored id. */
export function blockLinkEdit(source: string, cursor: number): BlockLinkEdit | null {
  const tree = parse(source, { positions: true })
  const offset = byteToUtf16(source)
  const selected: { node: Block | null; inheritedId?: string } = { node: null }
  const visit = (nodes: readonly Node[], inheritedId?: string): void => {
    for (const node of nodes) {
      if (!node.pos) continue
      const start = offset(node.pos.startOffset), end = offset(node.pos.endOffset)
      if (cursor < start || cursor > end) continue
      const currentId = node.attrs?.id ?? inheritedId
      if (NODE_TYPES.block.includes(node.type) && !['list', 'block_quote', 'frontmatter', 'comment', 'include', 'link_reference_definition', 'abbreviation_def', 'snippet_definition', 'citation_definition'].includes(node.type)) { selected.node = node as Block; selected.inheritedId = currentId }
      if ('children' in node && Array.isArray(node.children)) visit(node.children, currentId)
    }
  }
  visit(tree.children)
  const chosen = selected.node
  if (!chosen?.pos) return null
  const start = offset(chosen.pos.startOffset)
  const lineStart = source.lastIndexOf('\n', start - 1) + 1
  const content = source.slice(start, offset(chosen.pos.endOffset)).replace(/^(?:\{[^\n]*\}\n)+/, '').split('\n', 1)[0]
  const label = content.replace(/^[=#>*+\-\d.)\s]+/, '').trim().slice(0, 60) || 'Block'
  if (selected.inheritedId) return { id: selected.inheritedId, label }
  const base = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'block'
  const used = new Set([...blocksFromDocument(tree, source).map((block) => block.id), ...headingsFromDocument(tree).map((heading) => heading.id)])
  let id = base, next = 2
  while (used.has(id)) id = `${base}-${next++}`
  const prefix = source.slice(lineStart, start)
  const list = /(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX>\-?]\][ \t]+)?$/.exec(prefix)
  const continuation = list ? prefix.slice(0, -list[0].length) + ' '.repeat(list[0].length) : prefix
  return { id, label, change: { from: start, insert: `{#${id}}\n${continuation}` } }
}

export function blockLink(path: string, target: BlockLinkEdit): string {
  const label = target.label.replace(/[\\[\]]/g, '\\$&')
  const destination = path.split('/').map(encodeURIComponent).join('/')
  return `[${label}](/${destination}#${encodeURIComponent(target.id)})`
}
