import { parse } from '@markup-carve/carve'
import { mappedNodes } from './engine.js'
import { frontmatterTagEdits, renamedTag, type SourceEdit } from './properties.js'
import { tagsAndProperties } from './metadata.js'
import { WIKI_EXTENSIONS, insideRanges, legacyWikiDestinations, wikilinkMatches } from './render.js'
import { applyLinkEdits } from './rename-links.js'

const headingKey = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()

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
    const destinations = legacyWikiDestinations(wikilinkMatches(source))
    const nodes = mappedNodes(source)
    // A reference link whose label is its key (`[see #old][]`) would lose its definition if the label changed.
    for (const link of nodes) if (link.type === 'link' && link.node.refForm !== 'full' && typeof link.node.key === 'string' && link.node.key.includes(`#${from}`)) destinations.push({ from: link.start, to: link.end })
    // A heading that a reference link names by its text (`[Jump][Hello #old]`) keeps its text, or the link would dangle.
    const keys = new Set(nodes.filter((link) => link.type === 'link' && typeof link.node.key === 'string' && link.node.key.includes(`#${from}`)).map((link) => headingKey(String(link.node.key))))
    if (keys.size) for (const heading of nodes) if (heading.type === 'heading' && keys.has(headingKey(source.slice(heading.start, heading.end).replace(/^[ \t]*=+/, '')))) destinations.push({ from: heading.start, to: heading.end })
    const skipped = insideRanges(destinations)
    for (const node of nodes) {
      // The source must spell the tag as written, so an escaped or rewritten form is left alone.
      if (node.type !== 'tag' || node.node.name !== from || source.slice(node.start, node.end) !== `#${from}`) continue
      if (!skipped(node.start)) edits.push({ from: node.start, to: node.end, insert: `#${to}` })
    }
  }
  return [...frontmatterTagEdits(source, from, to), ...edits].sort((a, b) => a.from - b.from)
}

/** True when the note still has the tag after the rename: a reference link label, or frontmatter the splice editor leaves alone. */
export function tagRenameMissed(source: string, from: string, to: string): boolean {
  // A TOML escape can spell the tag without its plain text.
  if (!source.includes(from) && !source.includes('\\')) return false
  const text = applyLinkEdits(source, renameTagEdits(source, from, to))
  const after = tagsAndProperties(text, parse(text, { positions: true, extensions: WIKI_EXTENSIONS }))
  if (after.tags.includes(from)) return true
  return ['tags', 'tag'].some((key) => {
    const value = after.properties[key]
    // A list element is one tag; only a plain string is split, as the picker reads them.
    const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : []
    return items.some((item) => typeof item === 'string' && renamedTag(item.replace(/^#/, ''), from, from) !== null)
  })
}
