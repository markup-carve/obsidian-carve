import { basicSetup } from 'codemirror'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { forEachDiagnostic, linter, openLintPanel } from '@codemirror/lint'
import { parseWithDiagnostics, type Diagnostic } from '@markup-carve/carve'
import { FuzzySuggestModal, HoverPopover, Modal, Notice, Platform, Plugin, PluginSettingTab, Setting, TAbstractFile, TFile, TFolder, TextFileView, ItemView, WorkspaceLeaf, setIcon, sanitizeHTMLToDom, finishRenderMath, loadMathJax, loadMermaid, loadPrism, normalizePath, prepareFuzzySearch, renderMath, type App, type FuzzyMatch, type HoverParent, type SettingDefinitionItem } from 'obsidian'
import { CarveIndex } from './indexer'
import { extractMetadata, headingsFromDocument, withCrvExtension, type CarveMetadata } from './metadata'
import { ORIGIN_ATTRIBUTE, claimRenderedOrigins, originAt, renderCarve, safeDecodeURIComponent } from './render'
import { directiveSiteAt, includeNavigation } from './include-navigation'
import { IncludeCache, renderCarveWithIncludes, resolveVaultPath, type IncludeDiagnostic, type VaultGateway } from './includes'
import { carveClipboardPaste, carveClipboardPayload, writeCarveClipboard } from './clipboard'
import { flattenDocument, flattenSummary, flattenedPath, type FlattenResult } from './flatten'
import { bundleEntryPath, bundleManifest, bundlePath, bundleSummary, foldersFor, planBundle } from './bundle'
import { carveHighlighting, type TokenizingPrism } from './syntax'
import { createCarveLivePreview, refreshWikiLinks } from './live-preview'
import { highlightCodeBlocks, withCarveGrammar, type Prism } from './highlight'
import { carveEditorCommands, createLink, editTable, insertHorizontalRule, insertSimpleTable, setHeading, setLinePrefix, toggleCode, toggleEmphasis, toggleHighlight, toggleStrike, toggleStrong, wrapCallout, wrapCodeBlock } from './editor-commands'
import { appendOpaqueConstruct, editOpaqueWithPrompts, opaqueBlock, renderOpaqueConstruct, sourceToVisualDocument, updateOpaqueConstruct, visualHtmlToSource, type OpaqueConstruct } from './wysiwyg'
import { addTableColumn, addTableRow, alignTableColumn, createTable, deleteTableColumn, deleteTableRow, ensureCellPlaceholder, ensureTablePlaceholders, focusCell, isSimpleTable, moveTableColumn, moveTableRow, parseTableSize, selectionCell, setTableCaption, sortTableColumn, tableCellRectangle, tableCellsToTsv, toggleTableHeader, toggleTableHeaderAxis } from './visual-table'
import { applyVisualInputRule, backspaceVisualListItem, normalizeVisualTaskCaret, visualTaskCaretKey, clearVisualFormatting, continueVisualList, formatVisualBlock, indentVisualListItem, insertFormattedText, insertPlainText, insertSanitizedHtml, insertVisualLink, insertVisualRule, toggleVisualList, toggleVisualTask, toggleVisualTaskAtSelection, unlinkVisualSelection, wrapVisualSelection } from './visual-editing'
import { captureVisualSnapshot, restoreVisualSnapshot, type VisualSnapshot } from './visual-history'
import { previewHoldUpdate } from './preview-hold'
import { addCopyButtons, decorateRich, decorateCallouts, renderPropertyValue } from './reading-decorate'
import { wikilinkMatches } from './render'
import { applyLinkEdits, renamedLinkEdits, type LinkEdit } from './rename-links'
import { wikiCandidates, wikiContext, wikiInsertion } from './wiki-completion'
import { isDomInstance, markRichClasses, parseTrustedHtml, renderedFragment } from './dom-html'
import { textInputModal } from './text-input-modal'
import { sourceLintDelay, sourceLintDiagnostics } from './source-lint'
import { buildHtmlDocument, encodePathHref, freeHtmlPath, inlineExportImages, relativeHref, stripExportArtifacts } from './export-html'

/**
 * Exported math is MathML: browsers render it natively, while MathJax's CHTML
 * output needs fonts that only load inside Obsidian.
 */
function exportMath(tex: string, display: boolean): HTMLElement {
  const mathJax = (window as unknown as { MathJax?: { tex2mml?: (tex: string, options: { display: boolean }) => string } }).MathJax
  if (!mathJax?.tex2mml) return renderMath(tex, display)
  const parsed = new DOMParser().parseFromString(mathJax.tex2mml(tex, { display }), 'application/xml')
  const math = parsed.documentElement
  if (math.localName !== 'math' || parsed.getElementsByTagName('parsererror').length) return renderMath(tex, display)
  return activeDocument.importNode(math, true)
}
import { changeAt, collectReviewItems, reviewEdit, reviewAllSource, replyEdit, suggest, type ReviewEdit, type ReviewItem } from './review'

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'avif'])

export const CARVE_VIEW_TYPE = 'carve-view'
export const CARVE_REVIEW_TYPE = 'carve-review'
export type CarveViewMode = 'preview' | 'source' | 'split' | 'visual'

export interface CarveSettings {
  /** The mode a Carve note opens in, unless its tab restores another one. */
  defaultMode: CarveViewMode
  updateLinksOnRename: boolean
  reviewAuthorName: string
  includes: {
    /** Expand `{{ path }}` directives in the reading view (PART 9 section 19). */
    enabled: boolean
  }
}

const VIEW_MODE_LABELS: Record<CarveViewMode, string> = { source: 'Source (editing)', preview: 'Reading', split: 'Live split', visual: 'Visual (experimental)' }

function isViewMode(value: unknown): value is CarveViewMode { return value === 'preview' || value === 'source' || value === 'split' || value === 'visual' }

export const DEFAULT_SETTINGS: CarveSettings = { defaultMode: 'source', updateLinksOnRename: true, reviewAuthorName: '', includes: { enabled: true } }

interface CarveSearchEntry { path: string; searchable: string }
class CarveSearchModal extends FuzzySuggestModal<CarveSearchEntry> {
  constructor(private plugin: CarvePlugin) { super(plugin.app); this.setPlaceholder('Search Carve files, headings, and tags…') }
  getItems(): CarveSearchEntry[] { return [...this.plugin.index.all()].map(([path, data]) => ({ path, searchable: `${path} ${data.headings.map((heading) => heading.text).join(' ')} ${data.tags.map((tag) => `#${tag}`).join(' ')}` })) }
  getItemText(item: CarveSearchEntry): string { return item.searchable }
  renderSuggestion(match: FuzzyMatch<CarveSearchEntry>, el: HTMLElement): void { el.createDiv({ text: match.item.path }); el.createDiv({ cls: 'suggestion-note', text: match.item.searchable.slice(match.item.path.length).trim() }) }
  onChooseItem(item: CarveSearchEntry): void { void this.plugin.openCarve(item.path) }
}

class CarveConstructModal extends Modal {
  constructor(app: App, private item: OpaqueConstruct, private save: (source: string) => void) { super(app) }
  onOpen(): void {
    this.titleEl.setText(`Edit ${this.item.kind.replace(/_/g, ' ')}`)
    this.contentEl.addClass('carve-construct-editor')
    const editor = this.contentEl.createEl('textarea', { attr: { 'aria-label': 'Exact Carve source', rows: '10', spellcheck: 'false' } })
    editor.value = this.item.source
    this.contentEl.createDiv({ cls: 'carve-construct-preview-label', text: 'Live preview' })
    const preview = this.contentEl.createDiv({ cls: ['carve-construct-preview', 'markdown-rendered'], attr: { role: 'status', 'aria-live': 'polite', 'aria-label': 'Construct preview' } })
    const update = (): void => { preview.replaceChildren(renderedFragment(renderOpaqueConstruct({ ...this.item, source: editor.value }), sanitizeHTMLToDom)) }
    editor.addEventListener('input', update); update()
    const actions = this.contentEl.createDiv({ cls: 'carve-construct-actions' })
    const cancel = actions.createEl('button', { text: 'Cancel', attr: { type: 'button' } }); cancel.addEventListener('click', () => this.close())
    const save = actions.createEl('button', { text: 'Save', cls: 'mod-cta', attr: { type: 'button' } })
    save.addEventListener('click', () => { this.save(editor.value); this.close() })
    editor.addEventListener('keydown', (event) => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); save.click() } })
    editor.focus(); editor.setSelectionRange(0, editor.value.length)
  }
}

export class CarveView extends TextFileView implements HoverParent {
  hoverPopover: HoverPopover | null = null
  private issueAction: HTMLElement | null = null
  private issues: Diagnostic[] = []
  private hoverPending: HoverPopover | null = null
  private mode: CarveViewMode = 'preview'
  private source = ''
  private editor: EditorView | null = null
  private renderSerial = 0
  private saveTimer: number | null = null
  private resolveTimer: number | null = null
  private inspectorMetadata: CarveMetadata | null = null
  private visualOriginal = ''
  private visualCleanup: (() => void) | null = null
  private watched = new Set<string>()
  private splitPreview: HTMLElement | null = null
  /** Zero-based cursor line whose bare list marker holds back the split preview. */
  private heldLine: number | null = null
  /** Where the reader last clicked in the reading view, for the include gesture. */
  private lastPreviewTarget: Element | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: CarvePlugin) { super(leaf); this.navigation = true; this.mode = plugin.settings.defaultMode }
  getViewType(): string { return CARVE_VIEW_TYPE }
  getDisplayText(): string { return this.file?.basename ?? 'Carve' }
  getIcon(): string { return 'file-text' }

