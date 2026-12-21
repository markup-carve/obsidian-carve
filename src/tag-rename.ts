import { parse } from '@markup-carve/carve'
import { mappedNodes } from './engine.js'
import { frontmatterTagEdits, renamedTag, type SourceEdit } from './properties.js'
import { tagsAndProperties } from './metadata.js'
import { WIKI_EXTENSIONS, insideRanges, legacyWikiDestinations, wikilinkMatches } from './render.js'
import { applyLinkEdits } from './rename-links.js'

/** How often each list entry under tag `name` (itself or a child) occurs, `#` prefix ignored. */
function twins(value: unknown, name: string): Map<string, number> {
  const seen = new Map<string, number>()
  if (Array.isArray(value)) for (const item of value) if (typeof item === 'string') { const key = item.replace(/^#/, ''); if (key === name || key.startsWith(`${name}/`)) seen.set(key, (seen.get(key) ?? 0) + 1) }
  return seen
}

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
    // A heading's text is its generated id, which links, references and includes in any note may name, so it keeps its tags.
    for (const heading of nodes) if (heading.type === 'heading') destinations.push({ from: heading.start, to: heading.end })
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
  // A list the merge could not rewrite (a comment, a YAML tag) can hold the renamed tag twice.
  const grown = ['tags', 'tag'].filter((key) => [...twins(after.properties[key], to).values()].some((count) => count > 1))
  if (grown.length && text !== source) {
    const before = tagsAndProperties(source, parse(source, { positions: true, extensions: WIKI_EXTENSIONS })).properties
    if (grown.some((key) => { const was = twins(before[key], to); return [...twins(after.properties[key], to)].some(([name, count]) => count > (was.get(name) ?? 1)) })) return true
  }
  return ['tags', 'tag'].some((key) => {
    const value = after.properties[key]
    // A list element is one tag; only a plain string is split, as the picker reads them.
    const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : []
    return items.some((item) => typeof item === 'string' && renamedTag(item.replace(/^#/, ''), from, from) !== null)
  })
}
