import { parseWithDiagnostics, render } from '@markup-carve/carve'
import { headingIdFromSource } from './metadata.js'
import { RENDER_OPTIONS, WIKI_EXTENSIONS, previewExtensions, rewriteLegacyForRendering, safeDecodeURIComponent } from './render.js'
import type { ExtensionSettings } from './standard-extensions.js'

const EMBED_ID = 'embed.crv'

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
export function renderCarveSection(source: string, fragment: string, settings?: ExtensionSettings): string | null {
  const id = headingIdFromSource(source, fragment)
  if (id === null) return null
  const text = rewriteLegacyForRendering(source)
  const bundle = settings === undefined ? undefined : previewExtensions(settings)
  const extensions = bundle?.extensions ?? WIKI_EXTENSIONS
  const { tree, diagnostics } = parseWithDiagnostics(`{{ ${EMBED_ID}#${id} }}`, { positions: true, extensions, includes: () => ({ text, id: EMBED_ID }) })
  // An id the directive cannot spell stays a literal paragraph, not an include.
  if (tree.children[0]?.type !== 'include' || diagnostics.some((entry) => entry.code.startsWith('include-'))) return null
  return render(tree, bundle ? { rawHtml: false, extensions, renderers: bundle.renderers } : RENDER_OPTIONS)
}