  async onOpen(): Promise<void> {
    // EditableFileView.onOpen makes the header title editable, so a rename works there as in Markdown.
    await super.onOpen()
    this.addAction('book-open', 'Reading view', () => this.setMode('preview'))
    this.addAction('pencil', 'Source view', () => this.setMode('source'))
    this.addAction('columns-2', 'Live split view', () => this.setMode('split'))
    this.addAction('paintbrush', 'Experimental visual editor', () => this.setMode('visual'))
    // Obsidian mobile hides the status bar, so the parse issue count moves into the view header there.
    if (Platform.isMobile) { this.issueAction = this.addAction('alert-triangle', 'Carve issues', () => showIssueNotice(this.issues)); this.issueAction.hide() }
    // Index writes include this view's own debounced saves. Redrawing an active
    // editor here would destroy its selection and browser undo history.
    this.registerEvent(this.plugin.index.on('changed', () => { if (this.mode === 'preview') void this.draw() }))
    this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => { if (leaf !== this.leaf) this.releaseHeldRender() }))
    this.registerEvent(this.app.metadataCache.on('resolved', () => { if (this.mode !== 'visual') { if (this.resolveTimer !== null) window.clearTimeout(this.resolveTimer); this.resolveTimer = window.setTimeout(() => { this.resolveTimer = null; this.refreshLinks() }, 120) } }))
  }

  async onClose(): Promise<void> { if (this.resolveTimer !== null) window.clearTimeout(this.resolveTimer); this.hoverPopover?.unload(); this.destroyEditor() }
  // The mode is part of getState(), so the layout is saved for it to survive a restart.
  setMode(mode: CarveViewMode): void { if (mode !== this.mode) { this.mode = mode; this.app.workspace.requestSaveLayout(); void this.draw(); this.plugin.refreshReview() } }
  /**
   * Re-render without touching an open editor's selection or undo history.
   * In split mode only the preview pane is redrawn, because `draw()` destroys
   * and rebuilds the editor.
   */
  redraw(): void {
    if (this.mode === 'preview') void this.draw()
    // A held preview renders the latest source and dependencies when the hold releases.
    else if (this.mode === 'split' && this.splitPreview && this.heldLine === null) void this.renderPreview(this.splitPreview)
  }
  /** Re-checks which links resolve and redraws the backlinks, without re-rendering the document. */
  refreshLinks(): void {
    if (this.editor) this.editor.dispatch({ effects: refreshWikiLinks.of() })
    if (this.mode === 'visual') return
    this.markUnresolved(this.contentEl)
    this.resolveImages(this.contentEl, this.file?.path ?? '')
    const aside = this.contentEl.querySelector<HTMLElement>('.carve-inspector')
    if (aside && this.inspectorMetadata) { aside.empty(); this.drawInspector(aside, this.inspectorMetadata) }
  }
  getMode(): CarveViewMode { return this.mode }
  setIssues(issues: Diagnostic[]): void {
    this.issues = issues
    const count = issues.length
    if (!this.issueAction) return
    if (!count) { this.issueAction.hide(); return }
    this.issueAction.setAttribute('aria-label', `${count} Carve issue${count === 1 ? '' : 's'}`)
    this.issueAction.show()
  }
  getState(): Record<string, unknown> { return { ...super.getState(), mode: this.mode } }
  async setState(state: unknown, result: import('obsidian').ViewStateResult): Promise<void> {
    const mode = (state as { mode?: unknown } | null)?.mode
    if (isViewMode(mode)) this.mode = mode
    await super.setState(state, result)
  }
  focusSource(): void { this.editor?.focus() }
  setViewData(data: string, clear: boolean): void { this.source = data; this.plugin.scheduleStatus(); this.plugin.refreshReview(); if (clear) this.contentEl.empty(); void this.draw() }
  getViewData(): string { return this.editor?.state.doc.toString() ?? this.source }
  getReviewMode(): CarveViewMode { return this.mode }
  reviewSelection(): { from: number; to: number; head: number } | null { const range = this.editor?.state.selection.main; return range ? { from: range.from, to: range.to, head: range.head } : null }
  selectReview(from: number, to: number): void { this.editor?.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true }); this.editor?.focus() }
  applyReview(edits: ReviewEdit[], selection?: { anchor: number; head: number }): void {
    if (!edits.length) return
    if (this.editor) this.editor.dispatch({ changes: edits, ...(selection ? { selection } : {}) })
    else { for (const edit of [...edits].sort((a, b) => b.from - a.from)) this.source = this.source.slice(0, edit.from) + edit.insert + this.source.slice(edit.to); void this.draw() }
    this.requestSave(); this.plugin.refreshReview(true)
  }
  /** Rewrites the open buffer, unsaved edits included, and saves it; false when nothing changed. */
  rewriteSource(edit: (source: string) => LinkEdit[]): boolean {
    const current = this.getViewData()
    const edits = edit(current)
    if (!edits.length) return false
    // One change per link, so a caret between two links stays where it was.
    if (this.editor) this.editor.dispatch({ changes: edits.map((item) => ({ from: item.from, to: item.to, insert: item.insert })) })
    else { this.source = applyLinkEdits(current, edits); void this.draw() }
    this.requestSave()
    return true
  }
  // Includes are expanded by the reading view, not by this bare parse, so its include-* notes are not issues.
  parseIssues(): Diagnostic[] { return this.plugin.parseIssues(this.getViewData()) }
  showParseIssues(): boolean { return this.editor !== null && (this.mode === 'source' || this.mode === 'split') ? openLintPanel(this.editor) : false }
  clear(): void { this.source = ''; this.destroyEditor(); this.contentEl.empty() }

  private destroyEditor(): void {
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.requestSave() }
    this.saveTimer = null
    this.editor?.destroy()
    this.editor = null
    this.visualCleanup?.(); this.visualCleanup = null
  }

  private createEditor(parent: HTMLElement, livePreview?: HTMLElement): void {
    const toolbar = parent.createDiv({ cls: 'carve-source-toolbar', attr: { role: 'toolbar', 'aria-label': 'Source formatting' } })
    const status = parent.createDiv({ cls: 'carve-source-status', attr: { role: 'status', 'aria-live': 'polite' } })
    const host = parent.createDiv({ cls: 'carve-source-editor' })
    host.addEventListener('pointerover', (event) => this.hoverLink(event))
    const lintDelay = new Compartment()
    const lintSource = (view: EditorView) => {
      const source = view.state.doc.toString()
      return sourceLintDiagnostics(this.plugin.parseIssues(source), source)
    }
    let delay = sourceLintDelay(this.source.length)
    // On mobile a tap shows the message as a notice; the hover tooltip would repeat it.
    const lintOptions = (wait: number) => ({ delay: wait, ...(Platform.isMobile ? { tooltipFilter: () => [] } : {}) })
    if (Platform.isMobile) {
      let start: { id: number; x: number; y: number } | null = null
      host.addEventListener('pointerdown', (event) => { start = { id: event.pointerId, x: event.clientX, y: event.clientY } })
      host.addEventListener('pointercancel', () => { start = null })
      host.addEventListener('pointerup', (event) => {
        const tap = start
        start = null
        if (!tap || tap.id !== event.pointerId || Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 6 || !this.editor || !isDomInstance(event.target, HTMLElement) || !event.target.closest('.cm-lintRange')) return
        const position = this.editor.posAtCoords({ x: event.clientX, y: event.clientY })
        if (position === null) return
        const messages: string[] = []
        forEachDiagnostic(this.editor.state, (diagnostic, from, to) => { if (from <= position && position <= to) messages.push(diagnostic.message) })
        if (messages.length) new Notice(messages.join('\n'), 10000)
      })
    }
    this.editor = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: this.source,
        extensions: [basicSetup, lintDelay.of(linter(lintSource, lintOptions(delay))), autocompletion({ override: [(context) => this.wikiCompletions(context)] }), carveHighlighting(() => this.plugin.prism() as Promise<TokenizingPrism | null>), ...(livePreview ? [] : [createCarveLivePreview((destination) => {
          if (/^https?:\/\//i.test(destination)) return destination
          const target = this.plugin.app.metadataCache.getFirstLinkpathDest(destination, this.file?.path ?? '')
          // Only images get a picture; a note embed keeps its badge, which carries the hover target.
          return target && IMAGE_EXTENSIONS.has(target.extension.toLowerCase()) ? this.plugin.app.vault.getResourcePath(target) : null
        }, (destination) => this.plugin.resolveWiki(destination, this.file?.path ?? '') !== null)]), carveEditorCommands, EditorView.lineWrapping,
          ...(Platform.isMobile ? [] : [carveClipboardPaste(() => navigator.clipboard)]),
          // Ctrl/cmd-click on an include directive opens the file it names,
          // the same gesture Obsidian uses for a link.
          EditorView.domEventHandlers({
            mousedown: (event, view) => {
              if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false
              const offset = view.posAtCoords({ x: event.clientX, y: event.clientY })
              const site = offset === null ? null : directiveSiteAt(view.state.doc.toString(), offset)
              if (!site) return false
              event.preventDefault()
              this.openDirective(site.path)
              return true
            },
          }),
          EditorView.contentAttributes.of({ 'aria-label': 'Carve source' }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              this.source = update.state.doc.toString()
              this.plugin.scheduleStatus()
              const nextDelay = sourceLintDelay(this.source.length)
              if (nextDelay !== delay) {
                delay = nextDelay
                window.setTimeout(() => { if (this.editor === update.view) update.view.dispatch({ effects: lintDelay.reconfigure(linter(lintSource, lintOptions(delay))) }) }, 0)
              }
              this.plugin.refreshReview()
              if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
              this.saveTimer = window.setTimeout(() => { this.requestSave(); this.saveTimer = null }, 250)
            }
            if (!livePreview) return
            const next = previewHoldUpdate(update, this.heldLine)
            this.heldLine = next.heldLine
            if (next.render) void this.renderPreview(livePreview)
          })],
      }),
    })
    const action = (label: string, title: string, command: (view: EditorView) => boolean): void => {
      const button = toolbar.createEl('button', { text: label, attr: { type: 'button', title, 'aria-label': title } })
      button.addEventListener('mousedown', (event) => {
        event.preventDefault()
        const applied = this.editor ? command(this.editor) : false
        status.setText(applied ? '' : 'That action is unavailable here. Place the cursor in a compatible element; the final table row and column are protected.')
        status.toggleClass('is-warning', !applied)
        this.editor?.focus()
      })
    }
    action('B', 'Strong (Ctrl/Cmd+B)', toggleStrong)
    action('I', 'Emphasis (Ctrl/Cmd+I)', toggleEmphasis)
    action('S', 'Strikethrough', toggleStrike)
    action('=', 'Highlight', toggleHighlight)
    action('`c`', 'Inline code', toggleCode)
    action('Link', 'Create link (Ctrl/Cmd+K)', createLink)
    action('P', 'Paragraph', (view) => setHeading(view, 0))
    action('H1', 'Heading 1', (view) => setHeading(view, 1))
    action('H2', 'Heading 2', (view) => setHeading(view, 2))
    action('H3', 'Heading 3', (view) => setHeading(view, 3))
    action('H4', 'Heading 4', (view) => setHeading(view, 4))
    action('H5', 'Heading 5', (view) => setHeading(view, 5))
    action('H6', 'Heading 6', (view) => setHeading(view, 6))
    action('Table', 'Insert a 2 × 2 table', insertSimpleTable)
    action('↑ Row', 'Insert table row before', (view) => editTable(view, 'row-before'))
    action('↓ Row', 'Insert table row after', (view) => editTable(view, 'row-after'))
    action('← Col', 'Insert table column before', (view) => editTable(view, 'column-before'))
    action('→ Col', 'Insert table column after', (view) => editTable(view, 'column-after'))
    action('− Row', 'Delete table row', (view) => editTable(view, 'delete-row'))
    action('− Col', 'Delete table column', (view) => editTable(view, 'delete-column'))
    action('•', 'Toggle bulleted list item', (view) => setLinePrefix(view, 'bullet'))
    action('1.', 'Toggle numbered list item', (view) => setLinePrefix(view, 'ordered'))
    action('☐', 'Toggle task item', (view) => setLinePrefix(view, 'task'))
    action('❯', 'Toggle block quote', (view) => setLinePrefix(view, 'quote'))
    action('<>', 'Wrap selection in code fence', wrapCodeBlock)
    action('Callout', 'Wrap selection in a note callout', wrapCallout)
    action('―', 'Insert horizontal rule', insertHorizontalRule)
  }

  private wikiCompletions(context: CompletionContext): CompletionResult | null {
    const source = context.state.doc.toString()
    const site = wikiContext(source, context.pos)
    if (!site) return null
    const files = this.app.vault.getFiles()
    // An embed renders Carve notes only, so it offers nothing else.
    const candidates = site.target === undefined ? wikiCandidates(site.embed ? files.filter((file) => file.extension === 'crv') : files) : (() => {
      const file = this.plugin.resolveWiki(site.target, this.file?.path ?? '')
      if (!file) return []
      const headings = file.extension === 'crv' ? this.plugin.index.get(file.path)?.headings.map((item) => item.text) ?? [] : this.app.metadataCache.getFileCache(file)?.headings?.map((item) => item.heading) ?? []
      return [...new Set(headings)].map((heading) => ({ path: file.path, label: heading, insert: heading }))
    })()
    const fuzzy = prepareFuzzySearch(site.query)
    const options = candidates.map((item) => ({ item, score: site.query ? fuzzy(item.label)?.score ?? -Infinity : 0 })).filter(({ score }) => score !== -Infinity).sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label)).map(({ item }) => ({ label: item.label, detail: item.path, apply: (view: EditorView) => { const current = wikiContext(view.state.doc.toString(), view.state.selection.main.head); if (!current) return; const edit = wikiInsertion(view.state.doc.toString(), current.from, view.state.selection.main.head, item.insert, current.target !== undefined); view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.cursor } }) } }))
    return { from: site.from, options, filter: false }
  }

  private releaseHeldRender(): void {
    if (this.heldLine === null) return
    this.heldLine = null
    if (this.mode === 'split' && this.splitPreview) void this.renderPreview(this.splitPreview)
  }

  private async draw(): Promise<void> {
    this.heldLine = null
    this.destroyEditor()
    this.splitPreview = null
    this.contentEl.empty()
    this.contentEl.className = `view-content carve-view carve-mode-${this.mode}`
    if (this.mode === 'source') { this.createEditor(this.contentEl.createDiv({ cls: 'carve-editor' })); return }
    if (this.mode === 'visual') { this.createVisualEditor(); return }
    if (this.mode === 'split') {
      const split = this.contentEl.createDiv({ cls: 'carve-split' })
      const editor = split.createDiv({ cls: 'carve-editor' })
      const preview = split.createDiv({ cls: ['carve-preview', 'markdown-rendered'] })
      this.splitPreview = preview
      this.createEditor(editor, preview)
      await this.renderPreview(preview)
      return
    }
    await this.renderPreview(this.contentEl.createDiv({ cls: ['carve-preview', 'markdown-rendered'] }))
  }

  private createVisualEditor(): void {
    this.visualOriginal = this.source
    const visual = sourceToVisualDocument(this.source)
    const shell = this.contentEl.createDiv({ cls: 'carve-visual-shell' })
    const toolbar = shell.createDiv({ cls: 'carve-visual-toolbar', attr: { role: 'toolbar', 'aria-label': 'Visual formatting' } })
    const surface = shell.createEl('article', { cls: ['carve-visual-editor', 'markdown-rendered'], attr: { contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Carve visual editor', spellcheck: 'true' } })
    surface.replaceChildren(parseTrustedHtml(visual.html, surface.ownerDocument))
    void this.decorateVisualRich(surface)
    ensureTablePlaceholders(surface)
    const status = shell.createDiv({ cls: 'carve-visual-status', attr: { role: 'status', 'aria-live': 'polite' } })
    const history: VisualSnapshot[] = [captureVisualSnapshot(surface)]
    let historyIndex = 0
    if (visual.semanticLoss) {
      surface.contentEditable = 'false'
      shell.addClass('is-visual-locked')
      const unlock = toolbar.createEl('button', { text: 'Enable lossy editing', cls: 'carve-visual-unlock', attr: { type: 'button' } })
      unlock.addEventListener('click', () => { surface.contentEditable = 'true'; shell.removeClass('is-visual-locked'); unlock.remove(); status.setText('Lossy editing enabled for this session. Revert source remains available.'); surface.focus() })
    }
    const sync = (recordHistory = true): void => {
      markRichClasses(surface)
      if (recordHistory && history[historyIndex]?.html !== surface.innerHTML) { history.splice(historyIndex + 1); history.push(captureVisualSnapshot(surface)); historyIndex = history.length - 1 }
      const result = visualHtmlToSource(surface.innerHTML, visual.frontmatter, visual.opaque)
      this.source = result.source
      this.plugin.scheduleStatus()
      status.setText(result.diagnostics.length ? `Imported with ${result.diagnostics.length} conversion warning(s).` : 'Saved as Carve source.')
      status.toggleClass('is-warning', result.diagnostics.length > 0)
      if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
      this.saveTimer = window.setTimeout(() => { this.requestSave(); this.saveTimer = null }, 250)
      updateTableTools?.()
    }
    const savedRange = (): Range | null => {
      const selection = surface.ownerDocument.getSelection()
      return selection?.rangeCount && surface.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null
    }
    const restoreRange = (range: Range | null): void => {
      if (!range) return
      const selection = surface.ownerDocument.getSelection(); selection?.removeAllRanges(); selection?.addRange(range)
    }
    const commandButtons = new Map<string, HTMLButtonElement>()
    const pendingFormats = new Set<string>()
    const inlineCommand = (tag: string): boolean => {
      const selection = surface.ownerDocument.getSelection()
      if (selection?.isCollapsed && surface.contains(selection.anchorNode)) {
        if (pendingFormats.has(tag)) pendingFormats.delete(tag); else pendingFormats.add(tag)
        updateTableTools?.(); return true
      }
      return wrapVisualSelection(surface, tag)
    }
    const commands: Array<[string, string, () => boolean, string?]> = [
      ['B', 'Bold', () => inlineCommand('strong'), 'strong'], ['I', 'Italic', () => inlineCommand('em'), 'em'], ['U', 'Underline', () => inlineCommand('u'), 'u'], ['S', 'Strikethrough', () => inlineCommand('s'), 's'],
      ['P', 'Paragraph', () => formatVisualBlock(surface, 'p'), 'p'], ['H1', 'Heading 1', () => formatVisualBlock(surface, 'h1'), 'h1'], ['H2', 'Heading 2', () => formatVisualBlock(surface, 'h2'), 'h2'], ['H3', 'Heading 3', () => formatVisualBlock(surface, 'h3'), 'h3'], ['H4', 'Heading 4', () => formatVisualBlock(surface, 'h4'), 'h4'], ['H5', 'Heading 5', () => formatVisualBlock(surface, 'h5'), 'h5'], ['H6', 'Heading 6', () => formatVisualBlock(surface, 'h6'), 'h6'], ['<>', 'Code block', () => formatVisualBlock(surface, 'pre'), 'pre'],
      ['x²', 'Superscript', () => inlineCommand('sup'), 'sup'], ['x₂', 'Subscript', () => inlineCommand('sub'), 'sub'], ['•', 'Bulleted list', () => toggleVisualList(surface, false), 'ul'], ['1.', 'Numbered list', () => toggleVisualList(surface, true), 'ol'], ['☐', 'Task list', () => toggleVisualTaskAtSelection(surface)], ['❯', 'Block quote', () => formatVisualBlock(surface, 'blockquote'), 'blockquote'],
      ['`c`', 'Inline code', () => inlineCommand('code'), 'code'], ['=', 'Highlight', () => inlineCommand('mark'), 'mark'],
      ['―', 'Horizontal rule', () => insertVisualRule(surface)], ['Tx', 'Remove formatting', () => clearVisualFormatting(surface)],
    ]
    for (const [caption, label, command, activeTag] of commands) {
      const button = toolbar.createEl('button', { text: caption, attr: { type: 'button', 'aria-label': label, title: label } })
      button.addEventListener('mousedown', (event) => { event.preventDefault(); if (command()) sync(); else status.setText('Select compatible content first.'); surface.focus() })
      if (activeTag) commandButtons.set(activeTag, button)
    }
    const link = toolbar.createEl('button', { text: 'Link', attr: { type: 'button', title: 'Create link' } })
    link.addEventListener('mousedown', (event) => { void (async () => {
      event.preventDefault(); const range = savedRange(); const url = await textInputModal(this.app, 'Link URL'); if (!url) return
      const label = range?.collapsed ? await textInputModal(this.app, 'Link text', url) : null
      restoreRange(range); if (insertVisualLink(surface, url, label ?? url)) sync(); surface.focus()
    })() })
    const unlink = toolbar.createEl('button', { text: 'Unlink', attr: { type: 'button', title: 'Remove link' } })
    unlink.addEventListener('mousedown', (event) => { event.preventDefault(); if (unlinkVisualSelection(surface)) sync(); surface.focus() })
    const undo = toolbar.createEl('button', { text: 'Undo', attr: { type: 'button' } })
    undo.addEventListener('mousedown', (event) => { event.preventDefault(); if (historyIndex > 0) { restoreVisualSnapshot(surface, history[--historyIndex]); void this.decorateVisualRich(surface); ensureTablePlaceholders(surface); sync(false) } surface.focus() })
    const redo = toolbar.createEl('button', { text: 'Redo', attr: { type: 'button' } })
    redo.addEventListener('mousedown', (event) => { event.preventDefault(); if (historyIndex + 1 < history.length) { restoreVisualSnapshot(surface, history[++historyIndex]); void this.decorateVisualRich(surface); ensureTablePlaceholders(surface); sync(false) } surface.focus() })
    let openOpaqueEditor: (target: EventTarget | null) => boolean = () => false
    const insertAdvanced = (label: string, kind: string, source: string): void => {
      const button = toolbar.createEl('button', { text: label, attr: { type: 'button', title: `Insert ${kind}`, 'aria-label': `Insert ${kind}` } })
      button.addEventListener('mousedown', (event) => {
        event.preventDefault(); const range = savedRange(); const created = appendOpaqueConstruct(visual.opaque, kind, source, this.source)
        const island = surface.ownerDocument.createElement('carve-opaque'); island.className = `carve-visual-opaque ${opaqueBlock(created.item) ? 'is-block' : 'is-inline'}`
        island.dataset.carveOpaque = String(created.index); island.contentEditable = 'false'; island.setAttribute('role', 'button'); island.tabIndex = 0
        island.setAttribute('aria-label', `Edit ${kind} construct`); island.title = 'Double-click for live source editing; Enter for structured fields'; island.replaceChildren(parseTrustedHtml(renderOpaqueConstruct(created.item), island.ownerDocument))
        const anchor = isDomInstance(range?.commonAncestorContainer, Element) ? range.commonAncestorContainer : range?.commonAncestorContainer.parentElement
        const block = anchor?.closest('p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,pre,table')
        if (opaqueBlock(created.item) && block && surface.contains(block)) block.after(island); else if (range) { range.deleteContents(); range.insertNode(island) } else surface.append(island)
        void this.decorateVisualRich(island); sync(); island.focus(); status.setText(`${kind} inserted.`); openOpaqueEditor(island)
      })
    }
    insertAdvanced('Math', 'math', '$`x + y`')
    insertAdvanced('Diagram', 'mermaid', '```mermaid\ngraph TD\nA --> B\n```')
    insertAdvanced('Callout', 'admonition', '::: note "Note"\nWrite here.\n:::')
    insertAdvanced('Footnote', 'footnote', '[^note]: Footnote text')
    const tableTools = toolbar.createDiv({ cls: 'carve-table-tools', attr: { role: 'group', 'aria-label': 'Table editing' } })
    let activeTableCell: HTMLTableCellElement | null = null
    let tableSelectionAnchor: HTMLTableCellElement | null = null
    let selectedTableCells: HTMLTableCellElement[] = []
    const clearCellSelection = (): void => { for (const cell of selectedTableCells) { cell.removeClass('is-carve-selected'); cell.removeAttribute('aria-selected') }; selectedTableCells = [] }
    const runTableAction = (action: (cell: HTMLTableCellElement) => HTMLTableCellElement | null): void => {
        const cell = selectionCell(surface) ?? activeTableCell
        if (!cell) return
        if (!isSimpleTable(cell.closest('table')!)) { status.setText('Merged cells are protected from structural table edits; use Source view.'); status.addClass('is-warning'); return }
        clearCellSelection()
        const target = action(cell)
        if (!target) { status.setText('That table operation is unavailable at this boundary.'); status.addClass('is-warning'); return }
        focusCell(target)
        sync()
        updateTableTools()
    }
    const tableAction = (label: string, action: (cell: HTMLTableCellElement) => HTMLTableCellElement | null): void => {
      const button = tableTools.createEl('button', { text: label, attr: { type: 'button', title: label } })
      button.addEventListener('mousedown', (event) => {
        event.preventDefault(); runTableAction(action)
      })
    }
    tableAction('↑ Row', (cell) => addTableRow(cell, 'before')?.cells[cell.cellIndex] ?? null)
    tableAction('↓ Row', (cell) => addTableRow(cell, 'after')?.cells[cell.cellIndex] ?? null)
    tableAction('← Col', (cell) => addTableColumn(cell, 'before')[(cell.parentElement as HTMLTableRowElement).rowIndex] ?? null)
    tableAction('→ Col', (cell) => addTableColumn(cell, 'after')[(cell.parentElement as HTMLTableRowElement).rowIndex] ?? null)
    tableAction('− Row', (cell) => { const next = (cell.parentElement?.nextElementSibling ?? cell.parentElement?.previousElementSibling)?.children[cell.cellIndex] as HTMLTableCellElement | undefined; return deleteTableRow(cell) ? next ?? null : null })
    tableAction('− Col', (cell) => { const row = cell.parentElement as HTMLTableRowElement; const next = row.cells[cell.cellIndex + 1] ?? row.cells[cell.cellIndex - 1]; return deleteTableColumn(cell) ? next ?? null : null })
    tableAction('↑ Move', (cell) => moveTableRow(cell, 'before'))
    tableAction('↓ Move', (cell) => moveTableRow(cell, 'after'))
    tableAction('← Move', (cell) => moveTableColumn(cell, 'before'))
    tableAction('→ Move', (cell) => moveTableColumn(cell, 'after'))
    tableAction('A→Z', (cell) => sortTableColumn(cell))
    tableAction('Z→A', (cell) => sortTableColumn(cell, true))
    tableAction('Align ←', (cell) => alignTableColumn(cell, 'left'))
    tableAction('Align ↔', (cell) => alignTableColumn(cell, 'center'))
    tableAction('Align →', (cell) => alignTableColumn(cell, 'right'))
    tableAction('Cell header', (cell) => toggleTableHeader(cell))
    tableAction('Row header', (cell) => toggleTableHeaderAxis(cell, 'row'))
    tableAction('Column header', (cell) => toggleTableHeaderAxis(cell, 'column'))
    const quickTableTools = shell.createDiv({ cls: 'carve-table-quick-tools', attr: { role: 'group', 'aria-label': 'Quick table insertion' } })
    const quickAction = (label: string, title: string, action: (cell: HTMLTableCellElement) => HTMLTableCellElement | null): void => {
      const button = quickTableTools.createEl('button', { text: label, attr: { type: 'button', title, 'aria-label': title } })
      button.addEventListener('mousedown', (event) => { event.preventDefault(); runTableAction(action) })
    }
    quickAction('+↑', 'Insert row above', (cell) => addTableRow(cell, 'before')?.cells[cell.cellIndex] ?? null)
    quickAction('+↓', 'Insert row below', (cell) => addTableRow(cell, 'after')?.cells[cell.cellIndex] ?? null)
    quickAction('+←', 'Insert column left', (cell) => addTableColumn(cell, 'before')[(cell.parentElement as HTMLTableRowElement).rowIndex] ?? null)
    quickAction('+→', 'Insert column right', (cell) => addTableColumn(cell, 'after')[(cell.parentElement as HTMLTableRowElement).rowIndex] ?? null)
    const clearCells = tableTools.createEl('button', { text: 'Clear cells', attr: { type: 'button', title: 'Clear selected cells' } })
    clearCells.addEventListener('mousedown', (event) => {
      event.preventDefault(); const targets = selectedTableCells.length ? selectedTableCells : activeTableCell ? [activeTableCell] : []
      if (!targets.length) return
      for (const cell of targets) { cell.textContent = ''; ensureCellPlaceholder(cell) }
      clearCellSelection(); sync(); status.setText(`${targets.length} table cell${targets.length === 1 ? '' : 's'} cleared.`); updateTableTools()
    })
    const copyCells = tableTools.createEl('button', { text: 'Copy cells', attr: { type: 'button', title: 'Copy selected cells as tab-separated text' } })
    copyCells.addEventListener('mousedown', (event) => {
      event.preventDefault(); const targets = selectedTableCells.length ? selectedTableCells : activeTableCell ? [activeTableCell] : []; const text = tableCellsToTsv(targets)
      if (!text) return
      void navigator.clipboard.writeText(text).then(() => status.setText(`${targets.length} cell${targets.length === 1 ? '' : 's'} copied.`), () => { status.setText('Clipboard access was unavailable.'); status.addClass('is-warning') })
    })
    const caption = tableTools.createEl('button', { text: 'Caption', attr: { type: 'button' } })
    caption.addEventListener('mousedown', (event) => { void (async () => {
      event.preventDefault(); const cell = selectionCell(surface); const table = cell?.closest('table'); if (!table) return
      const text = await textInputModal(this.app, 'Table caption (leave empty to remove)', table.caption?.textContent ?? ''); if (text === null) return
      setTableCaption(table, text); sync(); updateTableTools()
    })() })
    const insertTable = toolbar.createEl('button', { text: 'Table', attr: { type: 'button', title: 'Insert 2 × 2 table' } })
    insertTable.addEventListener('mousedown', (event) => { void (async () => {
      event.preventDefault()
      const range = savedRange()
      const size = parseTableSize(await textInputModal(this.app, 'Table size (rows × columns)', '2 × 2'))
      if (!size) return
      const table = createTable(...size)
      const anchor = isDomInstance(range?.commonAncestorContainer, Element) ? range.commonAncestorContainer : range?.commonAncestorContainer.parentElement
      const block = anchor?.closest('p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,pre,table')
      if (block && surface.contains(block)) block.after(table); else surface.append(table)
      focusCell(table.rows[0]?.cells[0]); sync(); updateTableTools()
    })() })
    const updateTableTools = (): void => {
      activeTableCell = selectionCell(surface)
      const hasActiveCell = Boolean(activeTableCell && surface.contains(activeTableCell))
      tableTools.toggleClass('is-active', hasActiveCell); quickTableTools.toggleClass('is-active', hasActiveCell)
      undo.disabled = historyIndex === 0; redo.disabled = historyIndex + 1 >= history.length
      if (hasActiveCell) {
        const rect = activeTableCell!.getBoundingClientRect()
        quickTableTools.style.left = `${Math.max(8, Math.min(surface.ownerDocument.defaultView!.innerWidth - 154, rect.left))}px`
        quickTableTools.style.top = `${Math.max(8, rect.bottom + 42 < surface.ownerDocument.defaultView!.innerHeight ? rect.bottom + 4 : rect.top - 40)}px`
      }
      const anchor = surface.ownerDocument.getSelection()?.anchorNode
      const element = isDomInstance(anchor, Element) ? anchor : anchor?.parentElement
      for (const [tag, button] of commandButtons) { const active = pendingFormats.has(tag) || Boolean(element?.closest(tag)); button.toggleClass('is-active', active); button.setAttribute('aria-pressed', String(active)) }
    }
    const revert = toolbar.createEl('button', { text: 'Revert source', cls: 'carve-visual-revert', attr: { type: 'button', title: 'Discard this visual editing session' } })
    revert.addEventListener('click', () => { this.source = this.visualOriginal; this.requestSave(); void this.draw() })
    surface.addEventListener('input', () => {
      for (const placeholder of Array.from(surface.querySelectorAll('br[data-carve-placeholder]'))) if (placeholder.parentElement?.textContent) placeholder.remove()
      applyVisualInputRule(surface)
      sync()
    })
    surface.addEventListener('beforeinput', (event) => {
      if (event.isComposing || event.inputType !== 'insertText' || !event.data || !pendingFormats.size) return
      event.preventDefault(); if (insertFormattedText(surface, event.data, [...pendingFormats])) sync()
    })
    surface.addEventListener('compositionstart', () => status.setText('Composing text…'))
    surface.addEventListener('compositionend', () => { sync(); status.setText('Saved as Carve source.') })
    surface.addEventListener('click', (event) => {
      const target = isDomInstance(event.target, Element) ? event.target.closest<HTMLTableCellElement>('td,th') : null
      if (target && event.shiftKey && tableSelectionAnchor?.closest('table') === target.closest('table')) {
        clearCellSelection(); selectedTableCells = tableCellRectangle(tableSelectionAnchor, target)
        for (const cell of selectedTableCells) { cell.addClass('is-carve-selected'); cell.setAttribute('aria-selected', 'true') }
        status.setText(`${selectedTableCells.length} cells selected. Use Clear cells or a table operation.`)
      } else { clearCellSelection(); tableSelectionAnchor = target }
      updateTableTools()
    })
    surface.addEventListener('scroll', updateTableTools, { passive: true })
    const repositionTableTools = (): void => updateTableTools()
    surface.ownerDocument.defaultView!.addEventListener('resize', repositionTableTools)
    // A caret placed on or left of a task box (click, arrow, Home) moves after it.
    const taskCaret = (): void => { if (surface.isContentEditable) normalizeVisualTaskCaret(surface) }
    surface.ownerDocument.addEventListener('selectionchange', taskCaret)
    this.visualCleanup = () => { surface.ownerDocument.defaultView!.removeEventListener('resize', repositionTableTools); surface.ownerDocument.removeEventListener('selectionchange', taskCaret) }
    surface.addEventListener('focusout', (event) => {
      const next = event.relatedTarget
      if (isDomInstance(next, Node) && (surface.contains(next) || toolbar.contains(next) || quickTableTools.contains(next))) return
      activeTableCell = null; clearCellSelection(); tableTools.removeClass('is-active'); quickTableTools.removeClass('is-active')
    })
    surface.addEventListener('change', (event) => {
      const checkbox = event.target
      if (isDomInstance(checkbox, HTMLInputElement) && toggleVisualTask(surface, checkbox)) { sync(); status.setText(checkbox.checked ? 'Task completed.' : 'Task reopened.') }
    })
    surface.addEventListener('keyup', updateTableTools)
    const editOpaque = async (target: EventTarget | null): Promise<boolean> => {
      const island = isDomInstance(target, Element) ? target.closest<HTMLElement>('.carve-visual-opaque') : null
      const index = Number(island?.dataset.carveOpaque)
      if (!island || !Number.isInteger(index) || !visual.opaque[index]) return false
      const next = await editOpaqueWithPrompts(visual.opaque[index], (label, value) => textInputModal(this.app, label, value))
      if (next === null) return true
      const updated = updateOpaqueConstruct(visual.opaque, index, next)
      if (updated) { island.replaceChildren(parseTrustedHtml(renderOpaqueConstruct(updated), island.ownerDocument)); void this.decorateVisualRich(island) }
      status.setText('Protected construct updated byte-for-byte.'); status.removeClass('is-warning'); sync(); island.focus()
      return true
    }
    openOpaqueEditor = (target: EventTarget | null): boolean => {
      const island = isDomInstance(target, Element) ? target.closest<HTMLElement>('.carve-visual-opaque') : null
      const index = Number(island?.dataset.carveOpaque)
      if (!island || !Number.isInteger(index) || !visual.opaque[index]) return false
      new CarveConstructModal(this.app, visual.opaque[index], (next) => {
        const updated = updateOpaqueConstruct(visual.opaque, index, next)
        if (updated) { island.replaceChildren(parseTrustedHtml(renderOpaqueConstruct(updated), island.ownerDocument)); void this.decorateVisualRich(island); sync(); status.setText('Construct updated from the live editor.') }
      }).open()
      return true
    }
    surface.addEventListener('dblclick', (event) => { if (openOpaqueEditor(event.target)) event.preventDefault() })
    surface.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase()
        if (key === 'z' && !event.shiftKey) { event.preventDefault(); if (historyIndex > 0) { restoreVisualSnapshot(surface, history[--historyIndex]); void this.decorateVisualRich(surface); ensureTablePlaceholders(surface); sync(false) }; return }
        if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); if (historyIndex + 1 < history.length) { restoreVisualSnapshot(surface, history[++historyIndex]); void this.decorateVisualRich(surface); ensureTablePlaceholders(surface); sync(false) }; return }
        const tag = key === 'b' ? 'strong' : key === 'i' ? 'em' : null
        if (tag) { event.preventDefault(); if (inlineCommand(tag)) sync(); return }
        if (event.key === 'Enter') { event.preventDefault(); if (toggleVisualTaskAtSelection(surface)) sync(); return }
        if (event.altKey && /^Digit[1-6]$/.test(event.code)) { event.preventDefault(); if (formatVisualBlock(surface, `h${event.code.slice(-1)}`)) sync(); return }
        if (event.shiftKey && event.code === 'Digit7') { event.preventDefault(); if (toggleVisualList(surface, true)) sync(); return }
        if (event.shiftKey && event.code === 'Digit8') { event.preventDefault(); if (toggleVisualList(surface, false)) sync(); return }
      }
      if (event.key === 'Escape' && (pendingFormats.size || selectedTableCells.length)) { pendingFormats.clear(); clearCellSelection(); updateTableTools(); status.setText('Pending formatting and table selection cleared.'); return }
      if (event.key === 'Enter' && isDomInstance(event.target, Element) && event.target.closest('.carve-visual-opaque')) { event.preventDefault(); void editOpaque(event.target); return }
      if (!event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && visualTaskCaretKey(surface, event.key)) { event.preventDefault(); return }
      if (event.key === 'Enter' && continueVisualList(surface)) { event.preventDefault(); sync(); return }
      if (event.key === 'Backspace' && backspaceVisualListItem(surface)) { event.preventDefault(); sync(); return }
      const keyboardCell = selectionCell(surface)
      if (keyboardCell && (event.ctrlKey || event.metaKey) && /^Arrow(?:Up|Down|Left|Right)$/.test(event.key)) {
        event.preventDefault()
        const table = keyboardCell.closest('table')!; const row = keyboardCell.parentElement as HTMLTableRowElement
        const rowOffset = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
        const columnOffset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        const target = table.rows[row.rowIndex + rowOffset]?.cells[keyboardCell.cellIndex + columnOffset]
        if (target) focusCell(target); else status.setText('Reached the table boundary.')
        updateTableTools(); return
      }
      if (event.key !== 'Tab') return
      if (indentVisualListItem(surface, event.shiftKey)) { event.preventDefault(); sync(); return }
      const selectionNode = surface.ownerDocument.getSelection()?.anchorNode
      const selectionElement = isDomInstance(selectionNode, Element) ? selectionNode : selectionNode?.parentElement
      if (selectionElement?.closest('li') && surface.contains(selectionElement)) { event.preventDefault(); status.setText(event.shiftKey ? 'This item is already at the outermost list level.' : 'The first item cannot be nested without a preceding sibling.'); return }
      const cell = selectionCell(surface)
      if (!cell) return
      event.preventDefault()
      const table = cell.closest('table')!
      const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>('th,td'))
      const current = cells.indexOf(cell)
      if (!event.shiftKey && current === cells.length - 1 && isSimpleTable(table)) {
        const row = addTableRow(cell, 'after'); focusCell(row?.cells[0]); sync(); updateTableTools(); return
      }
      focusCell(cells[current + (event.shiftKey ? -1 : 1)] ?? cell)
      updateTableTools()
    })
    surface.addEventListener('paste', (event) => {
      const plain = event.clipboardData?.getData('text/plain')
      const html = event.clipboardData?.getData('text/html')
      if (html) { event.preventDefault(); if (insertSanitizedHtml(surface, html, sanitizeHTMLToDom)) sync(); return }
      if (plain) { event.preventDefault(); if (insertPlainText(surface, plain)) sync() }
    })
    if (visual.semanticLoss) {
      status.addClass('is-warning')
      status.setText(`Protected: rendered HTML cannot preserve every construct in this activeDocument. Visual editing is locked until explicitly enabled; Source and Live split are lossless.`)
    } else if (visual.canonicalizes || visual.diagnostics.length) {
      status.addClass('is-warning')
      status.setText(`Experimental: editing will canonicalize this document${visual.diagnostics.length ? ` and reported ${visual.diagnostics.length} import warning(s)` : ''}. Frontmatter is preserved verbatim; use Source for unsupported constructs.`)
    } else status.setText('Experimental visual mode. Frontmatter is preserved verbatim.')
    updateTableTools()
    surface.focus()
  }

  private async decorateVisualRich(root: HTMLElement): Promise<void> {
    await decorateRich(root, { loadMathJax, renderMath, finishRenderMath, loadMermaid }, 'carve-opaque ')
  }

  private async renderPreview(preview: HTMLElement): Promise<void> {
    this.heldLine = null
    const serial = ++this.renderSerial
    // Read once: a render still awaiting includes must not pick up a later, held keystroke.
    const source = this.source
    const metadata = extractMetadata(source)
    const expansion = await this.expand(source)
    // The watch set belongs to the render that is about to be shown. A render
    // overtaken while it awaited must not leave its own dependencies behind.
    if (serial !== this.renderSerial) return
    this.watched = new Set(expansion?.watchPaths ?? [])
    this.lastPreviewTarget = null
    preview.empty()
    this.drawInlineTitle(preview)
    const layout = preview.createDiv({ cls: 'carve-reading-layout' })
    if (expansion) this.drawDiagnostics(layout, expansion.diagnostics, expansion.suppressed)
    const article = layout.createEl('article', { cls: 'carve-document' })
    article.replaceChildren(renderedFragment(expansion ? expansion.html : renderCarve(source), sanitizeHTMLToDom))
    // The expanded path stamped origins from the tree, where the engine says
    // each node came from. The plain path has no tree, so the open file claims
    // every link - which is also what drops an origin the document wrote.
    if (!expansion) claimRenderedOrigins(article, this.file?.path ?? '')
    decorateCallouts(article, setIcon)
    this.resolveImages(article, this.file?.path ?? '')
    await this.resolveEmbeds(article, this.file?.path ?? '', 0)
    if (serial !== this.renderSerial) return
    // A math or diagram failure keeps its source on screen and must not cost the inspector.
    try { await decorateRich(article, { loadMathJax, renderMath, finishRenderMath, loadMermaid }, '', () => serial === this.renderSerial) } catch (error) { console.error('Carve: rich content', error) }
    if (serial !== this.renderSerial) return
    const prism = await this.plugin.prism()
    if (serial !== this.renderSerial) return
    highlightCodeBlocks(article, prism, sanitizeHTMLToDom)
    addCopyButtons(article, setIcon, (text) => navigator.clipboard.writeText(text))
    this.markUnresolved(article)
    this.wireLinks(article)
    // The outline pairs headings with rendered elements by index, so an
    // expanded document has to report the headings its children contributed.
    if (expansion) metadata.headings = headingsFromDocument(expansion.doc)
    this.inspectorMetadata = metadata
    this.drawInspector(layout.createEl('aside', { cls: 'carve-inspector' }), metadata)
  }

  /**
   * Expand includes for this document, or null when the feature is off, the
   * document carries no directive, or it has no path to resolve against.
   */
  private async expand(source: string, path = this.file?.path): Promise<(Awaited<ReturnType<typeof renderCarveWithIncludes>>) | null> {
    if (!this.plugin.settings.includes.enabled || !path || !source.includes('{{')) return null
    return renderCarveWithIncludes(source, { sourcePath: path, gateway: this.plugin.gateway, cache: this.plugin.includeCache })
  }

  /** `forPrint` keeps oversized images as app resource URLs, since the print frame cannot resolve vault-relative paths. */
  private async renderExport(forPrint = false): Promise<{ fragment: string; plain: string; kept: number; warnings: number }> {
    const source = this.getViewData()
    const exportPath = this.file?.path ?? ''
    const expansion = await this.expand(source)
    const article = createEl('article')
    if (expansion) this.drawDiagnostics(article, expansion.diagnostics, expansion.suppressed)
    article.append(renderedFragment(expansion ? expansion.html : renderCarve(source), sanitizeHTMLToDom))
    if (!expansion) claimRenderedOrigins(article, this.file?.path ?? '')
    decorateCallouts(article, setIcon)
    await this.resolveEmbeds(article, this.file?.path ?? '', 0)
    try { await decorateRich(article, { loadMathJax, renderMath: exportMath, finishRenderMath, loadMermaid }) } catch (error) { console.error('Carve: rich export', error) }
    highlightCodeBlocks(article, await this.plugin.prism(), sanitizeHTMLToDom)
    this.markUnresolved(article)
    for (const link of Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
      const href = link.getAttribute('href') ?? ''
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) continue
      const origin = link.getAttribute(ORIGIN_ATTRIBUTE) ?? this.file?.path ?? ''
      const hash = href.indexOf('#')
      const fragment = hash < 0 ? '' : href.slice(hash)
      const decoded = safeDecodeURIComponent(hash < 0 ? href : href.slice(0, hash))
      const target = this.plugin.resolveWiki(decoded, origin) ?? this.app.metadataCache.getFirstLinkpathDest(decoded, origin)
      const path = target?.path ?? resolveVaultPath(decoded, origin)
      if (path) link.setAttribute('href', `${encodePathHref(relativeHref(exportPath, path))}${fragment}`)
    }
    const files = this.app.vault.getFiles().filter((file) => IMAGE_EXTENSIONS.has(file.extension.toLowerCase()))
    const resources = new Map(files.map((file) => [this.app.vault.getResourcePath(file), file]))
    const kept = await inlineExportImages(article, (src, image) => {
      const origin = image.getAttribute(ORIGIN_ATTRIBUTE) ?? image.closest(`[${ORIGIN_ATTRIBUTE}]`)?.getAttribute(ORIGIN_ATTRIBUTE) ?? this.file?.path ?? ''
      // A fragment or query names a part of the file, not the file.
      const path = resolveVaultPath(safeDecodeURIComponent(src.replace(/[?#].*$/s, '')), origin)
      const file = resources.get(src) ?? (path ? this.app.vault.getAbstractFileByPath(path) : null)
      const targetPath = file instanceof TFile ? file.path : path
      if (!targetPath) return null
      const extension = targetPath.split('.').pop()?.toLowerCase() ?? ''
      if (!IMAGE_EXTENSIONS.has(extension)) return null
      const mime = extension === 'svg' ? 'image/svg+xml' : `image/${extension === 'jpg' ? 'jpeg' : extension}`
      return { path: targetPath, mime, size: file instanceof TFile ? file.stat.size : undefined }
    }, (path) => {
      const file = this.app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) throw new Error('Image is missing')
      return this.app.vault.readBinary(file)
    }, (path) => {
      const file = this.app.vault.getAbstractFileByPath(path)
      return forPrint && file instanceof TFile ? this.app.vault.getResourcePath(file) : encodePathHref(relativeHref(exportPath, path))
    })
    stripExportArtifacts(article)
    // innerText keeps block line breaks only while the element is laid out.
    const host = activeDocument.body.createDiv({ cls: 'carve-export-measure' })
    host.append(article)
    const plain = article.innerText
    host.remove()
    return { fragment: article.innerHTML, plain, kept, warnings: expansion?.diagnostics.length ?? 0 }
  }

  async copyHtml(): Promise<void> {
    try {
      const result = await this.renderExport()
      let rich = false
      if (!Platform.isMobile && typeof ClipboardItem !== 'undefined') {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([result.fragment], { type: 'text/html' }), 'text/plain': new Blob([result.plain], { type: 'text/plain' }) })])
          rich = true
        } catch { /* Use plain text below. */ }
      }
      if (!rich) await navigator.clipboard.writeText(result.plain)
      new Notice(`Carve: copied ${rich ? 'HTML and plain text' : 'plain text only; rich clipboard unavailable'}.${this.exportLimits(result)}`)
    } catch { new Notice('Carve: could not copy the rendered note.') }
  }

  private exportLimits(result: { kept: number; warnings: number }): string {
    return `${result.kept ? ` ${result.kept} image(s) kept as vault paths.` : ''}${result.warnings ? ` ${result.warnings} include warning(s).` : ''}`
  }

  async exportHtml(): Promise<void> {
    const source = this.file?.path
    if (!source) return
    const path = freeHtmlPath(source, (candidate) => this.plugin.exists(candidate))
    if (!path) { new Notice('Carve: no free HTML file name remains.'); return }
    try {
      const result = await this.renderExport()
      await this.app.vault.create(path, buildHtmlDocument(this.file?.basename ?? 'Carve', result.fragment))
      new Notice(`Carve: exported ${path}.${this.exportLimits(result)}`)
    } catch { new Notice(`Carve: could not write ${path}.`) }
  }

  async printHtml(): Promise<void> {
    try {
      const result = await this.renderExport(true)
      const frame = createEl('iframe', { cls: 'carve-print-frame' })
      activeDocument.body.append(frame)
      const cleanup = (): void => { window.clearTimeout(timeout); frame.remove() }
      const timeout = window.setTimeout(cleanup, 60000)
      frame.addEventListener('load', () => {
        // The srcdoc load replaces the frame's window, so listen on the loaded one.
        frame.contentWindow?.addEventListener('afterprint', cleanup, { once: true })
        frame.contentWindow?.focus()
        frame.contentWindow?.print()
      }, { once: true })
      frame.srcdoc = buildHtmlDocument(this.file?.basename ?? 'Carve', result.fragment)
      if (result.kept || result.warnings) new Notice(`Carve: print opened.${this.exportLimits(result)}`)
    } catch { new Notice('Carve: could not prepare the print view.') }
  }

  /**
   * Expand every include and write the document back as one Carve file.
   *
   * The reading-view setting is deliberately not consulted: this is a named
   * gesture the reader just asked for, and honouring the setting here would
   * quietly hand back the unflattened document instead of refusing.
   */
  private async flatten(): Promise<FlattenResult | null> {
    const path = this.file?.path
    if (!path) return null
    return flattenDocument(this.getViewData(), { sourcePath: path, gateway: this.plugin.gateway, cache: this.plugin.includeCache })
  }

  /**
   * Put the flattened document on the clipboard as `text/plain`, and the
   * author's document beside it under the Carve type where the platform
   * carries one. Mobile gets the plain text only.
   */
  async copyFlattened(): Promise<void> {
    const path = this.file?.path
    const source = this.getViewData()
    const result = await this.flatten()
    if (!result || !path) return
    const payload = carveClipboardPayload(source, path, result.text)
    let copied: 'carve' | 'plain'
    try {
      copied = await writeCarveClipboard(navigator.clipboard, payload, { rich: !Platform.isMobile, ClipboardItem: window.ClipboardItem })
    } catch { new Notice('Carve: the clipboard refused the flattened activeDocument.'); return }
    const lead = copied === 'plain' && !Platform.isMobile ? 'Copied as a single document, as plain text only.' : 'Copied as a single activeDocument.'
    new Notice(flattenSummary(result, lead))
  }

  /**
   * Write the flattened document into the vault beside its original.
   *
   * The destination is derived from the open file's own vault path and created
   * through the vault, so the export is contained by construction rather than
   * by a check on a path someone typed.
   */
  async exportFlattened(): Promise<void> {
    const source = this.file?.path
    if (!source) return
    const destination = flattenedPath(source, (path) => this.plugin.gateway.mtime(path) !== null)
    if (destination === null) { new Notice('Carve: no free name left for a flattened copy of this activeDocument.'); return }
    const result = await this.flatten()
    if (!result) return
    try { await this.app.vault.create(destination, result.text) } catch { new Notice(`Carve: could not write ${destination}.`); return }
    new Notice(flattenSummary(result, `Exported ${destination}.`))
  }

  /**
   * Write the document and every file it includes into a folder beside it.
   *
   * The destination is derived from the open file's own vault path, like the
   * flatten export, so containment is structural. Inside the folder each file
   * keeps its VAULT path, which is what leaves every spelling of a directive
   * working: the bundle is a small vault rather than a flat pile.
   *
   * Files are copied byte for byte. The whole point of a bundle over a
   * flattened file is that the recipient gets a document they can keep
   * editing, so nothing here normalizes or rewrites their notes.
   */
  async exportBundle(): Promise<void> {
    const source = this.file?.path
    if (!source) return
    const folder = bundlePath(source, (path) => this.plugin.exists(path))
    if (folder === null) { new Notice('Carve: no free name left for a bundle of this activeDocument.'); return }
    const plan = await planBundle(this.getViewData(), { sourcePath: source, gateway: this.plugin.gateway, cache: this.plugin.includeCache })
    try {
      await this.plugin.makeFolder(folder)
      for (const path of plan.files) {
        const destination = bundleEntryPath(folder, path)
        for (const inner of foldersFor(destination)) await this.plugin.makeFolder(inner)
        // The open document may have unsaved edits, so its bytes come from the
        // view rather than from disk; every other file is read through the same
        // gateway the expansion read it through.
        await this.app.vault.create(destination, path === source ? this.getViewData() : await this.plugin.gateway.read(path))
      }
      await this.app.vault.create(bundleEntryPath(folder, plan.manifest), bundleManifest(plan))
    } catch { new Notice(`Carve: could not write the bundle into ${folder}.`); return }
    new Notice(bundleSummary(plan, folder))
  }

  /** True when a vault change touches a file this document included, or tried to. */
  includes(path: string): boolean { return this.watched.has(path) }

  /**
   * Run the go-to-include gesture, or report that nothing here names a file.
   * In the source views that is the directive under the cursor; in the reading
   * view it is the file the content last clicked was written in.
   */
  openInclude(checking: boolean): boolean {
    if (this.mode === 'preview') {
      const origin = originAt(this.lastPreviewTarget)
      if (origin && !checking) void this.plugin.openCarve(origin)
      return origin !== null
    }
    const editor = this.editor
    const site = editor ? directiveSiteAt(editor.state.doc.toString(), editor.state.selection.main.head) : null
    if (site && !checking) this.openDirective(site.path)
    return site !== null
  }

  /**
   * A denied or missing target says so rather than doing nothing, in the same
   * words the reading view's diagnostics use for it.
   */
  private openDirective(path: string): void {
    const outcome = includeNavigation(path, this.file?.path ?? '', (target) => this.plugin.gateway.mtime(target) !== null)
    if (outcome.kind === 'open') void this.plugin.openCarve(outcome.path)
    else new Notice(outcome.message)
  }

  private drawDiagnostics(parent: HTMLElement, diagnostics: readonly IncludeDiagnostic[], suppressed: number): void {
    if (!diagnostics.length) return
    const box = parent.createDiv({ cls: 'carve-include-diagnostics', attr: { role: 'status', 'aria-live': 'polite', 'aria-label': 'Include warnings' } })
    box.createDiv({ cls: 'carve-include-diagnostics-title', text: `${diagnostics.length} include warning${diagnostics.length === 1 ? '' : 's'}` })
    const list = box.createEl('ul')
    for (const diagnostic of diagnostics) {
      const item = list.createEl('li', { cls: `carve-include-${diagnostic.rule}` })
      item.createSpan({ cls: 'carve-include-diagnostic-where', text: `${diagnostic.file ?? ''}:${diagnostic.line}:${diagnostic.column}` })
      item.createSpan({ cls: 'carve-include-diagnostic-message', text: ` ${diagnostic.message}` })
    }
    if (suppressed > 0) box.createDiv({ cls: 'carve-include-diagnostics-more', text: `${suppressed} further warning${suppressed === 1 ? '' : 's'} not shown.` })
  }

  private async resolveEmbeds(root: HTMLElement, sourcePath: string, depth: number): Promise<void> {
    for (const link of Array.from(root.querySelectorAll<HTMLAnchorElement>('a.carve-embed'))) {
      const target = link.dataset.carveEmbed
      const origin = link.getAttribute(ORIGIN_ATTRIBUTE) ?? sourcePath
      const file = target ? this.plugin.resolveCarve(target, origin) : null
      const box = createDiv(); box.addClass('carve-embedded-note')
      if (!file) box.createDiv({ cls: 'carve-embed-error', text: `Missing embed: ${target ?? ''}` })
      else if (depth >= 3) box.createDiv({ cls: 'carve-embed-error', text: `Embed depth limit: ${file.path}` })
      else {
        const title = box.createDiv({ cls: 'carve-embed-title', text: file.basename })
        title.dataset.carveTarget = target ?? ''
        title.setAttribute(ORIGIN_ATTRIBUTE, origin)
        const body = box.createDiv({ cls: 'carve-embed-body' })
        body.replaceChildren(renderedFragment(renderCarve(await this.app.vault.cachedRead(file)), sanitizeHTMLToDom))
        // The body is another file's content displayed inside this document,
        // so its relative links belong to that file, not to the open note.
        claimRenderedOrigins(body, file.path)
        decorateCallouts(body, setIcon)
        this.resolveImages(body, file.path)
        addCopyButtons(body, setIcon, (text) => navigator.clipboard.writeText(text))
        await this.resolveEmbeds(body, file.path, depth + 1)
      }
      link.replaceWith(box)
    }
  }

  private wireLinks(root: HTMLElement): void {
    root.addEventListener('pointerover', (event) => this.hoverLink(event))
    root.addEventListener('click', (event) => {
      const element = isDomInstance(event.target, Element) ? event.target : null
      this.lastPreviewTarget = element
      const anchor = element?.closest<HTMLAnchorElement>('a') ?? null
      if (!anchor) {
        // Inlined content has no link to click, so the gesture reaches the
        // file it came from instead - go to definition, from the other end.
        const origin = (event.ctrlKey || event.metaKey) ? originAt(element) : null
        if (origin) { event.preventDefault(); void this.plugin.openCarve(origin) }
        return
      }
      const href = anchor.getAttribute('href')
      if (!href || /^(?:https?:|mailto:|#)/.test(href)) return
      event.preventDefault()
      // Content pulled in from another file resolves against THAT file: an
      // included child and an embedded note both carry their own origin.
      const origin = anchor.getAttribute(ORIGIN_ATTRIBUTE)
      void this.app.workspace.openLinkText(withCrvExtension(safeDecodeURIComponent(href)), origin ?? this.file?.path ?? '', false)
    })
  }

  /** A relative image path names a vault file, not a path under the app's own URL. */
  private resolveImages(root: HTMLElement, sourcePath: string): void {
    for (const image of Array.from(root.querySelectorAll<HTMLImageElement>('img[src]'))) {
      const src = image.getAttribute('src') ?? ''
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) continue
      const origin = originAt(image) ?? sourcePath
      const decoded = safeDecodeURIComponent(src.replace(/[?#].*$/s, ''))
      const path = resolveVaultPath(decoded, origin)
      const direct = path ? this.app.vault.getAbstractFileByPath(path) : null
      const file = direct instanceof TFile ? direct : this.app.metadataCache.getFirstLinkpathDest(decoded, origin)
      if (file) image.setAttribute('src', this.app.vault.getResourcePath(file))
    }
  }

  private markUnresolved(root: HTMLElement): void {
    for (const link of Array.from(root.querySelectorAll<HTMLAnchorElement>('a.carve-wikilink'))) {
      const target = safeDecodeURIComponent(link.getAttribute('href') ?? '')
      link.addClass('internal-link')
      link.toggleClass('is-unresolved', this.plugin.resolveWiki(target, link.getAttribute(ORIGIN_ATTRIBUTE) ?? this.file?.path ?? '') === null)
    }
  }

  hoverLink(event: PointerEvent): void {
    const element = isDomInstance(event.target, Element) ? event.target : null
    const targetEl = element?.closest<HTMLElement>('a.carve-wikilink, .carve-embed-title, .carve-live-wikilink, .carve-live-image')
    if (!targetEl || !this.contentEl.contains(targetEl)) return
    if (isDomInstance(event.relatedTarget, Node) && targetEl.contains(event.relatedTarget)) return
    const raw = targetEl.dataset.carveTarget ?? targetEl.getAttribute('href') ?? ''
    const linktext = safeDecodeURIComponent(raw)
    const sourcePath = targetEl.getAttribute(ORIGIN_ATTRIBUTE) ?? this.file?.path ?? ''
    const file = this.plugin.resolveWiki(linktext, sourcePath)
    if (file?.extension === 'crv') {
      if (!(event.ctrlKey || event.metaKey)) return
      // Obsidian moves a popover into `hoverPopover` when it shows, hiding the one already there; setting it here would hide this one.
      const popover = new HoverPopover(this, targetEl, 300)
      this.hoverPending = popover
      void this.renderHover(popover, file, linktext)
    } else this.app.workspace.trigger('hover-link', { event, source: 'carve', hoverParent: this, targetEl, linktext, sourcePath })
  }

  private async renderHover(popover: HoverPopover, file: TFile, linktext: string): Promise<void> {
    const body = popover.hoverEl.createDiv({ cls: ['carve-hover-preview', 'markdown-rendered'] })
    const source = await this.app.vault.cachedRead(file)
    const expansion = await this.expand(source, file.path)
    if (this.hoverPending !== popover) return
    body.replaceChildren(renderedFragment(expansion ? expansion.html : renderCarve(source), sanitizeHTMLToDom))
    if (!expansion) claimRenderedOrigins(body, file.path)
    decorateCallouts(body, setIcon)
    this.resolveImages(body, file.path)
    addCopyButtons(body, setIcon, (text) => navigator.clipboard.writeText(text))
    await this.resolveEmbeds(body, file.path, 0)
    try { await decorateRich(body, { loadMathJax, renderMath, finishRenderMath, loadMermaid }, '', () => this.hoverPending === popover) } catch (error) { console.error('Carve: rich content', error) }
    this.markUnresolved(body)
    this.wireLinks(body)
    const heading = linktext.split('#')[1]
    if (heading) {
      const wanted = safeDecodeURIComponent(heading).toLocaleLowerCase()
      const target = Array.from(body.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')).find((item) => item.id.toLocaleLowerCase() === wanted || item.textContent?.trim().toLocaleLowerCase() === wanted)
      if (target) window.setTimeout(() => { if (this.hoverPending === popover) target.scrollIntoView({ block: 'start' }) }, 320)
    }
  }

  /** The file name above the document, editable like Markdown's inline title; Obsidian's "Show inline title" setting hides it through CSS. */
  private drawInlineTitle(parent: HTMLElement): void {
    const file = this.file
    if (!file) return
    const title = parent.createDiv({ cls: 'inline-title', text: file.basename, attr: { contenteditable: 'true', spellcheck: 'false', tabindex: '-1', role: 'textbox', 'aria-label': 'File name' } })
    title.addEventListener('keydown', (event) => {
      if (event.isComposing) return
      if (event.key === 'Enter') { event.preventDefault(); title.blur() }
      if (event.key === 'Escape') { event.preventDefault(); title.setText(file.basename); title.blur() }
    })
    title.addEventListener('blur', () => void this.renameFromTitle(title))
  }

  private async renameFromTitle(title: HTMLElement): Promise<void> {
    const file = this.file
    if (!file) return
    const name = (title.textContent ?? '').trim()
    const reset = (): void => title.setText(file.basename)
    if (!name || name === file.basename) { reset(); return }
    if (/[\\/:]/.test(name)) { new Notice('A file name cannot contain \\, / or :.'); reset(); return }
    const path = normalizePath(`${file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : ''}${name}.${file.extension}`)
    if (this.app.vault.getAbstractFileByPath(path)) { new Notice(`${path} already exists.`); reset(); return }
    try { await this.app.fileManager.renameFile(file, path) } catch (error) { new Notice(`Could not rename: ${String(error)}`); reset() }
  }

  async onRename(file: TFile): Promise<void> {
    await super.onRename(file)
    for (const title of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.carve-preview > .inline-title'))) if (activeDocument.activeElement !== title) title.setText(file.basename)
  }

  private drawInspector(parent: HTMLElement, metadata: CarveMetadata): void {
    const properties = Object.entries(metadata.properties)
    if (properties.length) {
      parent.createEl('h3', { text: 'Properties' }); const list = parent.createEl('dl')
      for (const [key, value] of properties) { list.createEl('dt', { text: key }); renderPropertyValue(list.createEl('dd'), key, value) }
    }
    if (metadata.tags.length) {
      parent.createEl('h3', { text: 'Tags' }); const tags = parent.createDiv({ cls: 'carve-tags' })
      for (const tag of metadata.tags) tags.createSpan({ cls: 'tag', text: `#${tag}` })
    }
    if (metadata.headings.length) {
      parent.createEl('h3', { text: 'Outline' }); const outline = parent.createEl('ul', { cls: 'carve-outline' })
      for (const [index, heading] of metadata.headings.entries()) outline.createEl('li', { cls: `carve-outline-level-${heading.level}` }).createEl('button', { text: heading.text }).addEventListener('click', () => this.contentEl.querySelectorAll('h1,h2,h3,h4,h5,h6')[index]?.scrollIntoView({ behavior: 'smooth' }))
    }
    const backlinks = this.file ? [...new Set([...this.plugin.index.backlinks(this.file.path), ...Object.entries(this.app.metadataCache.resolvedLinks).filter(([source, targets]) => source !== this.file?.path && targets[this.file!.path]).map(([source]) => source)])].sort() : []
    if (backlinks.length) {
      parent.createEl('h3', { text: 'Backlinks' }); const list = parent.createEl('ul', { cls: 'carve-backlinks' })
      for (const path of backlinks) list.createEl('li').createEl('button', { text: path }).addEventListener('click', () => void this.plugin.openCarve(path))
    }
  }
}

class CarveSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: CarvePlugin) { super(app, plugin) }
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { name: 'Default view', desc: 'The view a Carve note opens in. A tab that was open before keeps its own view.', control: { type: 'dropdown', key: 'defaultMode', options: VIEW_MODE_LABELS } },
      { name: 'Update Carve links when a file is renamed', control: { type: 'toggle', key: 'updateLinksOnRename' } },
      { name: 'Expand includes in the reading view', desc: 'Replace {{ path }} directives with the file they name, resolved inside this vault. Turn it off to show the directive as written.', control: { type: 'toggle', key: 'includes.enabled' } },
    ]
  }
  getControlValue(key: string): unknown {
    if (key === 'defaultMode') return this.plugin.settings.defaultMode
    if (key === 'updateLinksOnRename') return this.plugin.settings.updateLinksOnRename
    if (key === 'includes.enabled') return this.plugin.settings.includes.enabled
    return undefined
  }
  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === 'defaultMode') { if (isViewMode(value)) { this.plugin.settings.defaultMode = value; await this.plugin.saveSettings() } return }
    if (typeof value !== 'boolean') return
    if (key === 'updateLinksOnRename') this.plugin.settings.updateLinksOnRename = value
    else if (key === 'includes.enabled') this.plugin.settings.includes.enabled = value
    else return
    await this.plugin.saveSettings()
  }
  display(): void {
    this.containerEl.empty()
    new Setting(this.containerEl)
      .setName('Default view')
      .setDesc('The view a Carve note opens in. A tab that was open before keeps its own view.')
      .addDropdown((dropdown) => dropdown.addOptions(VIEW_MODE_LABELS).setValue(this.plugin.settings.defaultMode).onChange(async (value) => {
        if (!isViewMode(value)) return
        this.plugin.settings.defaultMode = value
        await this.plugin.saveSettings()
      }))
    new Setting(this.containerEl)
      .setName('Update Carve links when a file is renamed')
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.updateLinksOnRename).onChange(async (value) => {
        this.plugin.settings.updateLinksOnRename = value
        await this.plugin.saveSettings()
      }))
    new Setting(this.containerEl).setName('Review author name').setDesc('Written as author on suggestions, comments, and replies. Leave empty to write no author or time.').addText((text) => text.setValue(this.plugin.settings.reviewAuthorName).onChange(async (value) => { this.plugin.settings.reviewAuthorName = value; await this.plugin.saveSettings() }))
    new Setting(this.containerEl)
      .setName('Expand includes in the reading view')
      .setDesc('Replace {{ path }} directives with the file they name, resolved inside this vault. Turn it off to show the directive as written.')
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.includes.enabled).onChange(async (value) => {
        this.plugin.settings.includes.enabled = value
        await this.plugin.saveSettings()
      }))
  }
}

