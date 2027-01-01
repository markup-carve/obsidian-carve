import { EMBED_BODY } from './footnote-hover.js'
import { headingByText, type CarveHeading } from './metadata.js'
import { choosePanel } from './reading-decorate.js'
import { HEADING_ATTRIBUTE, safeDecodeURIComponent } from './render.js'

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

/** The element of an outline entry, or null when the page leaves it out, as in a footnote nothing refers to. */
export function headingElement(root: ParentNode, index: number): HTMLElement | null {
  return Array.from(root.querySelectorAll<HTMLElement>(`:is(h1,h2,h3,h4,h5,h6)[${HEADING_ATTRIBUTE}="${index}"]`)).find((item) => item.closest(EMBED_BODY) === null) ?? null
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

/** Points each `#fragment` link that names a heading by its text at the id of that heading, for a page in which the browser follows the links. */
export function linkHeadingsById(root: ParentNode, known: readonly CarveHeading[] = []): void {
  const idsIn = new Map<Element | null, Set<string>>()
  for (const item of Array.from(root.querySelectorAll('[id]'))) {
    const embed = item.closest(EMBED_BODY)
    idsIn.set(embed, (idsIn.get(embed) ?? new Set<string>()).add(item.id))
  }
  const headingsIn = new Map<Element | null, { all: PageHeading[]; found: Map<string, string | undefined> }>()
  for (const link of Array.from(root.querySelectorAll('a[href^="#"]'))) {
    const embed = link.closest(EMBED_BODY)
    const name = safeDecodeURIComponent((link.getAttribute('href') ?? '').slice(1))
    if (!name || idsIn.get(embed)?.has(name)) continue
    let headings = headingsIn.get(embed)
    if (!headings) {
      const all = pageHeadings(embed ?? root, embed, embed ? [] : known)
      // The first heading of a text wins, as in `headingByText`, which then looks for the other spellings.
      headings = { all, found: new Map(all.map(({ text, id }): [string, string] => [text, id]).reverse()) }
      headingsIn.set(embed, headings)
    }
    if (!headings.found.has(name)) headings.found.set(name, headingByText(headings.all, name)?.id)
    const id = headings.found.get(name)
    if (id) link.setAttribute('href', `#${encodeURIComponent(id)}`)
  }
}

/** Scrolls to `target` after opening the tabs and disclosures that hide it. */
export function scrollToElement(target: Element, options: ScrollIntoViewOptions = { block: 'start' }): void {
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (element.tagName === 'DETAILS') element.setAttribute('open', '')
    if (!element.matches('.tab-panel[hidden], .code-group-panel[hidden]') || !element.parentElement) continue
    const panels = Array.from(element.parentElement.querySelectorAll(':scope > .tab-panel, :scope > .code-group-panel'))
    const input = element.parentElement.querySelectorAll<HTMLInputElement>(':scope > input[type="radio"]')[panels.indexOf(element)]
    if (input) choosePanel(input)
  }
  target.scrollIntoView(options)
}
