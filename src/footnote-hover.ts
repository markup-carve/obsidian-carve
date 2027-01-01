import { safeDecodeURIComponent } from './render.js'

/**
 * The body of a footnote, for a hover popover over its reference.
 *
 * The renderer links a reference (`role="doc-noteref"`) to its `<li id>` in
 * the endnotes section; the copy drops the back-reference arrow. An embedded
 * note numbers its own footnotes, so the lookup stays inside the embed the
 * reference sits in, or outside every embed.
 */
export const EMBED_BODY = '.carve-embed-body'

/** `copied` gets each embedded note and its copy. */
export function footnoteBody(root: ParentNode, reference: Element, copied?: (embed: Element, copy: Element) => void): DocumentFragment | null {
  const href = reference.getAttribute('href') ?? ''
  if (!href.startsWith('#') || href.length < 2) return null
  const id = safeDecodeURIComponent(href.slice(1))
  const embed = reference.closest(EMBED_BODY)
  const scope = embed ?? root
  const note = Array.from(scope.querySelectorAll('section[role="doc-endnotes"] li[id]')).find((item) => item.id === id && item.closest(EMBED_BODY) === embed)
  if (!note) return null
  const body = note.ownerDocument.adoptNode(createFragment())
  for (const child of Array.from(note.childNodes)) body.append(child.cloneNode(true))
  const copies = body.querySelectorAll('.carve-embedded-note')
  Array.from(note.querySelectorAll('.carve-embedded-note')).forEach((embed, at) => copied?.(embed, copies[at]))
  for (const backlink of Array.from(body.querySelectorAll('a[role="doc-backlink"]'))) backlink.remove()
  // A clone has no listeners: the caller adds copy buttons again, and a task box here would toggle nothing.
  for (const button of Array.from(body.querySelectorAll('.copy-code-button'))) button.remove()
  for (const box of Array.from(body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))) box.disabled = true
  return body
}