export default class CarvePlugin extends Plugin {
  // Renames are handled one at a time: a scan sees the links the previous one wrote.
  private renameQueue: Promise<void> = Promise.resolve()
  index = new CarveIndex(this.app)
  settings: CarveSettings = { defaultMode: DEFAULT_SETTINGS.defaultMode, updateLinksOnRename: DEFAULT_SETTINGS.updateLinksOnRename, reviewAuthorName: '', includes: { ...DEFAULT_SETTINGS.includes } }
  includeCache = new IncludeCache()
  private prismLoad: Promise<Prism | null> | null = null
  private statusItem: HTMLElement | null = null
  private statusTimer: number | null = null
  private statusIssues: Diagnostic[] = []
  private statusSource = ''
  private parsedSource: string | null = null
  private parsedIssues: Diagnostic[] = []
  /** Obsidian's own Prism with the Carve grammar added; null when it cannot load, so code stays plain. */
  prism(): Promise<Prism | null> {
    this.prismLoad ??= loadPrism().then((prism: Prism) => withCarveGrammar(prism)).catch(() => null)
    return this.prismLoad
  }
  /**
   * Include targets are read through the vault, never through `node:fs`, so
   * the containment root is the vault and the process working directory is
   * unreachable rather than merely refused.
   */
  gateway: VaultGateway = {
    mtime: (path) => {
      const file = this.app.vault.getAbstractFileByPath(normalizePath(path))
      return file instanceof TFile ? file.stat.mtime : null
    },
    read: (path) => {
      const file = this.app.vault.getAbstractFileByPath(normalizePath(path))
      if (!(file instanceof TFile)) throw new Error(`No such file: ${path}`)
      return this.app.vault.cachedRead(file)
    },
  }

