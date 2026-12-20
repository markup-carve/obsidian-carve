import { parse } from '@markup-carve/carve'
import { mappedNodes } from './engine.js'
import { frontmatterTagEdits, propertyValues, renamedTag, type SourceEdit } from './properties.js'
import { extractMetadata } from './metadata.js'
import { wikilinkMatches } from './render.js'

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
    // In a legacy `[[Note #old|label]]` the `#old` is the link's fragment, not a tag; only its label can hold tags.
    const destinations = wikilinkMatches(source).filter((match) => match.legacy).map((match) => ({ from: match.start, to: match.alias ? match.end - 2 - match.alias.length : match.end }))
    for (const node of mappedNodes(source)) {
      // The source must spell the tag as written, so an escaped or rewritten form is left alone.
      if (node.type !== 'tag' || node.node.name !== from || source.slice(node.start, node.end) !== `#${from}`) continue
      if (!destinations.some((range) => range.from <= node.start && node.start < range.to)) edits.push({ from: node.start, to: node.end, insert: `#${to}` })
    }
  }
  return [...frontmatterTagEdits(source, from, to), ...edits].sort((a, b) => a.from - b.from)
}

/** True when the note's frontmatter names the tag but cannot be edited key by key, so a rename would miss it. */
export function frontmatterTagMissed(source: string, from: string): boolean {
  if (!(propertyValues(source) instanceof Error)) return false
  const { properties } = extractMetadata(source)
  return ['tags', 'tag'].some((key) => {
    const value = properties[key]
    const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : []
    return items.some((item) => typeof item === 'string' && renamedTag(item.replace(/^#/, ''), from, from) !== null)
  })
}
