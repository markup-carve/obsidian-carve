import { parse } from '@markup-carve/carve'
import { mappedNodes } from './engine.js'
import { frontmatterTagEdits, type SourceEdit } from './properties.js'

/** True when `name` reads back as exactly that one tag. */
export function validTagName(name: string): boolean {
  if (!name || name.startsWith('#')) return false
  const nodes = mappedNodes(`#${name}`, parse(`#${name}`, { positions: true })).filter((node) => node.type === 'tag')
  return nodes.length === 1 && nodes[0].node.name === name && nodes[0].start === 0 && nodes[0].end === name.length + 1
}

/** Renames tag `from` to `to` in the note's text and in its `tags` frontmatter, as one list of disjoint edits. */
export function renameTagEdits(source: string, from: string, to: string): SourceEdit[] {
  const edits: SourceEdit[] = []
  if (source.includes(`#${from}`)) {
    for (const node of mappedNodes(source)) {
      // The source must spell the tag as written, so an escaped or rewritten form is left alone.
      if (node.type === 'tag' && node.node.name === from && source.slice(node.start, node.end) === `#${from}`) edits.push({ from: node.start, to: node.end, insert: `#${to}` })
    }
  }
  return [...frontmatterTagEdits(source, from, to), ...edits].sort((a, b) => a.from - b.from)
}
