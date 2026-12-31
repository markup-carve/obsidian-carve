import { EMBED_BODY } from './footnote-hover.js'
import { headingByText, type CarveHeading } from './metadata.js'
import { safeDecodeURIComponent } from './render.js'

export interface PageHeading { item: HTMLElement; id: string; text: string; oldText?: string }

/** The headings a rendered note wrote itself, or those of one embed in it; a note embedded there keeps its own. `known` adds the old spellings, which the page does not show. */
export function pageHeadings(root: ParentNode, embed: Element | null = null, known: readonly CarveHeading[] = []): PageHeading[] {
  const oldTexts = new Map(known.map((heading) => [heading.id, heading.oldText]))
  return Array.from(root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')).filter((item) => item.closest(EMBED_BODY) === embed).map((item) => {
    // A heading that opens a section leaves its id to the section.
    const section = item.parentElement?.matches('section[id]') && item === item.parentElement.firstElementChild ? item.parentElement.id : ''
    const number = item.querySelector(':scope > .section-number')?.textContent ?? ''
    const id = item.id || section
    return { item, id, oldText: oldTexts.get(id), text: (item.textContent ?? '').slice(number.length).trim() }
  })
}

/** The element of an outline entry. Footnotes render last, so ids pair the two lists; position is for a heading whose id the render changed. */
export function headingElement(root: ParentNode, headings: readonly CarveHeading[], index: number): HTMLElement | null {
  const own = pageHeadings(root), id = headings[index]?.id
  const nth = headings.slice(0, index).filter((item) => item.id === id).length
  return (own.filter((item) => item.id === id)[nth] ?? own[index])?.item ?? null
}

/** The element with `id` that the note itself wrote, or the embed did. */
export function pageElement(root: ParentNode, id: string, embed: Element | null = null): HTMLElement | null {
  return Array.from(root.querySelectorAll<HTMLElement>('[id]')).find((item) => item.id === id && item.closest(EMBED_BODY) === embed) ?? null
}

/** Where a `#fragment` link leads: an id or a heading text in the note, or the embed, that wrote the link. */
export function fragmentTarget(root: ParentNode, link: Element, embed = link.closest(EMBED_BODY), known: readonly CarveHeading[] = []): HTMLElement | null {
  const name = safeDecodeURIComponent((link.getAttribute('href') ?? '').slice(1))
  return name ? pageElement(root, name, embed) ?? headingByText(pageHeadings(root, embed, embed ? [] : known), name)?.item ?? null : null
}