  /** True when anything - file or folder - already occupies this vault path. */
  exists(path: string): boolean { return this.app.vault.getAbstractFileByPath(normalizePath(path)) !== null }

  /** Create a vault folder, treating one that is already there as success. */
  async makeFolder(path: string): Promise<void> {
    if (this.exists(path)) return
    try { await this.app.vault.createFolder(normalizePath(path)) } catch { if (!this.exists(path)) throw new Error(`Could not create folder: ${path}`) }
  }

  async onload(): Promise<void> {
    await this.loadSettings()
    this.registerHoverLinkSource('carve', { display: 'Carve', defaultMod: true })
    this.statusItem = this.addStatusBarItem()
    this.statusItem.hide()
    this.statusItem.addEventListener('click', () => this.showIssues())
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => { this.scheduleStatus(); this.refreshReview() }))
    this.addSettingTab(new CarveSettingTab(this.app, this))
    this.registerView(CARVE_REVIEW_TYPE, (leaf) => new CarveReviewView(leaf, this))
    this.registerView(CARVE_VIEW_TYPE, (leaf) => new CarveView(leaf, this)); this.registerExtensions(['crv'], CARVE_VIEW_TYPE); await this.index.start()
    this.registerEvent(this.app.vault.on('modify', (file: TAbstractFile) => this.invalidate(file.path)))
    this.registerEvent(this.app.vault.on('create', (file: TAbstractFile) => { this.invalidate(file.path); this.refreshLinks() }))
    // A click on an unresolved [[Note.crv]] in a Markdown note makes Obsidian create `Note.crv.md`; it becomes the Carve note the link named.
    this.app.workspace.onLayoutReady(() => this.registerEvent(this.app.vault.on('create', (file: TAbstractFile) => { if (file instanceof TFile && /\.crv\.md$/i.test(file.path) && file.stat.size === 0) void this.claimCrvMd(file) })))
    this.registerEvent(this.app.vault.on('delete', (file: TAbstractFile) => { this.invalidate(file.path); this.refreshLinks() }))
    this.registerEvent(this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => { this.invalidate(oldPath); this.invalidate(file.path); this.refreshLinks(); if (file instanceof TFile && this.settings.updateLinksOnRename) { const newPath = file.path; this.renameQueue = this.renameQueue.then(() => this.updateRenamedLinks(oldPath, newPath)).catch((error: unknown) => console.error('Carve: updating links after a rename failed', error)) } }))
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => { if (file instanceof TFolder) menu.addItem((item) => item.setTitle('New Carve note').setIcon('file-plus').onClick(() => void this.createCarveNote(file))) }))
    this.registerReviewCommands()
    this.addCommand({ id: 'new-note', name: 'Create new note', callback: () => { const parent = this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? ''); void this.createCarveNote(parent) } })
    for (const [id, name, mode] of [['reading-view', 'Open reading view', 'preview'], ['source-view', 'Open source view', 'source'], ['split-view', 'Open live split view', 'split'], ['visual-view', 'Open experimental visual editor', 'visual']] as const) this.addCommand({ id, name, checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view) return false; if (!checking) view.setMode(mode); return true } })
    this.addCommand({ id: 'show-parse-issues', name: 'Show parse issues', checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view || (view.getMode() !== 'source' && view.getMode() !== 'split')) return false; return checking || view.showParseIssues() } })
    this.addCommand({ id: 'open-include', name: 'Open the included file', checkCallback: (checking) => this.app.workspace.getActiveViewOfType(CarveView)?.openInclude(checking) ?? false })
    this.addCommand({ id: 'search', name: 'Search files, headings, and tags', callback: () => new CarveSearchModal(this).open() })
    for (const [id, name, run] of [
      ['copy-flattened', 'Copy as a single document', (view: CarveView) => view.copyFlattened()],
      ['export-flattened', 'Export as a self-contained Carve file', (view: CarveView) => view.exportFlattened()],
      ['export-bundle', 'Export a bundle with every included file', (view: CarveView) => view.exportBundle()],
      ['copy-html', 'Copy as HTML', (view: CarveView) => view.copyHtml()],
      ['export-html', 'Export as HTML file', (view: CarveView) => view.exportHtml()],
    ] as const) this.addCommand({ id, name, checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view?.file) return false; if (!checking) void run(view); return true } })
    if (!Platform.isMobile) this.addCommand({ id: 'print', name: 'Print or save as PDF', checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view?.file) return false; if (!checking) void view.printHtml(); return true } })
    this.scheduleStatus()
  }
  onunload(): void { if (this.statusTimer !== null) window.clearTimeout(this.statusTimer); this.index.stop(); this.includeCache.clear() }

  scheduleStatus(): void {
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer)
    // A full parse costs about 90 ms per MB, so a big note waits for a longer pause in typing.
    const size = this.app.workspace.getActiveViewOfType(CarveView)?.getViewData().length ?? 0
    this.statusTimer = window.setTimeout(() => { this.statusTimer = null; this.refreshStatus() }, sourceLintDelay(size))
  }

  parseIssues(source: string): Diagnostic[] {
    if (source !== this.parsedSource) {
      this.parsedSource = source
      this.parsedIssues = parseWithDiagnostics(source).diagnostics.filter((entry) => entry.channel === 'parse' && !entry.code.startsWith('include-'))
    }
    return this.parsedIssues
  }

  private refreshStatus(): void {
    const view = this.app.workspace.getActiveViewOfType(CarveView)
    const source = view?.file ? view.getViewData() : ''
    if (source !== this.statusSource) { this.statusSource = source; this.statusIssues = view?.file ? view.parseIssues() : [] }
    if (this.statusIssues.length) { this.statusItem?.setText(`${this.statusIssues.length} Carve issue${this.statusIssues.length === 1 ? '' : 's'}`); this.statusItem?.show() }
    else this.statusItem?.hide()
    view?.setIssues(this.statusIssues)
  }

  showIssues(): void { showIssueNotice(this.statusIssues) }

  async loadSettings(): Promise<void> {
    const stored = (await this.loadData()) as Partial<CarveSettings> | null
    this.settings = { defaultMode: isViewMode(stored?.defaultMode) ? stored.defaultMode : DEFAULT_SETTINGS.defaultMode, updateLinksOnRename: stored?.updateLinksOnRename ?? DEFAULT_SETTINGS.updateLinksOnRename, reviewAuthorName: stored?.reviewAuthorName ?? '', includes: { ...DEFAULT_SETTINGS.includes, ...(stored?.includes ?? {}) } }
  }

  private reviewTimer: number | null = null
  /** `now` after a review edit: cards must not keep offsets from before the edit. */
  refreshReview(now = false): void {
    if (this.reviewTimer !== null) window.clearTimeout(this.reviewTimer)
    const run = () => { this.reviewTimer = null; for (const leaf of this.app.workspace.getLeavesOfType(CARVE_REVIEW_TYPE)) if (leaf.view instanceof CarveReviewView) leaf.view.refresh() }
    if (now) run(); else this.reviewTimer = window.setTimeout(run, 300)
  }
  private reviewView(): CarveView | null { return this.app.workspace.getActiveViewOfType(CarveView) }
  async openReviewPanel(): Promise<void> {
    let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(CARVE_REVIEW_TYPE)[0] ?? null
    if (!leaf) { leaf = this.app.workspace.getRightLeaf(false); await leaf?.setViewState({ type: CARVE_REVIEW_TYPE, active: false }) }
    if (leaf) await this.app.workspace.revealLeaf(leaf)
    this.refreshReview()
  }
  private registerReviewCommands(): void {
    this.addCommand({ id: 'open-review-panel', name: 'Open review panel', callback: () => void this.openReviewPanel() })
    for (const [id, name, action] of [['accept-change', 'Accept change at cursor', 'accept'], ['reject-change', 'Reject change at cursor', 'reject']] as const) this.addCommand({ id, name, checkCallback: (checking) => {
      const view = this.reviewView(), position = view?.reviewSelection(); if (!view?.file || !position) return false
      const item = changeAt(collectReviewItems(view.getViewData()), position.head)
      if (!item) return false; if (!checking) view.applyReview([reviewEdit(item, action)]); return true
    } })
    for (const [id, name, direction] of [['next-change', 'Next change', 1], ['previous-change', 'Previous change', -1]] as const) this.addCommand({ id, name, checkCallback: (checking) => {
      const view = this.reviewView(), position = view?.reviewSelection(); if (!view?.file || !position) return false
      const items = collectReviewItems(view.getViewData()).filter((item) => item.kind !== 'comment'); const target = direction > 0 ? items.find((item) => item.from >= position.to && item.from > position.from) : [...items].reverse().find((item) => item.to <= position.from && item.from < position.from)
      if (!target) return false; if (!checking) view.selectReview(target.from, target.markTo); return true
    } })
    for (const [id, name, action] of [['accept-all-changes', 'Accept all changes', 'accept'], ['reject-all-changes', 'Reject all changes', 'reject']] as const) this.addCommand({ id, name, checkCallback: (checking) => {
      const view = this.reviewView(); if (!view?.file || !view.reviewSelection()) return false
      const items = collectReviewItems(view.getViewData()).filter((item) => item.kind !== 'comment'); if (!items.length) return false
      if (!checking) new ReviewConfirmModal(this.app, `${name} (${items.length})?`, () => view.applyReview(reviewAllSource(view.getViewData(), action))).open(); return true
    } })
    for (const [kind, name] of [['delete', 'Suggest deletion'], ['replace', 'Suggest replacement'], ['insert', 'Suggest insertion'], ['comment', 'Add comment']] as const) this.addCommand({ id: `suggest-${kind}`, name, checkCallback: (checking) => {
      const view = this.reviewView(), selection = view?.reviewSelection(); if (!view?.file || !selection || ((kind === 'delete' || kind === 'replace') && selection.from === selection.to)) return false
      if (!checking) { const result = suggest(kind, view.getViewData(), selection.from, selection.to, this.settings.reviewAuthorName); if (result instanceof Error) { new Notice(result.message); return true } view.applyReview([result.edit], { anchor: result.anchor, head: result.head }); view.focusSource() } return true
    } })
  }
  async saveSettings(): Promise<void> {
    await this.saveData(this.settings)
    this.includeCache.clear()
    for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) { const view = leaf.view; if (view instanceof CarveView) view.redraw() }
  }

  /**
   * Re-render every reading view that included this path, or tried to: a
   * target that was missing is watched exactly so that creating it lands.
   */
  private invalidate(path: string): void {
    this.includeCache.invalidate(path)
    for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) {
      const view = leaf.view
      if (view instanceof CarveView && view.includes(path)) view.redraw()
    }
  }
  private async createCarveNote(parent: TFolder): Promise<void> {
    let number = 0
    let path: string
    do { path = normalizePath(`${parent.path}/${number ? `Untitled ${number}` : 'Untitled'}.crv`); number++ } while (this.exists(path))
    const file = await this.app.vault.create(path, '')
    const leaf = this.app.workspace.getLeaf(false)
    await leaf.setViewState({ type: CARVE_VIEW_TYPE, state: { file: file.path, mode: 'source' }, active: true })
    if (leaf.view instanceof CarveView) leaf.view.focusSource()
  }

  private async updateRenamedLinks(oldPath: string, newPath: string): Promise<void> {
    const files = this.app.vault.getFiles()
    // Mirrors resolveCarve, but a basename shared by two files resolves to nothing.
    const resolver = (present: string | null, absent: string | null) => (target: string, sourcePath: string): string | null => {
      const wanted = withCrvExtension(safeDecodeURIComponent(target))
      for (const candidate of linkCandidates(wanted, sourcePath)) {
        if (candidate === present) return present
        if (candidate !== absent && this.app.vault.getAbstractFileByPath(candidate) instanceof TFile) return candidate
      }
      if (wanted.startsWith('/')) return null
      const basename = wanted.split('/').at(-1)?.toLowerCase()
      const paths = new Set([...(present ? [present] : []), ...files.map((file) => file.path).filter((path) => path !== absent)])
      const found = [...paths].filter((path) => path.toLowerCase().endsWith('.crv') && path.split('/').at(-1)!.toLowerCase() === basename)
      return found.length === 1 ? found[0] : null
    }
    const beforeAt = resolver(oldPath, newPath)
    // Inside the renamed note a link meant what it meant from the note's old folder.
    const before = (target: string, sourcePath: string): string | null => beforeAt(target, sourcePath === newPath ? oldPath : sourcePath)
    // The renamed file counts as present even if a later rename already moved it on.
    const after = resolver(newPath, oldPath)
    const edits = (source: string, path: string): LinkEdit[] => renamedLinkEdits(source, wikilinkMatches(source), path, oldPath, newPath, before, after)
    const rewrite = (source: string, path: string): string => applyLinkEdits(source, edits(source, path))
    let count = 0
    const open = new Map<string, CarveView[]>()
    for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) if (leaf.view instanceof CarveView && leaf.view.file) open.set(leaf.view.file.path, [...(open.get(leaf.view.file.path) ?? []), leaf.view])
    for (const file of files.filter((entry) => entry.extension === 'crv')) {
      // An open note may hold unsaved edits, so its buffer is rewritten instead of the file.
      const views = open.get(file.path)
      const cached = await this.app.vault.cachedRead(file)
      if (views) {
        // One view is rewritten and saved, the one holding unsaved edits if any: Obsidian carries that save to the file's other views.
        const view = views.find((candidate) => candidate.getViewData() !== cached) ?? views[0]
        if (view.rewriteSource((source) => edits(source, file.path))) { count++; await view.save() }
        continue
      }
      // `process` saves even an unchanged note, so untouched notes are never handed to it.
      if (!cached.includes('[[') || rewrite(cached, file.path) === cached) continue
      let changed = false
      // Rewritten from the content `process` hands over, so an edit since the read is kept.
      await this.app.vault.process(file, (source) => {
        const rewritten = rewrite(source, file.path)
        changed = rewritten !== source
        return rewritten
      })
      if (changed) count++
    }
    if (count) new Notice(`Updated links in ${count} Carve note${count === 1 ? '' : 's'}`)
  }

  private async claimCrvMd(file: TFile): Promise<void> {
    const target = file.path.slice(0, -'.md'.length)
    // A link click opens the note it creates; an empty Note.crv.md that nobody opens (a sync, a script) is left alone.
    const opened = await new Promise<boolean>((resolve) => {
      const done = (value: boolean): void => { this.app.workspace.offref(ref); window.clearTimeout(timer); resolve(value) }
      const ref = this.app.workspace.on('file-open', (shown) => { if (shown === file) done(true) })
      const timer = window.setTimeout(() => done(false), 1000)
    })
    if (!opened || this.app.vault.getAbstractFileByPath(file.path) !== file || this.app.vault.getAbstractFileByPath(target)) return
    const leaves = this.app.workspace.getLeavesOfType('markdown').filter((leaf) => leaf.view instanceof TextFileView && leaf.view.file === file)
    try { await this.app.vault.rename(file, target) } catch (error) { console.error('Carve: could not rename', file.path, error); return }
    for (const leaf of leaves) await leaf.setViewState({ type: CARVE_VIEW_TYPE, state: { file: target, mode: 'source' }, active: true })
  }



  /** A file appeared, vanished or moved, so links to it may have changed state. */
  private refreshLinks(): void { for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) if (leaf.view instanceof CarveView) leaf.view.refreshLinks() }
  resolveWiki(target: string, sourcePath: string): TFile | null {
    const clean = safeDecodeURIComponent(target.split('#', 1)[0] ?? '')
    return /\.[a-z0-9]+$/i.test(clean) && !/\.crv$/i.test(clean) ? this.app.metadataCache.getFirstLinkpathDest(clean, sourcePath) : this.resolveCarve(clean, sourcePath)
  }
  async openCarve(path: string): Promise<void> { const file = this.app.vault.getAbstractFileByPath(normalizePath(path)); if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file) }
  resolveCarve(target: string, sourcePath: string): TFile | null {
    const clean = safeDecodeURIComponent(target.split('#', 1)[0] ?? ''); const wanted = withCrvExtension(clean)
    for (const candidate of linkCandidates(wanted, sourcePath)) { const file = this.app.vault.getAbstractFileByPath(candidate); if (file instanceof TFile) return file }
    if (wanted.startsWith('/')) return null
    const basename = wanted.split('/').at(-1)?.toLocaleLowerCase()
    // Only a basename one Carve file has: picking among several would depend on vault order.
    const matches = this.app.vault.getFiles().filter((file) => file.extension === 'crv' && file.name.toLocaleLowerCase() === basename)
    return matches.length === 1 ? matches[0] : null
  }
}

