import { parse, render, type Block, type DocumentNode, type Node } from '@markup-carve/carve'
import { headingIdIn, selectableHeadings } from './metadata.js'
import { RENDER_OPTIONS, WIKI_EXTENSIONS, previewExtensions, rewriteLegacyForRendering, safeDecodeURIComponent } from './render.js'
import type { RenderSettings } from './standard-extensions.js'

const EMBED_ID = 'embed.crv'
type Extensions = NonNullable<Parameters<typeof parse>[1]>['extensions']

/** The `#fragment` of a rendered embed link, decoded; empty when it names the whole note. */
export function embedFragment(href: string | null): string {
  const at = href?.indexOf('#') ?? -1
  return href && at >= 0 ? safeDecodeURIComponent(href.slice(at + 1)) : ''
}

/**
 * The index parses with the wiki extension only, so an extension or a legacy
 * link in a heading can give it other text and another generated id there. A
 * fragment names a heading as the index has it, and the heading on the same
 * line supplies the id; one the index does not know is looked up as rendered.
 */
function sectionId(source: string, text: string, fragment: string, extensions: Extensions): string | null {
  const rendered = parse(text, { positions: true, extensions })
  const headings = selectableHeadings(rendered)
  // The index reads the source as written, then the rewritten text spells a legacy link as it renders;
  // the rewrite keeps every line where it was.
  for (const spelling of text === source ? [source] : [source, text]) {
    const indexed = parse(spelling, { positions: true, extensions: WIKI_EXTENSIONS })
    const id = headingIdIn(indexed, fragment)
    const line = selectableHeadings(indexed).find((heading) => heading.id === id)?.line
    const found = headings.find((heading) => heading.line === line)?.id
    if (found !== undefined) return found
  }
  return headingIdIn(rendered, fragment)
}

type Place = { list: readonly Node[]; at: number }

const DEFINITIONS = ['footnote', 'link_reference_definition', 'abbreviation_def', 'snippet_definition', 'citation_definition']
const NOT_SELECTABLE = [...DEFINITIONS, 'comment', 'frontmatter', 'include']
const CONTAINERS = ['admonition', 'block_quote', 'directive', 'div', 'figure_group', 'section']

/** The block lists below a node that an include looks into (C2-N-029). */
function innerLists(node: Node): (readonly Node[])[] {
  if (node.type === 'list') return node.children.map((item) => item.children)
  if (node.type === 'definition_list') return node.children.flatMap((child) => child.type === 'definition_description' ? [child.children] : [])
  return CONTAINERS.includes(node.type) && 'children' in node ? [node.children as readonly Node[]] : []
}

function findBlock(list: readonly Node[], test: (node: Node) => boolean): Place | null {
  for (const [at, node] of list.entries()) {
    if (test(node)) return { list, at }
    for (const inner of innerLists(node)) {
      const found = findBlock(inner, test)
      if (found) return found
    }
  }
  return null
}

/** A heading with the blocks up to the next one of its level or higher, or else the block with that authored id (C2-N-028). */
function selectBlocks(blocks: readonly Node[], id: string): readonly Node[] | null {
  const place = findBlock(blocks, (node) => node.type === 'heading' && (node.attrs?.id ?? node.generatedId) === id)
  if (place === null) {
    const block = findBlock(blocks, (node) => !NOT_SELECTABLE.includes(node.type) && node.attrs?.id === id)
    return block && block.list.slice(block.at, block.at + 1)
  }
  const { list, at } = place
  const level = (node: Node | undefined): number => node?.type === 'heading' ? node.level : Infinity
  const length = list.slice(at + 1).findIndex((node) => level(node) <= level(list[at]))
  return length < 0 ? list.slice(at) : list.slice(at, at + 1 + length)
}

/**
 * One section of a note, by the rule of `{{ note#id }}` (C2-N-027), so an embed
 * and an include pick the same blocks. The include itself cannot name an id with
 * letters outside ASCII, so the whole note is included and its blocks are picked
 * here. Null when no heading or block has the id: a missing embed.
 */
export function renderCarveSection(source: string, fragment: string, settings?: RenderSettings): string | null {
  const text = rewriteLegacyForRendering(source)
  const bundle = settings === undefined ? undefined : previewExtensions(settings)
  const extensions = bundle?.extensions ?? WIKI_EXTENSIONS
  // Ids come from the same text and extensions the selection parses with.
  const id = sectionId(source, text, fragment, extensions)
  if (id === null) return null
  // Only the outer directive reads the note; an include inside the section stays as a plain embed shows it.
  const tree = parse(`{{ ${EMBED_ID} }}`, { positions: true, extensions, includes: (request) => request.from === undefined ? { text, id: EMBED_ID } : { error: 'not-found' } })
  const include = tree.children[0]
  if (include?.type !== 'include' || !include.children) return null
  const selected = selectBlocks(include.children, id)
  if (selected === null) return null
  const definitions = include.children.filter((node) => DEFINITIONS.includes(node.type) && !selected.includes(node))
  const section: DocumentNode = { ...tree, children: [{ ...include, children: [...selected, ...definitions] as Block[] }] }
  return render(section, bundle ? { rawHtml: false, extensions, renderers: bundle.renderers } : RENDER_OPTIONS)
}
