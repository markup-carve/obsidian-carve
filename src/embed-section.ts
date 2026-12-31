import { parse, parseWithDiagnostics, render } from '@markup-carve/carve'
import { headingByText, headingIdFromSource, headingsFromDocument, selectableHeadings } from './metadata.js'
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
 * One section of a note, selected by the include rule (C2-N-027): the engine
 * expands `{{ note#id }}` against the note's text, so an embed and an include
 * pick the same blocks. An Obsidian fragment naming the heading text is mapped
 * to that heading's id first. Null when no heading or block has the id, which
 * the caller shows as a missing embed.
 */
/**
 * The index parses with the wiki extension only, so an extension in a heading
 * can give it other text and another generated id there. Such a fragment finds
 * its heading in that parse, and the heading on the same line supplies the id.
 */
function indexedHeadingId(source: string, text: string, fragment: string, extensions: Extensions): string | null {
  // The index reads the source as written, then the rewritten text spells a legacy link as it renders;
  // the rewrite keeps every line where it was.
  for (const spelling of text === source ? [source] : [source, text]) {
    const indexed = headingsFromDocument(parse(spelling, { positions: true, extensions: WIKI_EXTENSIONS }))
    const match = indexed.find((heading) => heading.id === fragment) ?? headingByText(indexed, fragment)
    if (match) return selectableHeadings(parse(text, { positions: true, extensions })).find((heading) => heading.line === match.line)?.id ?? null
  }
  return null
}

export function renderCarveSection(source: string, fragment: string, settings?: RenderSettings): string | null {
  const text = rewriteLegacyForRendering(source)
  const bundle = settings === undefined ? undefined : previewExtensions(settings)
  const extensions = bundle?.extensions ?? WIKI_EXTENSIONS
  // Ids come from the same text and extensions the selection parses with.
  const id = headingIdFromSource(text, fragment, extensions) ?? indexedHeadingId(source, text, fragment, extensions)
  if (id === null) return null
  // Only the outer directive reads the note; an include inside the section stays as a plain embed shows it.
  const { tree, diagnostics } = parseWithDiagnostics(`{{ ${EMBED_ID}#${id} }}`, { positions: true, extensions, includes: (request) => request.from === undefined ? { text, id: EMBED_ID } : { error: 'not-found' } })
  // An id the directive cannot spell stays a literal paragraph, not an include.
  if (tree.children[0]?.type !== 'include' || diagnostics.some((entry) => entry.path === '/children/0')) return null
  return render(tree, bundle ? { rawHtml: false, extensions, renderers: bundle.renderers } : RENDER_OPTIONS)
}
