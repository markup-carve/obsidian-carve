import { ItemView, TFile, debounce, type ViewStateResult } from 'obsidian'
import Reveal from 'reveal.js'
import revealCss from 'reveal.js/reveal.css'
import { splitSlides } from './slides'

export const CARVE_PRESENT_VIEW_TYPE = 'carve-present'

/**
 * A Carve note as reveal.js slides. The note renders as in Reading view, so
 * includes, embeds, math and diagrams look the same; reveal.js only lays the
 * slides out and moves between them. Only reveal.js's core stylesheet is
 * loaded: its themes inline their fonts (500 KB each), so styles.css themes
 * the deck with Obsidian's own variables instead.
 */
export class CarvePresentView extends ItemView {
  private deck: InstanceType<typeof Reveal> | null = null
  private sheet: { doc: Document; sheet: CSSStyleSheet } | null = null
  private noteTitle = 'Slides'
  private source: { path: string; fill: (root: HTMLElement, saved: boolean) => Promise<HTMLElement> } | null = null

  getViewType(): string { return CARVE_PRESENT_VIEW_TYPE }
  getDisplayText(): string { return `Present: ${this.noteTitle}` }
  getIcon(): string { return 'presentation' }
  getState(): Record<string, unknown> { return { title: this.noteTitle } }
  // The header reads the title from the view state, which arrives before the slides do.
  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const title = (state as { title?: unknown } | null)?.title
    if (typeof title === 'string' && title) this.noteTitle = title
    await super.setState(state, result)
    // Undocumented: the tab and the view header read the title before the state arrived.
    ;(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.()
    ;(this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText())
  }
  // A restored workspace brings the tab back without its slides.
  async onOpen(): Promise<void> { if (!this.deck) this.contentEl.setText('Run Carve: Present as slides from a note to show it here.') }

  /**
   * `fill` renders the note into the element it is given, which is in the DOM
   * so diagrams can measure, and returns the article it rendered. The article
   * becomes reveal's `.slides` element, so the link handlers on it keep working.
   * The slides render again when the note at `path` is saved; `saved` then asks for the file as saved.
   */
  async show(path: string, fill: (root: HTMLElement, saved: boolean) => Promise<HTMLElement>): Promise<number> {
    this.source = { path, fill }
    return this.render(true)
  }

  /** A save renders the new deck hidden beside the old one and swaps them, so the slide stays and nothing flashes. */
  private async render(first: boolean): Promise<number> {
    const source = this.source
    if (!source) return 0
    const run = ++this.generation
    if (first) { this.destroyDeck(); this.contentEl.empty() }
    this.ensureStyle()
    this.contentEl.addClass('carve-present')
    const reveal = this.contentEl.createDiv({ cls: ['reveal', 'carve-document', 'markdown-rendered', 'carve-present-pending'] })
    const abandon = (deck?: InstanceType<typeof Reveal>): number => {
      try { deck?.destroy() } catch (error) { console.error('Carve: present', error) }
      reveal.remove()
      return 0
    }
    const slides = await source.fill(reveal, !first)
    // Closed, or shown again, while the note rendered.
    if (run !== this.generation) return abandon()
    slides.addClass('slides')
    const sections = splitSlides(slides)
    slides.replaceChildren(...sections)
    if (!sections.length) { slides.createEl('section').createEl('p', { text: 'This note has no content to present.' }) }
    const deck: InstanceType<typeof Reveal> = new Reveal(reveal, { dependencies: [], plugins: [], keyboard: { 70: () => this.toggleFullscreen() }, embedded: true, hash: false, history: false, controls: true, progress: true, slideNumber: 'c/t', keyboardCondition: (): boolean => this.deck === deck && this.app.workspace.getActiveViewOfType(CarvePresentView) === this, width: 1280, height: 720, margin: 0.06, scrollActivationWidth: 0 })
    await deck.initialize()
    if (run !== this.generation) return abandon(deck)
    // reveal resolves `#id` against the main window's document, which a popout does not share.
    slides.addEventListener('click', (event) => {
      const link = (event.target as Element | null)?.closest?.('a[href^="#"]')
      const id = link ? decodeURIComponent(link.getAttribute('href')!.slice(1)) : ''
      const target = id ? Array.from(slides.querySelectorAll<HTMLElement>('[id]')).find((element) => element.id === id) : undefined
      const slide = target?.closest<HTMLElement>('.slides > section')
      if (!slide) return
      event.preventDefault()
      event.stopPropagation()
      const { h, v } = deck.getIndices(slide)
      deck.slide(h, v)
    }, true)
    const at = this.deck?.getIndices()
    const focused = first || (this.app.workspace.getActiveViewOfType(CarvePresentView) === this && this.contentEl.contains(this.contentEl.doc.activeElement))
    this.destroyDeck()
    for (const previous of Array.from(this.contentEl.children)) if (previous !== reveal) previous.remove()
    reveal.removeClass('carve-present-pending')
    this.deck = deck
    deck.layout()
    if (at) deck.slide(Math.min(at.h, deck.getHorizontalSlides().length - 1), at.v)
    reveal.tabIndex = 0
    // A save while editing in another pane must not pull the focus over.
    if (focused) reveal.focus()
    this.listenForKeys()
    return sections.length
  }