/** Paths a link target may name: next to the linking note, then from the vault root; a leading `/` means the root only. */
function linkCandidates(wanted: string, sourcePath: string): string[] {
  if (wanted.startsWith('/')) return [normalizePath(wanted)]
  const parent = sourcePath.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/')) : ''
  return [normalizePath(`${parent}/${wanted}`), normalizePath(wanted)]
}

function showIssueNotice(issues: readonly Diagnostic[]): void { if (issues.length) new Notice(issues.map((entry) => entry.message).join('\n'), 10000) }
class ReviewConfirmModal extends Modal {
  constructor(app: App, private message: string, private confirm: () => void) { super(app) }
  onOpen(): void { this.contentEl.createEl('p', { text: this.message }); const button = this.contentEl.createEl('button', { text: 'Confirm', cls: 'mod-warning' }); button.addEventListener('click', () => { this.confirm(); this.close() }); const cancel = this.contentEl.createEl('button', { text: 'Cancel' }); cancel.addEventListener('click', () => this.close()) }
}

const REVIEW_LABELS: Record<ReviewItem['kind'], string> = { insert: 'Insertion', delete: 'Deletion', replace: 'Replacement', comment: 'Comment' }

class CarveReviewView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private plugin: CarvePlugin) { super(leaf) }
  getViewType(): string { return CARVE_REVIEW_TYPE }
  getDisplayText(): string { return 'Carve review' }
  getIcon(): string { return 'message-square' }
  async onOpen(): Promise<void> { this.refresh() }
  private rendered = ''
  private bound: CarveView | null = null
  refresh(): void {
    // The most recent main-area leaf, so focusing the panel keeps its note and a Markdown file clears it.
    const recent = this.app.workspace.getMostRecentLeaf()?.view
    const view = recent instanceof CarveView && recent.file ? recent : null
    // Focusing the panel changes the active leaf; redrawing then would drop an open reply.
    const key = view?.file ? `${view.file.path}\n${view.getReviewMode()}\n${view.getViewData()}` : ''
    if (key === this.rendered && view === this.bound && this.contentEl.hasChildNodes()) return
    this.rendered = key; this.bound = view
    const root = this.contentEl; root.empty(); root.addClass('carve-review')
    if (!view?.file) { root.createEl('p', { text: 'Open a Carve note to review its changes.' }); return }
    if (view.getReviewMode() === 'visual') root.createEl('p', { text: 'Switch to Source or Live split to review changes.' })
    const items = collectReviewItems(view.getViewData())
    if (!items.length) { root.createEl('p', { text: 'No changes or comments in this note.' }); return }
    for (const item of items) this.card(root, view, item)
  }
  private card(root: HTMLElement, view: CarveView, item: ReviewItem): void {
    const card = root.createDiv({ cls: ['carve-review-card', `is-${item.kind}`] })
    card.createDiv({ cls: 'carve-review-kind', text: REVIEW_LABELS[item.kind] })
    if (item.anchor !== undefined) card.createEl('pre', { cls: 'carve-review-anchor', text: item.anchor })
    if (item.old !== undefined) card.createEl('pre', { cls: 'carve-review-old', text: item.old })
    if (item.new !== undefined) card.createEl('pre', { cls: item.kind === 'comment' ? 'carve-review-note' : 'carve-review-new', text: item.new })
    const who = (meta: { author?: string; datetime?: string }) => [meta.author, meta.datetime].filter(Boolean).join(' · ')
    if (item.deleted) { card.createEl('small', { text: `Deleted: ${who(item.deleted)}` }); card.createEl('small', { text: `Inserted: ${who(item)}` }) }
    else if (item.author || item.datetime) card.createEl('small', { text: who(item) })
    for (const reply of item.replies) {
      const line = card.createDiv({ cls: 'carve-review-reply' })
      if (reply.author) line.createEl('strong', { text: `${reply.author}: ` })
      line.appendText(reply.text)
    }
    card.addEventListener('click', () => { if (view.getReviewMode() === 'source' || view.getReviewMode() === 'split') view.selectReview(item.from, item.markTo) })
    if (view.getReviewMode() === 'visual') return
    const actions = card.createDiv({ cls: 'carve-review-actions' })
    const button = (label: string, run: () => void, cls?: string): HTMLButtonElement => { const el = actions.createEl('button', { text: label, cls }); el.addEventListener('click', (event) => { event.stopPropagation(); run() }); return el }
    if (item.kind === 'comment') button('Resolve', () => view.applyReview([reviewEdit(item, 'resolve')]), 'mod-cta')
    else { button('Accept', () => view.applyReview([reviewEdit(item, 'accept')]), 'mod-cta'); button('Reject', () => view.applyReview([reviewEdit(item, 'reject')])) }
    const reply = button('Reply', () => {
      reply.disabled = true
      const form = card.createDiv({ cls: 'carve-review-form' })
      form.addEventListener('click', (event) => event.stopPropagation())
      const box = form.createEl('textarea', { attr: { 'aria-label': 'Reply', rows: '3' } })
      const error = form.createEl('p', { cls: 'carve-review-error' })
      const row = form.createDiv({ cls: 'carve-review-actions' })
      row.createEl('button', { text: 'Save', cls: 'mod-cta' }).addEventListener('click', () => { const edit = replyEdit(item, box.value.trim(), this.plugin.settings.reviewAuthorName); if (edit instanceof Error) error.setText(edit.message); else view.applyReview([edit]) })
      row.createEl('button', { text: 'Cancel' }).addEventListener('click', () => { form.remove(); reply.disabled = false })
      box.focus()
    })
  }
}
