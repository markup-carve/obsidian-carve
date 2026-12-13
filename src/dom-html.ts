export type HtmlSanitizer = (html: string) => DocumentFragment

export function isDomInstance<T extends Node>(value: unknown, type: { new(): T }): value is T {
  if (typeof value !== 'object' || value === null || !('nodeType' in value) || !('instanceOf' in value) || typeof value.instanceOf !== 'function') return false
  // Obsidian 1.15 needs instanceOf for popout windows; newer typings deprecate it.
  return (value as { instanceOf: (constructor: { new(): T }) => boolean }).instanceOf(type)
}

export function renderedFragment(html: string, sanitize: HtmlSanitizer): DocumentFragment {
  const fragment = sanitize(html)
  for (const link of Array.from(fragment.querySelectorAll('a[href]'))) {
    if (!/^(?:https?:|mailto:)/i.test(link.getAttribute('href')?.trim() ?? '')) {
      link.removeAttribute('target')
      link.removeAttribute('rel')
    }
  }
  markRichClasses(fragment)
  return fragment
}

export function markRichClasses(root: ParentNode): void {
  for (const figure of Array.from(root.querySelectorAll('figure'))) figure.classList.toggle('carve-quote-figure', !!figure.querySelector(':scope > blockquote'))
  for (const item of Array.from(root.querySelectorAll('li'))) {
    const box = item.querySelector<HTMLInputElement>(':scope > input[type="checkbox"]:first-child')
    item.classList.toggle('carve-task-item', !!box)
    if (box && item.parentElement?.tagName === 'OL') item.style.removeProperty('list-style-type')
    item.classList.toggle('carve-task-done', !!box?.checked || item.getAttribute('data-task-state') === '-')
  }
}

export function parseTrustedHtml(html: string, doc: Document): DocumentFragment {
  // Obsidian's sanitizer removes opaque islands, editable state, and Mermaid foreignObject labels.
  const parsed = new doc.defaultView!.DOMParser().parseFromString(html, 'text/html')
  for (const element of Array.from(parsed.body.querySelectorAll('*'))) {
    if (['SCRIPT', 'IFRAME', 'OBJECT', 'EMBED'].includes(element.tagName.toUpperCase())) {
      element.remove()
      continue
    }
    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name) || (['href', 'src', 'xlink:href'].includes(attribute.name.toLowerCase()) && /^javascript:/i.test(attribute.value.trim()))) element.removeAttribute(attribute.name)
    }
  }
  const fragment = createFragment()
  for (const node of Array.from(parsed.body.childNodes)) fragment.append(doc.importNode(node, true))
  markRichClasses(fragment)
  return fragment
}
