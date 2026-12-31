import { fragmentTarget } from './page-headings.js'

/** The slide a `#fragment` link leads to: one the note, or the embed that wrote the link, holds. */
export function linkedSlide(slides: HTMLElement, link: Element): HTMLElement | null {
  return fragmentTarget(slides, link)?.closest<HTMLElement>('.slides > section') ?? null
}

/**
 * Splits a rendered note into reveal.js slides, as reveal-carve cuts a deck:
 * a thematic break ends a slide and is dropped, and a level-one heading starts
 * one. The engine wraps each heading's part in `<section id>`; those wrappers
 * are opened, their id moving to the heading, so breaks and headings inside
 * them count. Breaks and headings nested in lists, quotes or divs stay put.
 * Tag names, not `instanceof`, so a popout window works.
 */
export function splitSlides(article: HTMLElement): HTMLElement[] {
  const doc = article.ownerDocument
  const slides: HTMLElement[] = []
  const detached = doc.adoptNode(createFragment())
  let current = doc.adoptNode(detached.createEl('section'))
  const close = (): void => {
    if (Array.from(current.childNodes).some((node) => node.nodeType === 1 || node.textContent?.trim())) slides.push(current)
    current = doc.adoptNode(detached.createEl('section'))
  }
  const visit = (nodes: Node[]): void => {
    for (const node of nodes) {
      const element = node.nodeType === 1 ? node as Element : null
      if (element?.tagName === 'SECTION' && !element.hasAttribute('role')) {
        const heading = element.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')
        if (heading && element.id && !heading.id) heading.id = element.id
        visit(Array.from(element.childNodes))
        continue
      }
      if (element?.tagName === 'HR') { close(); continue }
      if (element?.tagName === 'H1') close()
      current.appendChild(node)
    }
  }
  visit(Array.from(article.childNodes))
  close()
  // reveal reads every nested section as a vertical slide; footnotes and embedded notes are not.
  for (const slide of slides) for (const inner of Array.from(slide.querySelectorAll('section'))) {
    const div = doc.adoptNode(detached.createDiv())
    for (const attribute of Array.from(inner.attributes)) div.setAttribute(attribute.name, attribute.value)
    div.replaceChildren(...Array.from(inner.childNodes))
    inner.replaceWith(div)
  }
  return slides
}