  // reveal.js measures on the main window's resize only; a leaf resize or a move to a popout lands here.
  onResize(): void { this.deck?.layout() }

  onload(): void {
    // The tab can move to a popout window, which needs the stylesheet and its own key listener.
    this.registerEvent(this.app.workspace.on('layout-change', () => { if (!this.deck) return; this.ensureStyle(); this.listenForKeys() }))
    const refresh = debounce(() => { void this.render(false) }, 300, true)
    // Entering full screen in a popout resizes no main window, so reveal does not measure on its own.
    this.registerDomEvent(this.contentEl, 'fullscreenchange', () => this.deck?.layout())
    this.registerEvent(this.app.vault.on('modify', (file) => { if (file.path === this.source?.path) refresh() }))
    this.registerEvent(this.app.vault.on('rename', (file, old) => {
      if (old !== this.source?.path || !(file instanceof TFile)) return
      this.source.path = file.path
      this.noteTitle = file.basename
      ;(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.()
      ;(this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText())
    }))
  }

  private readonly keyDocuments = new WeakSet<Document>()
  private generation = 0

  /** reveal.js listens for keys on the main window's document only; a popout forwards its own. */
  private listenForKeys(): void {
    const doc = this.containerEl.doc
    if (doc === window.document || this.keyDocuments.has(doc)) return
    this.keyDocuments.add(doc)
    this.registerDomEvent(doc, 'keydown', (event) => {
      const deck = this.deck
      if (!deck || this.containerEl.doc !== doc || this.app.workspace.getActiveViewOfType(CarvePresentView) !== this) return
      // As reveal's own handler: no modifier shortcuts, and keys typed into a control stay there.
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest?.('input, textarea, select, button, [contenteditable]:not([contenteditable="false"])')) return
      const actions: Record<string, () => void> = { ArrowRight: () => deck.next(), ArrowDown: () => deck.next(), PageDown: () => deck.next(), ' ': () => deck.next(), ArrowLeft: () => deck.prev(), ArrowUp: () => deck.prev(), PageUp: () => deck.prev(), Home: () => deck.slide(0), End: () => deck.slide(deck.getTotalSlides() - 1), Escape: () => deck.toggleOverview(), f: () => this.toggleFullscreen(), F: () => this.toggleFullscreen() }
      const run = actions[event.key]
      if (!run) return
      event.preventDefault()
      run()
    })
  }

  /** The view's own element goes full screen, not the deck, which a save replaces. */
  private toggleFullscreen(): void {
    const doc = this.containerEl.doc
    if (doc.fullscreenElement) void doc.exitFullscreen()
    else void this.contentEl.requestFullscreen()
  }

  /** An adopted sheet, not a style element: it leaves with the view, also from a popout window. */
  private ensureStyle(): void {
    const doc = this.containerEl.doc
    if (this.sheet?.doc === doc) return
    this.removeStyle()
    const sheet = new (doc.defaultView ?? window).CSSStyleSheet()
    sheet.replaceSync(revealCss)
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    this.sheet = { doc, sheet }
  }

  private removeStyle(): void {
    if (!this.sheet) return
    const { doc, sheet } = this.sheet
    doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((entry) => entry !== sheet)
    this.sheet = null
  }

  private destroyDeck(): void {
    try { this.deck?.destroy() } catch (error) { console.error('Carve: present', error) }
    this.deck = null
  }

  async onClose(): Promise<void> {
    this.generation++
    this.source = null
    this.destroyDeck()
    this.removeStyle()
  }
}
