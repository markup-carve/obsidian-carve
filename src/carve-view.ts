import { CARVE_PRESENT_VIEW_TYPE, CarvePresentView } from './present-view'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { forEachDiagnostic, linter, openLintPanel } from '@codemirror/lint'
import { parse, type Diagnostic } from '@markup-carve/carve'
import { FuzzySuggestModal, HoverPopover, Menu, Modal, Notice, Platform, TFile, TextFileView, WorkspaceLeaf, setIcon, sanitizeHTMLToDom, finishRenderMath, loadMathJax, loadMermaid, normalizePath, prepareFuzzySearch, renderMath, type App, type HoverParent } from 'obsidian'
import { blocksFromDocument, extractMetadata, frontmatterOf, headingByText, headingsFromDocument, straightQuotes, withCrvExtension, type CarveHeading, type CarveMetadata } from './metadata'
import { NOTE_ATTRIBUTE, ORIGIN_ATTRIBUTE, claimRenderedOrigins, originAt, previewExtensions, renderCarve, safeDecodeURIComponent } from './render'
import { embedFragment, renderCarveSection } from './embed-section'
import { refreshQueries, renderQueries } from './query'
import type { IndexChange } from './indexer'
import { citationChoices, citeContext, documentCitationKeys } from './citations'
import { directiveSiteAt, includeNavigation } from './include-navigation'
import { includeLimitMessage, renderCarveWithIncludes, resolveVaultPath, type IncludeDiagnostic } from './includes'
import { carveClipboardPaste, carveClipboardPayload, writeCarveClipboard } from './clipboard'
import { flattenDocument, flattenSummary, flattenedPath, type FlattenResult } from './flatten'
import { bundleEntryPath, bundleManifest, bundlePath, bundleSummary, foldersFor, planBundle } from './bundle'
import { carveHighlighting, type TokenizingPrism } from './syntax'
import { createCarveLivePreview, refreshWikiLinks } from './live-preview'
import { clickedTaskEdit, TASK_LINE_ATTRIBUTE, TASK_OFFSET_ATTRIBUTE } from './task-preview'
import { highlightCodeBlocks } from './highlight'
import { carveEditorCommands, createLink, editTable, embedEdit, imageEdit, includeEdit, insertFootnote, insertHorizontalRule, insertSimpleTable, setHeading, setLinePrefix, toggleCode, toggleComment, toggleEmphasis, toggleHighlight, toggleStrike, toggleStrong, toggleSubscript, toggleSuperscript, wrapCallout, wrapCodeBlock } from './editor-commands'
import { previewHoldUpdate } from './preview-hold'
import { addCopyButtons, decorateRich, decorateCallouts, decorateSwitchers, staticSwitchers, copyContainers, withoutTicks } from './reading-decorate'
import { applyLinkEdits, type LinkEdit } from './rename-links'
import { wikiCandidates, wikiContext, wikiInsertion, linkFragmentContext, linkFragmentInsertion } from './wiki-completion'
import { blockLink, blockLinkEdit } from './block-links'
import { isDomInstance, renderedFragment } from './dom-html'
import { sourceLintDelay, sourceLintDiagnostics } from './source-lint'
import { formatCarve, lineChanges } from './format'
import { imageSourceForPath, pastedImageExtension, pastedImageName } from './source-images'
import { pasteRanges, startPasteRange, stopPasteRange } from './source-paste-range'
import { runSourceFold, sourceFolding } from './source-fold'
import { sourceEditorSetup } from './source-setup'
import { EMBED_BODY, footnoteBody } from './footnote-hover'
import { blockForLine, lineForClick, revealInPreview } from './split-sync'
import { editorConfig } from './editor-config'
import { vim } from '@replit/codemirror-vim'
import { buildHtmlDocument, encodePathHref, freeHtmlPath, inlineExportImages, relativeHref, separateEmbedIds, stripExportArtifacts } from './export-html'
import { exportMarkdown as convertMarkdown, type MarkdownResult } from './markdown-export'

import { type ReviewEdit } from './review'
import { mountVisualEditor } from './visual-view'
import { drawDiagnostics, drawInspector } from './view-helpers'
import { fragmentTarget, headingElement, linkHeadingsById, pageElement, pageHeadings, scrollToElement } from './page-headings'
import { INTERNAL_SOURCE_DRAG, explorerDropPaths, explorerDropTarget, explorerDropWiki, includePathForWikiTarget, wikiDropSource } from './wiki-convert'
import { clampSelection, readPosition, type CarvePosition } from './navigation-state'

import type CarvePlugin from './main.js'
import { showIssueNotice } from './view-helpers.js'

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
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'avif'])

class FilePicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private files: TFile[], private choose: (file: TFile) => void) { super(app) }
  getItems(): TFile[] { return this.files }
  getItemText(file: TFile): string { return file.path }
  onChooseItem(file: TFile): void { this.choose(file) }
}

class MarkdownConfirmModal extends Modal {
  private answer: (confirmed: boolean) => void

  constructor(app: App, title: string, lines: string[], answer: (confirmed: boolean) => void) {
    super(app)
    this.answer = answer
    this.titleEl.setText(title)
    if (lines.length) {
      const list = this.contentEl.createEl('ul')
      for (const line of lines) list.createEl('li', { text: line })
    }
    const buttons = this.contentEl.createDiv()
    buttons.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.close())
    buttons.createEl('button', { text: 'Continue', cls: 'mod-cta' }).addEventListener('click', () => { this.answer(true); this.close() })
  }

  onClose(): void { this.answer(false) }
}

function confirmMarkdown(app: App, title: string, lines: string[] = []): Promise<boolean> {
  return new Promise((resolve) => new MarkdownConfirmModal(app, title, lines, resolve).open())
}

export const CARVE_VIEW_TYPE = 'carve-view'
export type CarveViewMode = 'preview' | 'source' | 'split' | 'visual'

export class CarveView extends TextFileView implements HoverParent {
  hoverPopover: HoverPopover | null = null
  private issueAction: HTMLElement | null = null
  private issues: Diagnostic[] = []
  private hoverPending: HoverPopover | null = null
  private mode: CarveViewMode = 'preview'
  source = ''
  private editor: EditorView | null = null
  private pasteSerial = 0
  private renderSerial = 0
  saveTimer: number | null = null
  private resolveTimer: number | null = null
  private inspectorMetadata: CarveMetadata | null = null
  /** The article on screen and its HTML without ticks. `ticked`: a task was ticked there, so redraws keep its open blocks and tabs as long as only ticks differ. */
  private shown: { article: HTMLElement; html: string; ticked: boolean } | null = null
  visualOriginal = ''
  visualCleanup: (() => void) | null = null
  private watched = new Set<string>()
  private splitPreview: HTMLElement | null = null
  private savedPosition: CarvePosition | null = null
  private pendingPosition: CarvePosition | null = null
  private pendingSubpath: string | null = null
  private restoringState = false
  private loads = 0
  private previewReady = false
  private positionTimer: number | null = null
  /** Zero-based cursor line whose bare list marker holds back the split preview. */
  private heldLine: number | null = null
  /** Where the reader last clicked in the reading view, for the include gesture. */
  private lastPreviewTarget: Element | null = null

  constructor(leaf: WorkspaceLeaf, public plugin: CarvePlugin) { super(leaf); this.navigation = true; this.mode = plugin.settings.defaultMode }
  getViewType(): string { return CARVE_VIEW_TYPE }
  getDisplayText(): string { return this.file?.basename ?? 'Carve' }
  getIcon(): string { return 'file-text' }

  async onOpen(): Promise<void> {
    // EditableFileView.onOpen makes the header title editable, so a rename works there as in Markdown.
    await super.onOpen()
    // A phone header has room for the title and one toggle, as in Obsidian's own Markdown view; the other modes move to the view menu.
    if (Platform.isPhone) { this.modeAction = this.addAction('pencil', 'Edit', () => this.setMode(this.mode === 'preview' ? this.editMode : 'preview')); this.syncModeAction() }
    else {
      this.addAction('book-open', 'Reading view', () => this.setMode('preview'))
      this.addAction('pencil', 'Source view', () => this.setMode('source'))
      this.addAction('columns-2', 'Live split view', () => this.setMode('split'))
      this.addAction('paintbrush', 'Experimental visual editor', () => this.setMode('visual'))
    }
    // Obsidian mobile hides the status bar, so the parse issue count moves into the view header there.
    if (Platform.isMobile) { this.issueAction = this.addAction('alert-triangle', 'Carve issues', () => showIssueNotice(this.issues)); this.issueAction.hide() }
    // Index writes include this view's own debounced saves. Redrawing an active
    // editor here would destroy its selection and browser undo history.
    this.registerEvent(this.plugin.index.on('changed', (change: IndexChange) => { if (this.mode === 'preview') this.redraw(); else if (this.mode === 'split' && this.splitPreview) this.refreshSplitQueries(this.splitPreview, change) }))
    // A redraw skipped while a property was being typed runs once the inspector loses focus.
    this.registerDomEvent(this.contentEl, 'focusout', () => window.setTimeout(() => { if (this.pendingRedraw && !this.editingInspector()) { this.pendingRedraw = false; this.redraw() } }, 0))
    this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => { if (leaf !== this.leaf) this.releaseHeldRender() }))
    this.registerEvent(this.app.metadataCache.on('resolved', () => { if (this.mode !== 'visual') { if (this.resolveTimer !== null) window.clearTimeout(this.resolveTimer); this.resolveTimer = window.setTimeout(() => { this.resolveTimer = null; this.refreshLinks() }, 120) } }))
  }

  async onClose(): Promise<void> { if (this.resolveTimer !== null) window.clearTimeout(this.resolveTimer); if (this.positionTimer !== null) window.clearTimeout(this.positionTimer); this.hoverPopover?.unload(); this.destroyEditor() }
  // The mode is part of getState(), so the layout is saved for it to survive a restart.
  setMode(mode: CarveViewMode): void { if (mode !== this.mode) { this.pendingPosition = this.position(); this.mode = mode; this.releasePage(); this.syncModeAction(); this.app.workspace.requestSaveLayout(); void this.draw().then(() => this.plugin.refreshWordCount()); this.plugin.refreshReview() } }

  private modeAction: HTMLElement | null = null
  /** The editing mode the phone toggle returns to from reading. */
  private editMode: CarveViewMode = 'source'

  private syncModeAction(): void {
    if (this.mode !== 'preview') this.editMode = this.mode
    if (!this.modeAction) return
    const reading = this.mode === 'preview'
    setIcon(this.modeAction, reading ? 'pencil' : 'book-open')
    this.modeAction.setAttribute('aria-label', reading ? 'Edit' : 'Reading view')
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    if (!Platform.isPhone) return
    const modes: [CarveViewMode, string, string][] = [['preview', 'Reading view', 'book-open'], ['source', 'Source view', 'pencil'], ['split', 'Live split view', 'columns-2'], ['visual', 'Experimental visual editor', 'paintbrush']]
    for (const [mode, title, icon] of modes) menu.addItem((item) => item.setSection('view').setTitle(title).setIcon(icon).setChecked(this.mode === mode).onClick(() => this.setMode(mode)))
  }
  /**
   * Re-render without touching an open editor's selection or undo history.
   * In split mode only the preview pane is redrawn, because `draw()` destroys
   * and rebuilds the editor.
   */
  /** The note each rendered embed shows. */
  private embedPaths = new WeakMap<Element, string>()
  /**
   * Query results refresh in place, unless the change can alter an embed: its
   * note changed, or notes were added, removed or moved, so it may resolve elsewhere.
   */
  private refreshSplitQueries(preview: HTMLElement, change: IndexChange): void {
    const embeds = Array.from(preview.querySelectorAll('.carve-embedded-note'))
    const changed = embeds.length > 0 && (change === undefined || change.structural || embeds.some((box) => this.embedPaths.get(box) === change.path))
    if (changed) this.redraw()
    else refreshQueries(preview, () => this.plugin.index.all())
  }
  redraw(): void {
    if (this.editingInspector()) { this.pendingRedraw = true; return }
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
    if (aside && this.inspectorMetadata) { if (this.editingInspector()) this.pendingRedraw = true; else { aside.empty(); this.drawInspector(aside, this.inspectorMetadata) } }
  }
  /** A property being typed lives only in its input until committed, so a redraw then would drop it. */
  private pendingRedraw = false
  /** After a committed property edit: a held split preview would otherwise keep controls bound to the old keys. */
  redrawInspector(): void { const aside = this.contentEl.querySelector<HTMLElement>('.carve-inspector'); if (aside && this.inspectorMetadata) { aside.empty(); this.drawInspector(aside, this.inspectorMetadata) } }
  private editingInspector(): boolean { return this.contentEl.querySelector('.carve-inspector')?.contains(activeDocument.activeElement) ?? false }
  getMode(): CarveViewMode { return this.mode }
  runSourceCommand(command: (view: EditorView) => boolean): boolean {
    return this.editor !== null && (this.mode === 'source' || this.mode === 'split') ? command(this.editor) : false
  }
  pickSourceFile(kind: 'image' | 'include' | 'embed'): boolean {
    if (!this.editor || !this.file || (this.mode !== 'source' && this.mode !== 'split')) return false
    const files = this.app.vault.getFiles().filter((file) => kind === 'image' ? IMAGE_EXTENSIONS.has(file.extension.toLowerCase()) : file.extension === 'crv' && (kind === 'embed' || file.path !== this.file?.path))
    new FilePicker(this.app, files, (file) => {
      const view = this.editor
      if (!view) return
      const selection = view.state.selection.main
      const source = view.state.doc.toString()
      const edit = kind === 'image' ? imageEdit(source, selection.from, selection.to, this.file!.path, file.path) : kind === 'include' ? includeEdit(source, selection.head, this.file!.path, file.path) : embedEdit(source, selection.from, selection.to, wikiCandidates(this.app.vault.getFiles().filter((candidate) => candidate.extension === 'crv' || candidate.extension === 'md')).find((candidate) => candidate.path === file.path)?.insert ?? file.path)
      view.dispatch({ changes: edit.changes, selection: { anchor: edit.head, head: edit.head }, scrollIntoView: true })
      view.focus()
    }).open()
    return true
  }
  private schedulePositionSave(): void {
    if (this.positionTimer !== null) window.clearTimeout(this.positionTimer)
    this.positionTimer = window.setTimeout(() => { this.positionTimer = null; this.app.workspace.requestSaveLayout() }, 500)
  }
  setIssues(issues: Diagnostic[]): void {
    this.issues = issues
    const count = issues.length
    if (!this.issueAction) return
    if (!count) { this.issueAction.hide(); return }
    this.issueAction.setAttribute('aria-label', `${count} Carve issue${count === 1 ? '' : 's'}`)
    this.issueAction.show()
  }
  private position(): CarvePosition | null {
    const main = this.editor?.state.selection.main
    const preview = this.contentEl.querySelector<HTMLElement>('.carve-preview')
    if (!main && !preview) return this.savedPosition
    // Reading mode has no editor; keep the line Source mode last showed.
    const top = this.editorTopPosition() ?? this.savedPosition?.editorTop ?? this.pendingPosition?.editorTop ?? null
    return { anchor: main?.anchor ?? this.savedPosition?.anchor ?? 0, head: main?.head ?? this.savedPosition?.head ?? 0, editorScroll: this.editorScroller()?.scrollTop ?? this.savedPosition?.editorScroll ?? 0, ...(top === null ? {} : { editorTop: top }), previewScroll: preview?.scrollTop ?? this.savedPosition?.previewScroll ?? 0 }
  }
  // The editor grows with its content inside the `.carve-editor` wrapper, so the wrapper is what scrolls, not CodeMirror's own scroller.
  private editorScroller(): HTMLElement | null {
    if (!this.editor) return null
    const wrapper = this.editor.dom.closest<HTMLElement>('.carve-editor')
    return wrapper && wrapper.scrollHeight > wrapper.clientHeight ? wrapper : this.editor.scrollDOM
  }

  private editorTopPosition(): number | null {
    const scroller = this.editorScroller()
    if (!this.editor || !scroller) return null
    const box = scroller.getBoundingClientRect()
    const content = this.editor.contentDOM.getBoundingClientRect()
    return this.editor.posAtCoords({ x: content.left + 4, y: Math.max(box.top, content.top) + 2 })
  }

  private restorePosition(): void {
    const position = this.pendingPosition
    if (!position || this.pendingSubpath) return
    if (this.contentEl.querySelector('.carve-preview') && !this.previewReady) return
    if (this.editor) {
      const { anchor, head } = clampSelection(position.anchor, position.head, this.editor.state.doc.length)
      this.editor.dispatch({ selection: { anchor, head } })
      // Lines below the rendered viewport have estimated heights, so a stored pixel offset lands short; the first visible line does not.
      if (position.editorTop !== undefined) this.editor.dispatch({ effects: EditorView.scrollIntoView(Math.min(position.editorTop, this.editor.state.doc.length), { y: 'start' }) })
      else { const scroller = this.editorScroller(); if (scroller) scroller.scrollTop = Math.max(0, position.editorScroll) }
    }
    const preview = this.contentEl.querySelector<HTMLElement>('.carve-preview')
    if (preview) preview.scrollTop = Math.max(0, position.previewScroll)
    this.savedPosition = position
    this.pendingPosition = null
  }
  /** The rendered heading of an outline entry. */
  headingElement(index: number): HTMLElement | null {
    const article = this.contentEl.querySelector('.carve-document')
    return article && headingElement(article, index)
  }
  private restoreHeading(): void {
    if (!this.pendingSubpath) return
    const heading = safeDecodeURIComponent(this.pendingSubpath.replace(/^#/, ''))
    const preview = this.contentEl.querySelector<HTMLElement>('.carve-preview')
    if (preview && !this.previewReady) return
    const metadata = preview ? this.inspectorMetadata : extractMetadata(this.getViewData())
    const exact = metadata?.headings.findIndex((item) => item.id === heading) ?? -1
    const block = exact < 0 ? metadata?.blocks.find((item) => item.id === heading) : undefined
    const named = metadata && exact < 0 && !block ? headingByText(metadata.headings, heading) : undefined
    const index = named ? metadata!.headings.indexOf(named) : exact
    if (preview) {
      // A rewritten link can give the page other ids than the index has, so the page comes first.
      const element = pageElement(preview, heading) ?? (index >= 0 ? this.headingElement(index) : null)
      if (element) { scrollToElement(element); this.pendingSubpath = null }
    } else if (this.editor && (index >= 0 || block) && metadata) {
      const line = Math.min(index >= 0 ? metadata.headings[index].line : block!.line, this.editor.state.doc.lines)
      this.editor.dispatch({ selection: { anchor: this.editor.state.doc.line(line).from }, scrollIntoView: true })
      this.pendingSubpath = null
    }
  }
  getState(): Record<string, unknown> { return { ...super.getState(), mode: this.mode, editMode: this.editMode, position: this.position() } }
  async setState(state: unknown, result: import('obsidian').ViewStateResult): Promise<void> {
    const saved = state as { mode?: unknown; editMode?: unknown; position?: unknown } | null
    const mode = saved?.mode
    if (saved?.editMode === 'source' || saved?.editMode === 'split' || saved?.editMode === 'visual') this.editMode = saved.editMode
    const previous = this.mode, loads = this.loads
    if (mode === 'preview' || mode === 'source' || mode === 'split' || mode === 'visual') this.mode = mode
    if (this.mode !== previous) this.releasePage()
    this.syncModeAction()
    this.pendingSubpath = null
    this.savedPosition = readPosition(saved?.position)
    this.pendingPosition = this.savedPosition
    this.restoringState = true
    try { await super.setState(state, result) } finally { this.restoringState = false }
    // FileView skips the reload when the leaf already shows this file, so nothing redraws the new mode.
    if (this.mode !== previous && this.loads === loads && this.file) { await this.draw(); this.plugin.refreshWordCount(); this.plugin.refreshReview() }
    this.restorePosition()
    this.restoreHeading()
  }
  getEphemeralState(): Record<string, unknown> { return { ...super.getEphemeralState(), position: this.position() } }
  setEphemeralState(state: unknown): void {
    super.setEphemeralState(state)
    const saved = state as { position?: unknown; subpath?: unknown } | null
    this.pendingSubpath = typeof saved?.subpath === 'string' && saved.subpath.length > 0 ? saved.subpath : null
    this.pendingPosition = this.pendingSubpath ? null : readPosition(saved?.position)
    this.restorePosition()
    this.restoreHeading()
  }
  focusSource(): void { this.editor?.focus() }
  /** Opens the editor at `offset`, switching Reading view and the Visual editor to Source view. */
  revealOffset(offset: number): void {
    if (this.mode !== 'source' && this.mode !== 'split') this.setMode('source')
    this.pendingPosition = null
    this.pendingSubpath = null
    this.placeCaret(Math.min(offset, this.editor?.state.doc.length ?? 0))
  }
  placeCaret(offset: number): void { this.editor?.dispatch({ selection: { anchor: offset }, scrollIntoView: true }); this.editor?.focus() }
  setViewData(data: string, clear: boolean): void { this.loads++; this.source = data; this.plugin.scheduleStatus(); this.plugin.refreshReview(); if (clear) { this.contentEl.empty(); this.shown = null } void this.draw() }
  getViewData(): string { return this.editor?.state.doc.toString() ?? this.source }
  async copyBlockLink(): Promise<void> {
    if (!this.file || !this.editor || (this.mode !== 'source' && this.mode !== 'split')) return
    const source = this.editor.state.doc.toString()
    const target = blockLinkEdit(source, this.editor.state.selection.main.head)
    if (!target) { new Notice('Place the cursor inside a Carve block.'); return }
    if (target.change) {
      this.editor.dispatch({ changes: target.change })
      this.requestSave()
    }
    await navigator.clipboard.writeText(blockLink(this.file.path, target))
    new Notice('Carve block link copied.')
  }
  formatDocument(): void {
    if (!this.file || !this.editor || (this.mode !== 'source' && this.mode !== 'split')) return
    const current = this.editor.state.doc.toString()
    const result = formatCarve(current, { extensions: previewExtensions(this.plugin.renderSettings()).extensions })
    if (!result.ok) { new Notice(result.messages.join('\n')); return }
    if (result.text === current) { new Notice('Already formatted'); return }
    // One change per changed block: CodeMirror maps every cursor and selection through them, so untouched text keeps its carets.
    this.editor.dispatch({ changes: lineChanges(current, result.text) })
    this.requestSave()
  }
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
    // Review cards hold offsets into the text this edit moved.
    this.plugin.refreshReview(true)
    return true
  }
  // Includes are expanded by the reading view, not by this bare parse, so its include-* notes are not issues.
  parseIssues(): Diagnostic[] { return this.plugin.parseIssues(this.getViewData()) }
  showParseIssues(): boolean { return this.editor !== null && (this.mode === 'source' || this.mode === 'split') ? openLintPanel(this.editor) : false }
  foldSource(action: 'all' | 'unfold' | 'headings' | 'toggle'): boolean {
    return this.editor !== null && (this.mode === 'source' || this.mode === 'split') ? runSourceFold(this.editor, action) : false
  }
  clear(): void { this.source = ''; this.destroyEditor(); this.releasePage(); this.contentEl.empty() }
  /** Drops the rendered page, and a render still under way that would bring it back. */
  private releasePage(): void { this.renderSerial++; this.shown = null }

  private destroyEditor(): void {
    if (!this.restoringState) this.savedPosition = this.position()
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
    host.addEventListener('click', (event) => {
      const element = isDomInstance(event.target, Element) ? event.target : null
      const link = element?.closest<HTMLElement>('.carve-live-wikilink')
      const target = link?.dataset.carveTarget
      if (!target) return
      event.preventDefault()
      event.stopPropagation()
      void this.plugin.openWikiLink(target, this.file?.path ?? '', event.ctrlKey || event.metaKey)
    })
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
    const config = editorConfig(this.app.vault)
    this.editor = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: this.source,
        // Vim goes first so its keymap sees keys before the default bindings.
        extensions: [...(config.vimMode ? [vim()] : []), sourceEditorSetup, sourceFolding, pasteRanges, lintDelay.of(linter(lintSource, lintOptions(delay))), autocompletion({ override: [(context) => this.wikiCompletions(context)] }), carveHighlighting(() => this.plugin.prism() as Promise<TokenizingPrism | null>), ...(livePreview ? [] : [createCarveLivePreview((destination) => {
          if (/^https?:\/\//i.test(destination)) return destination
          const decoded = safeDecodeURIComponent(destination.replace(/[?#].*$/s, ''))
          const path = resolveVaultPath(decoded, this.file?.path ?? '')
          const direct = path ? this.app.vault.getAbstractFileByPath(path) : null
          const target = direct instanceof TFile ? direct : this.plugin.app.metadataCache.getFirstLinkpathDest(decoded, this.file?.path ?? '')
          // Only images get a picture; a note embed keeps its badge, which carries the hover target.
          return target && IMAGE_EXTENSIONS.has(target.extension.toLowerCase()) ? this.plugin.app.vault.getResourcePath(target) : null
        }, (destination) => this.plugin.resolveWiki(destination, this.file?.path ?? '') !== null)]), carveEditorCommands, EditorView.lineWrapping,
          EditorView.domEventHandlers({
            paste: (event, view) => {
              const data = event.clipboardData
              const file = Array.from(data?.files ?? []).find((item) => item.type.startsWith('image/'))
                ?? Array.from(data?.items ?? []).find((item) => item.type.startsWith('image/'))?.getAsFile()
              if (!file) return false
              event.preventDefault()
              void this.insertImageFile(view, file, view.state.selection.main.from, pastedImageName(new Date(), pastedImageExtension(file)), view.state.selection.main.to)
              return true
            },
          }),
          carveClipboardPaste(() => Platform.isMobile ? undefined : navigator.clipboard, () => this.plugin.settings.convertPastedHtml),
          // Ctrl/cmd-click on an include directive opens the file it names,
          // the same gesture Obsidian uses for a link.
          EditorView.domEventHandlers({
            dragstart: (event) => { event.dataTransfer?.setData(INTERNAL_SOURCE_DRAG, '1'); return false },
            drop: (event, view) => {
              if (event.dataTransfer?.getData(INTERNAL_SOURCE_DRAG) === '1') return false
              const at = view.posAtCoords({ x: event.clientX, y: event.clientY })
              const file = Array.from(event.dataTransfer?.files ?? []).find((item) => item.type.startsWith('image/') || IMAGE_EXTENSIONS.has(item.name.split('.').at(-1)?.toLowerCase() ?? ''))
              if (file) {
                event.preventDefault()
                void this.insertImageFile(view, file, at ?? view.state.selection.main.head, file.name)
                return true
              }
              const source = view.state.doc.toString()
              const line = at === null ? null : view.state.doc.lineAt(at)
              const standalone = line !== null && !source.slice(line.from, at ?? line.from).trim() && !source.slice(at ?? line.to, line.to).trim()
              const headingId = (target: string, heading: string) => {
                const file = this.plugin.resolveCarve(target, this.file?.path ?? '')
                const headings = file ? this.plugin.index.get(file.path)?.headings : undefined
                return (headings?.find((item) => item.id === heading) ?? headingByText(headings ?? [], heading))?.id ?? null
              }
              const includePath = (target: string) => {
                const sourcePath = this.file?.path ?? ''
                const file = this.plugin.resolveWiki(target, sourcePath)
                return file ? includePathForWikiTarget(target, sourcePath, file.path) : null
              }
              const plain = event.dataTransfer?.getData('text/plain') ?? ''
              const explorer = explorerDropPaths(event.dataTransfer?.getData('text/uri-list') || plain, this.app.vault.getName())
              let inserted: string | null
              if (explorer) {
                // A file-explorer drag: link notes and embed images, never the raw obsidian:// link.
                const links = explorer.map((path) => {
                  const dropped = this.app.vault.getAbstractFileByPath(path) ?? this.app.metadataCache.getFirstLinkpathDest(path, '')
                  if (!(dropped instanceof TFile)) return null
                  // An image gets a Carve image, as a pasted one does; a wiki embed would be read as a note.
                  if (IMAGE_EXTENSIONS.has(dropped.extension.toLowerCase())) return imageSourceForPath(dropped.path)
                  const sourcePath = this.file?.path ?? ''
                  const short = explorerDropTarget(this.app.metadataCache.fileToLinktext(dropped, sourcePath, false))
                  // The shortest link can name another file first, for example one at the same path under the note's folder.
                  return explorerDropWiki(this.plugin.resolveWiki(short, sourcePath)?.path === dropped.path ? short : explorerDropTarget(`/${dropped.path}`))
                }).filter((link): link is string => link !== null)
                event.preventDefault()
                if (!links.length) return true
                inserted = links.join(' ')
              } else inserted = wikiDropSource(plain, standalone, headingId, includePath)
              if (!inserted || (at === null && !explorer)) return false
              event.preventDefault()
              const place = at ?? view.state.selection.main.head
              view.dispatch({ changes: { from: place, insert: inserted }, selection: { anchor: place + inserted.length } })
              return true
            },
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
          EditorView.contentAttributes.of({ 'aria-label': 'Carve source', spellcheck: String(config.spellcheck) }),
          EditorView.updateListener.of((update) => {
            if (update.selectionSet) this.schedulePositionSave()
            if (update.selectionSet && !update.docChanged && (!update.state.selection.main.empty || !update.startState.selection.main.empty)) this.plugin.refreshWordCount()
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
            if (update.selectionSet && !update.docChanged) this.followCaret()
            const next = previewHoldUpdate(update, this.heldLine)
            this.heldLine = next.heldLine
            if (next.render) void this.renderPreview(livePreview)
          })],
      }),
    })
    this.editor.scrollDOM.addEventListener('scroll', () => this.schedulePositionSave())
    this.editor.dom.closest('.carve-editor')?.addEventListener('scroll', () => this.schedulePositionSave())
    const action = (label: string, title: string, command: (view: EditorView) => boolean): void => {
      const button = toolbar.createEl('button', { text: label, attr: { type: 'button', title, 'aria-label': title } })
      button.addEventListener('mousedown', (event) => {
        event.preventDefault()
        const applied = this.editor ? command(this.editor) : false
        status.setText(applied ? '' : 'That action is unavailable here. Place the cursor in a compatible element; the final table row and column and merged cells are protected.')
        status.toggleClass('is-warning', !applied)
        this.editor?.focus()
      })
    }
    action('B', 'Strong (Ctrl/Cmd+B)', toggleStrong)
    action('I', 'Emphasis (Ctrl/Cmd+I)', toggleEmphasis)
    action('S', 'Strikethrough', toggleStrike)
    action('x²', 'Superscript', toggleSuperscript)
    action('x₂', 'Subscript', toggleSubscript)
    action('=', 'Highlight', toggleHighlight)
    action('`c`', 'Inline code', toggleCode)
    action('%', 'Comment', toggleComment)
    action('Link', 'Create wiki link (Ctrl/Cmd+K)', createLink)
    action('Embed', 'Embed a note', () => this.pickSourceFile('embed'))
    action('Img', 'Insert image', () => this.pickSourceFile('image'))
    action('[^]', 'Insert footnote', insertFootnote)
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
    action('{{ }}', 'Include a Carve note', () => this.pickSourceFile('include'))
    action('―', 'Insert horizontal rule', insertHorizontalRule)
  }

  private async insertImageFile(view: EditorView, file: File, at: number, name: string, end = at): Promise<void> {
    if (!this.file) return
    const id = ++this.pasteSerial
    view.dispatch({ effects: startPasteRange.of({ id, from: at, to: end }) })
    try {
      const sourcePath = this.file.path
      const path = await this.app.fileManager.getAvailablePathForAttachment(name, sourcePath)
      await this.app.vault.createBinary(path, await file.arrayBuffer())
      if (this.editor !== view || this.file?.path !== sourcePath) return
      const range = view.state.field(pasteRanges).get(id)
      if (!range) return
      const insert = imageSourceForPath(path)
      view.dispatch({ changes: { from: range.from, to: range.to, insert }, selection: { anchor: range.from + insert.length } })
      view.focus()
    } catch (error) { new Notice(`Carve: could not save image: ${error instanceof Error ? error.message : String(error)}`) }
    finally { if (this.editor === view) view.dispatch({ effects: stopPasteRange.of(id) }) }
  }

  private wikiCompletions(context: CompletionContext): CompletionResult | null {
    const source = context.state.doc.toString()
    const cite = this.plugin.settings.extensions.glossaryAndCitations ? citeContext(source, context.pos) : null
    if (cite) {
      const fuzzy = prepareFuzzySearch(cite.query)
      const options = citationChoices(documentCitationKeys(source), this.plugin.bibliography ?? [])
        .filter((choice) => !cite.query || fuzzy(choice.key) || fuzzy(choice.detail))
        .map((choice) => ({ label: choice.key, detail: choice.detail }))
      return { from: cite.from, to: cite.to, options, filter: false }
    }
    const site = wikiContext(source, context.pos)
    const standard = site ? null : linkFragmentContext(source, context.pos)
    if (!site && !standard) return null
    if (standard) {
      const file = this.plugin.resolveCarve(standard.target, this.file?.path ?? '')
      if (!file) return null
      const data = file.path === this.file?.path ? extractMetadata(source) : this.plugin.index.get(file.path)
      if (!data) return null
      const choices = [...data.headings.filter((item) => item.id).map((item) => ({ id: item.id!, label: item.text || item.id! })), ...data.blocks.filter((item) => item.type !== 'heading' && !data.headings.some((heading) => heading.id === item.id)).map((item) => ({ id: item.id, label: item.label || item.id }))]
      const fuzzy = prepareFuzzySearch(straightQuotes(standard.query))
      const options = choices.filter((item) => !standard.query || fuzzy(straightQuotes(item.label)) || fuzzy(item.id)).map((item) => ({ label: item.label, detail: item.id, apply: (view: EditorView) => {
        const current = linkFragmentContext(view.state.doc.toString(), view.state.selection.main.head)
        if (!current) return
        view.dispatch({ changes: linkFragmentInsertion(view.state.doc.toString(), current.from, view.state.selection.main.head, item.id) })
      } }))
      return { from: standard.from, options, filter: false }
    }
    if (!site) return null
    const files = this.app.vault.getFiles()
    // An embed renders Carve notes only, so it offers nothing else.
    const candidates = site.target === undefined ? wikiCandidates(site.embed ? files.filter((file) => file.extension === 'crv') : files) : (() => {
      const file = this.plugin.resolveWiki(site.target, this.file?.path ?? '')
      if (!file) return []
      const data = file.path === this.file?.path ? extractMetadata(source) : this.plugin.index.get(file.path)
      const headings = file.extension === 'crv' ? data?.headings.map((item) => ({ text: item.text, id: item.id })) ?? [] : this.app.metadataCache.getFileCache(file)?.headings?.map((item) => ({ text: item.heading, id: undefined })) ?? []
      const headingOptions = [...new Set(headings.map((item) => item.text))].map((heading) => ({ path: file.path, label: heading, insert: heading, headingId: headings.find((item) => item.text === heading)?.id }))
      const blockOptions = file.extension === 'crv' ? data?.blocks.filter((item) => item.type !== 'heading' && !headings.some((heading) => heading.id === item.id)).map((item) => ({ path: file.path, label: item.id, insert: item.id, headingId: item.id })) ?? [] : []
      return [...headingOptions, ...blockOptions]
    })()
    const fuzzy = prepareFuzzySearch(straightQuotes(site.query))
    const options = candidates.map((item) => ({ item, score: site.query ? fuzzy(straightQuotes(item.label))?.score ?? -Infinity : 0 })).filter(({ score }) => score !== -Infinity).sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label)).map(({ item }) => ({ label: item.label, detail: item.path, apply: (view: EditorView) => { const current = wikiContext(view.state.doc.toString(), view.state.selection.main.head); if (!current) return; const includePath = includePathForWikiTarget(current.target ?? item.insert, this.file?.path ?? '', item.path); const edit = wikiInsertion(view.state.doc.toString(), current.from, view.state.selection.main.head, item.insert, current.target !== undefined, 'headingId' in item && typeof item.headingId === 'string' ? item.headingId : undefined, includePath); view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.cursor } }) } }))
    return { from: site.from, options, filter: false }
  }

  private releaseHeldRender(): void {
    if (this.heldLine === null) return
    this.heldLine = null
    if (this.mode === 'split' && this.splitPreview) void this.renderPreview(this.splitPreview)
  }

  async draw(): Promise<void> {
    // Review edits and a Visual revert change the source outside the editor and redraw; the status bar follows.
    this.plugin.scheduleStatus()
    if (!this.restoringState && !this.pendingPosition) this.pendingPosition = this.position()
    this.heldLine = null
    this.previewReady = false
    this.destroyEditor()
    this.splitPreview = null
    this.contentEl.empty()
    this.contentEl.className = `view-content carve-view carve-mode-${this.mode}`
    this.contentEl.toggleClass('carve-readable', editorConfig(this.app.vault).readableLineLength)
    if (this.mode === 'source') { this.createEditor(this.contentEl.createDiv({ cls: 'carve-editor' })); this.restorePosition(); this.restoreHeading(); return }
    if (this.mode === 'visual') { this.createVisualEditor(); return }
    if (this.mode === 'split') {
      const split = this.contentEl.createDiv({ cls: 'carve-split' })
      const editor = split.createDiv({ cls: 'carve-editor' })
      const preview = split.createDiv({ cls: ['carve-preview', 'markdown-rendered'] })
      preview.addEventListener('scroll', () => this.schedulePositionSave())
      preview.addEventListener('click', (event) => this.caretFromPreview(event))
      this.splitPreview = preview
      this.createEditor(editor, preview)
      // The render already consumes a pending heading link, so read it first.
      const toHeading = this.pendingSubpath !== null
      await this.renderPreview(preview)
      this.restorePosition()
      this.restoreHeading()
      // The restored preview offset belongs to the last session; the caret it restored decides what shows, unless a heading link did.
      if (!toHeading) this.followCaret()
      return
    }
    const preview = this.contentEl.createDiv({ cls: ['carve-preview', 'markdown-rendered'] })
    preview.addEventListener('scroll', () => this.schedulePositionSave())
    await this.renderPreview(preview)
    this.restorePosition()
    this.restoreHeading()
  }

  private createVisualEditor(): void { mountVisualEditor(this) }

  async decorateVisualRich(root: HTMLElement): Promise<void> {
    decorateSwitchers(root)
    await decorateRich(root, { loadMathJax, renderMath, finishRenderMath, loadMermaid }, 'carve-opaque ')
  }

  /** Live split: bring the block holding the caret into the preview. */
  private followCaret(): void {
    if (this.mode !== 'split' || !this.splitPreview || !this.editor) return
    const line = this.editor.state.doc.lineAt(this.editor.state.selection.main.head).number
    const block = blockForLine(this.splitPreview, line)
    if (block) revealInPreview(this.splitPreview, block)
  }

  /** Live split: a click on a preview block puts the caret at the start of its source line. */
  private caretFromPreview(event: MouseEvent): void {
    const editor = this.editor
    if (this.mode !== 'split' || !editor || event.button !== 0 || !isDomInstance(event.target, Element)) return
    // Selecting preview text to copy it must not move the caret.
    if (!(this.splitPreview?.win.getSelection()?.isCollapsed ?? true)) return
    const line = lineForClick(event.target)
    if (line === null || line > editor.state.doc.lines) return
    const at = editor.state.doc.line(line).from
    editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    editor.focus()
  }

  private async renderPreview(preview: HTMLElement): Promise<void> {
    this.heldLine = null
    this.previewReady = false
    const serial = ++this.renderSerial
    const previousScroll = preview.scrollTop
    // Read once: a render still awaiting includes must not pick up a later, held keystroke.
    const source = this.source
    const metadata = extractMetadata(source)
    const split = preview === this.splitPreview
    const expansion = await this.expand(source, this.file?.path, true, split)
    // The watch set belongs to the render that is about to be shown. A render
    // overtaken while it awaited must not leave its own dependencies behind.
    if (serial !== this.renderSerial) return
    // A render that finishes while a property is being typed would drop it; it runs again on focus loss.
    if (this.editingInspector()) { this.pendingRedraw = true; return }
    this.watched = new Set(expansion?.watchPaths ?? [])
    this.lastPreviewTarget = null
    preview.empty()
    this.drawInlineTitle(preview)
    const layout = preview.createDiv({ cls: 'carve-reading-layout' })
    if (expansion) this.drawDiagnostics(layout, expansion.diagnostics, expansion.suppressed)
    const article = layout.createEl('article', { cls: 'carve-document' })
    let tree = expansion?.doc
    const rendered = expansion ? expansion.html : renderCarve(source, this.plugin.renderSettings(), true, split, (numbered) => { tree = numbered })
    article.replaceChildren(renderedFragment(rendered, sanitizeHTMLToDom))
    decorateSwitchers(article)
    const html = withoutTicks(rendered), ticked = this.shown?.ticked === true && this.shown.html === html
    if (ticked && this.shown) copyContainers(this.shown.article, article)
    this.shown = { article, html, ticked }
    this.wireTasks(article)
    // The expanded path stamped origins from the tree, where the engine says
    // each node came from. The plain path has no tree, so the open file claims
    // every link - which is also what drops an origin the document wrote.
    if (!expansion) claimRenderedOrigins(article, this.file?.path ?? '')
    if (!await this.decorateArticle(article, () => serial === this.renderSerial)) return
    // The outline finds a heading by its number, so the list comes from the tree that was rendered.
    const indexed = new Map(expansion ? [] : metadata.headings.map((heading) => [heading.line, heading]))
    // Links name a heading as the index has it, before legacy links are rewritten.
    if (tree) metadata.headings = headingsFromDocument(tree).map((heading) => indexed.get(heading.line) ?? heading)
    if (expansion) metadata.blocks = blocksFromDocument(expansion.doc)
    this.inspectorMetadata = metadata
    this.drawInspector(layout.createEl('aside', { cls: 'carve-inspector' }), metadata)
    preview.scrollTop = previousScroll
    this.previewReady = true
    if (split) this.followCaret()
    this.restorePosition()
    this.restoreHeading()
  }

  /** Callouts, images, embeds, math, diagrams, highlighting and links of a rendered note; false once `current` says the render is stale. */
  private async decorateArticle(article: HTMLElement, current: () => boolean, path = this.file?.path ?? ''): Promise<boolean> {
    decorateCallouts(article, setIcon)
    decorateSwitchers(article)
    this.resolveImages(article, path)
    await this.resolveEmbeds(article, path, 0)
    if (!current()) return false
    renderQueries(article, () => this.plugin.index.all())
    // A math or diagram failure keeps its source on screen and must not cost the inspector.
    try { await decorateRich(article, { loadMathJax, renderMath, finishRenderMath, loadMermaid }, '', current) } catch (error) { console.error('Carve: rich content', error) }
    if (!current()) return false
    const prism = await this.plugin.prism()
    if (!current()) return false
    highlightCodeBlocks(article, prism, sanitizeHTMLToDom)
    addCopyButtons(article, setIcon, (text) => navigator.clipboard.writeText(text))
    this.markUnresolved(article)
    this.wireLinks(article)
    return true
  }

  /** Opens the note as slides in a new tab (#168). */
  async present(): Promise<void> {
    const file = this.file
    if (!file) return
    const leaf = this.app.workspace.getLeaf('tab')
    await leaf.setViewState({ type: CARVE_PRESENT_VIEW_TYPE, active: true, state: { title: file.basename } })
    if (!(leaf.view instanceof CarvePresentView)) return
    await leaf.view.show(file.path, async (root, saved) => {
      // The open buffer first, so unsaved edits count; a save may come from another pane, so then the file.
      const source = !saved && this.file === file ? this.getViewData() : await this.app.vault.read(file)
      const expansion = await this.expand(source, file.path)
      const article = root.createEl('article', { cls: ['carve-document', 'markdown-rendered'] })
      article.replaceChildren(renderedFragment(expansion ? expansion.html : renderCarve(source, this.plugin.renderSettings()), sanitizeHTMLToDom))
      if (!expansion) claimRenderedOrigins(article, file.path)
      // Links the root note wrote carry no origin, and the slides outlive what this tab shows next.
      else for (const link of Array.from(article.querySelectorAll(`a:not([${ORIGIN_ATTRIBUTE}])`))) link.setAttribute(ORIGIN_ATTRIBUTE, file.path)
      await this.decorateArticle(article, () => true, file.path)
      // The deck follows `#fragment` links only.
      linkHeadingsById(article, () => expansion ? headingsFromDocument(expansion.doc) : extractMetadata(source).headings, (link) => {
        const fragment = this.ownFragment(link, file.path)
        if (fragment) link.setAttribute(NOTE_ATTRIBUTE, link.getAttribute('href') ?? '')
        return fragment
      })
      return article
    })
  }

  private wireTasks(article: HTMLElement): void {
    for (const item of Array.from(article.querySelectorAll<HTMLLIElement>(`li[${TASK_OFFSET_ATTRIBUTE}]`))) {
      const box = item.querySelector<HTMLInputElement>(':scope > input[type=checkbox]')
      if (box) { box.disabled = false; box.addClass('task-list-item-checkbox') }
    }
    article.addEventListener('change', (event) => { void this.toggleRenderedTask(event) })
  }

  private async toggleRenderedTask(event: Event): Promise<void> {
    const box = event.target
    if (!(box instanceof HTMLInputElement) || !box.matches('li > input.task-list-item-checkbox')) return
    const item = box.closest('li')
    const raw = item?.getAttribute(TASK_OFFSET_ATTRIBUTE)
    if (raw === null || raw === undefined || !/^\d+$/.test(raw)) return
    const line = item?.getAttribute(TASK_LINE_ATTRIBUTE)
    if (line === null || line === undefined) { this.redraw(); return }
    const offset = Number(raw)
    const origin = originAt(item)
    const path = origin ?? this.file?.path
    if (!path) return
    if (path === this.file?.path) {
      const edit = clickedTaskEdit(this.getViewData(), offset, line)
      if (edit) { if (this.shown) this.shown.ticked = true; this.applyReview([edit]); if (this.mode === 'preview') void this.draw() }
      else this.redraw()
      return
    }
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) { this.redraw(); return }
    if (this.shown) this.shown.ticked = true
    const views = this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE).map((leaf) => leaf.view).filter((view): view is CarveView => view instanceof CarveView && view.file?.path === path)
    const cached = await this.app.vault.cachedRead(file)
    const open = views.find((view) => view.getViewData() !== cached) ?? views[0]
    if (open) {
      const edit = clickedTaskEdit(open.getViewData(), offset, line)
      if (edit) { open.applyReview([edit]); await open.save() }
      else this.redraw()
    } else {
      if (!clickedTaskEdit(cached, offset, line)) { this.redraw(); return }
      let changed = false
      await this.app.vault.process(file, (source) => {
        const edit = clickedTaskEdit(source, offset, line)
        if (!edit) return source
        changed = true
        return source.slice(0, edit.from) + edit.insert + source.slice(edit.to)
      })
      if (!changed) this.redraw()
    }
    this.redraw()
  }

  /**
   * Expand includes for this document, or null when the feature is off, the
   * document carries no directive, or it has no path to resolve against.
   */
  private async expand(source: string, path = this.file?.path, interactiveTasks = false, sourceLines = false): Promise<(Awaited<ReturnType<typeof renderCarveWithIncludes>>) | null> {
    if (!this.plugin.settings.includes.enabled || !path || !source.includes('{{')) return null
    const bundle = previewExtensions(this.plugin.renderSettings())
    return renderCarveWithIncludes(source, { sourcePath: path, gateway: this.plugin.gateway, cache: this.plugin.includeCache,
      renderOptions: { extensions: bundle.extensions, renderers: bundle.renderers, sourceLines }, interactiveTasks })
  }

  /** `forPrint` keeps oversized images as app resource URLs, since the print frame cannot resolve vault-relative paths. */
  private async renderExport(forPrint = false): Promise<{ fragment: string; plain: string; kept: number; warnings: number }> {
    const source = this.getViewData()
    const exportPath = this.file?.path ?? ''
    const expansion = await this.expand(source)
    const article = createEl('article')
    if (expansion) this.drawDiagnostics(article, expansion.diagnostics, expansion.suppressed)
    article.append(renderedFragment(expansion ? expansion.html : renderCarve(source, this.plugin.renderSettings()), sanitizeHTMLToDom))
    if (!expansion) claimRenderedOrigins(article, this.file?.path ?? '')
    decorateCallouts(article, setIcon)
    await this.resolveEmbeds(article, this.file?.path ?? '', 0)
    linkHeadingsById(article, () => expansion ? headingsFromDocument(expansion.doc) : extractMetadata(source).headings, (link) => this.ownFragment(link, exportPath))
    separateEmbedIds(article)
    staticSwitchers(article)
    try { await decorateRich(article, { loadMathJax, renderMath: exportMath, finishRenderMath, loadMermaid }) } catch (error) { console.error('Carve: rich export', error) }
    highlightCodeBlocks(article, await this.plugin.prism(), sanitizeHTMLToDom)
    this.markUnresolved(article)
    for (const link of Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
      const href = link.getAttribute('href') ?? ''
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) continue
      const origin = link.getAttribute(ORIGIN_ATTRIBUTE) ?? this.file?.path ?? ''
      // A `?query` or `#fragment` is not part of the file name; a name holding either has it percent-encoded.
      const [written] = href.split(/[?#]/, 1)
      const suffix = href.slice(written.length)
      const decoded = safeDecodeURIComponent(written)
      const target = this.plugin.resolveWiki(decoded, origin) ?? this.app.metadataCache.getFirstLinkpathDest(decoded, origin)
      const path = target?.path ?? resolveVaultPath(decoded, origin)
      if (path) link.setAttribute('href', `${encodePathHref(relativeHref(exportPath, path))}${suffix}`)
    }
    const files = this.app.vault.getFiles().filter((file) => IMAGE_EXTENSIONS.has(file.extension.toLowerCase()))
    const resources = new Map(files.map((file) => [this.app.vault.getResourcePath(file), file]))
    const kept = await inlineExportImages(article, (src, image) => {
      const origin = image.getAttribute(ORIGIN_ATTRIBUTE) ?? image.closest(`[${ORIGIN_ATTRIBUTE}]`)?.getAttribute(ORIGIN_ATTRIBUTE) ?? this.file?.path ?? ''
      // A fragment or query names a part of the file, not the file.
      const path = resolveVaultPath(safeDecodeURIComponent(src.replace(/[?#].*$/s, '')), origin)
      const file = resources.get(src.replace(/#.*$/s, '')) ?? (path ? this.app.vault.getAbstractFileByPath(path) : null)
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

  private async markdownResult(): Promise<MarkdownResult | null> {
    const path = this.file?.path
    if (!path) return null
    const extensions = previewExtensions(this.plugin.renderSettings()).extensions
    const flattened = await flattenDocument(this.getViewData(), { sourcePath: path, gateway: this.plugin.gateway, cache: this.plugin.includeCache, renderOptions: { extensions } })
    const includeLosses = flattened.diagnostics.map((item) => `${item.rule} at line ${item.line}: ${item.message}`)
    if (flattened.suppressed) includeLosses.push(`${flattened.suppressed} additional include warnings were suppressed`)
    for (const target of flattened.ambiguous) includeLosses.push(`Wiki target could not be rebased: ${target}`)
    includeLosses.push(...flattened.destinationLosses)
    for (const path of flattened.sources) {
      try {
        if (frontmatterOf(parse(await this.plugin.gateway.read(path)))) includeLosses.push(`${path}: included frontmatter was omitted during flattening`)
      } catch { /* Include diagnostics already name unreadable sources. */ }
    }
    return convertMarkdown(flattened.text, extensions, includeLosses)
  }

  async copyMarkdown(): Promise<void> {
    try {
      const result = await this.markdownResult()
      if (!result) return
      await navigator.clipboard.writeText(result.markdown)
      new Notice(result.losses.length ? `Carve: copied Markdown with ${result.losses.length} losses: ${result.losses.join('; ')}` : 'Carve: copied Markdown.')
    } catch { new Notice('Carve: could not copy Markdown.') }
  }

  async exportMarkdown(): Promise<void> {
    const file = this.file
    if (!file) return
    const path = `${file.path.slice(0, -file.extension.length - 1)}.md`
    try {
      const result = await this.markdownResult()
      if (!result) return
      if (result.losses.length && !await confirmMarkdown(this.app, `Export with ${result.losses.length} losses?`, result.losses)) return
      const existing = this.app.vault.getAbstractFileByPath(path)
      if (existing && !await confirmMarkdown(this.app, `Overwrite ${path}?`)) return
      if (existing instanceof TFile) await this.app.vault.modify(existing, result.markdown)
      else if (existing) { new Notice(`Carve: ${path} is not a file.`); return }
      else await this.app.vault.create(path, result.markdown)
      new Notice(`Carve: exported ${path}.`)
    } catch { new Notice(`Carve: could not write ${path}.`) }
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
    if (result.overLimit) { new Notice(includeLimitMessage('copied', result.overLimit)); return }
    const payload = carveClipboardPayload(source, path, result.text)
    let copied: 'carve' | 'plain'
    try {
      copied = await writeCarveClipboard(navigator.clipboard, payload, { rich: !Platform.isMobile, ClipboardItem: window.ClipboardItem })
    } catch { new Notice('Carve: the clipboard refused the flattened document.'); return }
    const lead = copied === 'plain' && !Platform.isMobile ? 'Copied as a single document, as plain text only.' : 'Copied as a single document.'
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
    if (destination === null) { new Notice('Carve: no free name left for a flattened copy of this document.'); return }
    const result = await this.flatten()
    if (!result) return
    if (result.overLimit) { new Notice(includeLimitMessage('exported', result.overLimit)); return }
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
    if (folder === null) { new Notice('Carve: no free name left for a bundle of this document.'); return }
    const plan = await planBundle(this.getViewData(), { sourcePath: source, gateway: this.plugin.gateway, cache: this.plugin.includeCache })
    if (plan.overLimit) { new Notice(includeLimitMessage('exported', plan.overLimit)); return }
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

  private drawDiagnostics(parent: HTMLElement, diagnostics: readonly IncludeDiagnostic[], suppressed: number): void { drawDiagnostics(parent, diagnostics, suppressed) }

  private async resolveEmbeds(root: HTMLElement, sourcePath: string, depth: number): Promise<void> {
    for (const link of Array.from(root.querySelectorAll<HTMLAnchorElement>('a.carve-wikilink[embed], a.carve-embed'))) {
      const target = link.dataset.wikilink ?? link.dataset.carveEmbed
      const origin = link.getAttribute(ORIGIN_ATTRIBUTE) ?? sourcePath
      const file = target ? this.plugin.resolveCarve(target, origin) : null
      const fragment = embedFragment(link.getAttribute('href'))
      const source = file && depth < 3 ? await this.app.vault.cachedRead(file) : ''
      const html = !file || depth >= 3 ? null : fragment ? renderCarveSection(source, fragment, this.plugin.renderSettings()) : renderCarve(source, this.plugin.renderSettings())
      const box = createDiv(); box.addClass('carve-embedded-note')
      if (file) this.embedPaths.set(box, file.path)
      if (!file) box.createDiv({ cls: 'carve-embed-error', text: `Missing embed: ${target ?? ''}` })
      else if (depth >= 3) box.createDiv({ cls: 'carve-embed-error', text: `Embed depth limit: ${file.path}` })
      // An unknown section is missing, as an include of one is (C2-N-027).
      else if (html === null) box.createDiv({ cls: 'carve-embed-error', text: `Missing embed: ${target ?? ''}#${fragment}` })
      else {
        const title = box.createDiv({ cls: 'carve-embed-title', text: file.basename })
        title.dataset.carveTarget = target ?? ''
        title.setAttribute(ORIGIN_ATTRIBUTE, origin)
        const body = box.createDiv({ cls: 'carve-embed-body' })
        body.replaceChildren(renderedFragment(html, sanitizeHTMLToDom))
        // The body is another file's content displayed inside this document,
        // so its relative links belong to that file, not to the open note.
        claimRenderedOrigins(body, file.path)
        decorateCallouts(body, setIcon)
        decorateSwitchers(body)
        this.resolveImages(body, file.path)
        addCopyButtons(body, setIcon, (text) => navigator.clipboard.writeText(text))
        await this.resolveEmbeds(body, file.path, depth + 1)
      }
      link.replaceWith(box)
    }
  }

  /** The `#fragment` of a link that names the note it stands in by file name, as `[[note#Heading]]` does in `note.crv`; `page` is the note that `place` shows outside its embeds. */
  private ownFragment(link: Element, page: string, place = link): string | null {
    const [, name, fragment] = /^([^?#]+)(#.+)$/s.exec(link.getAttribute('href') ?? '') ?? []
    if (!name || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(name)) return null
    const embed = place.closest('.carve-embedded-note')
    const own = embed ? this.embedPaths.get(embed) : page
    if (own === undefined) return null
    const origin = link.getAttribute(ORIGIN_ATTRIBUTE) ?? page
    // `resolveWiki` keeps `./` and decodes twice, so the file the path names comes first.
    const path = resolveVaultPath(withCrvExtension(safeDecodeURIComponent(name)), origin)
    const named = path ? this.app.vault.getAbstractFileByPath(path) : null
    return (named ?? this.plugin.resolveWiki(name, origin))?.path === own ? fragment : null
  }

  /** `reference` is the footnote reference whose note `root` shows; its `#fragment` links lead into the page. `page` is the note that `root` shows when that is not the open one. */
  private wireLinks(root: HTMLElement, reference?: HTMLElement, headings?: readonly CarveHeading[], page?: string): void {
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
      const newTab = event.ctrlKey || event.metaKey
      const href = (newTab ? anchor.getAttribute(NOTE_ATTRIBUTE) : null) ?? anchor.getAttribute('href')
      const written = href !== null && href.length > 1 && href.startsWith('#')
      const noted = reference && !anchor.closest(EMBED_BODY) ? reference : undefined
      const fragment = written ? href : newTab ? null : this.ownFragment(anchor, page ?? this.file?.path ?? '', noted)
      if (fragment) {
        const known = headings ?? this.inspectorMetadata?.headings
        const target = noted ? fragmentTarget(noted.closest('.markdown-rendered') ?? this.contentEl, anchor, noted.closest(EMBED_BODY), known, fragment) : fragmentTarget(root, anchor, undefined, known, fragment)
        // The browser would take the first element with that id, which an embed or another pane can hold.
        if (written || target) event.preventDefault()
        if (target) scrollToElement(target)
        if (written || target) return
      }
      if (!href || /^(?:https?:|mailto:|#)/.test(href)) return
      event.preventDefault()
      event.stopPropagation()
      // Content pulled in from another file resolves against THAT file: an
      // included child and an embedded note both carry their own origin.
      const origin = anchor.getAttribute(ORIGIN_ATTRIBUTE)
      const sourcePath = origin ?? this.file?.path ?? ''
      if (anchor.classList.contains('carve-wikilink')) void this.plugin.openWikiLink(href, sourcePath, newTab)
      else void this.app.workspace.openLinkText(withCrvExtension(safeDecodeURIComponent(href)), sourcePath, newTab)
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
      if (file) image.setAttribute('src', this.app.vault.getResourcePath(file) + (/#.*$/s.exec(src)?.[0] ?? ''))
    }
  }

  private markUnresolved(root: HTMLElement): void {
    for (const link of Array.from(root.querySelectorAll<HTMLAnchorElement>('a.carve-wikilink'))) {
      const target = safeDecodeURIComponent(link.getAttribute('href') ?? '')
      link.addClass('internal-link')
      link.toggleClass('is-unresolved', !target.startsWith('#') && this.plugin.resolveWiki(target, link.getAttribute(ORIGIN_ATTRIBUTE) ?? this.file?.path ?? '') === null)
    }
  }

  hoverLink(event: PointerEvent): void {
    const element = isDomInstance(event.target, Element) ? event.target : null
    const reference = element?.closest<HTMLElement>('a[role="doc-noteref"]')
    if (reference && this.contentEl.contains(reference)) { this.hoverFootnote(event, reference); return }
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

  /** A footnote reference shows its note in a popover, as Markdown notes do. */
  private hoverFootnote(event: PointerEvent, reference: HTMLElement): void {
    if (isDomInstance(event.relatedTarget, Node) && reference.contains(event.relatedTarget)) return
    // The note sits in the same rendered document; a Live split preview and an embed each carry their own.
    const root = reference.closest('.markdown-rendered') ?? this.contentEl
    const body = footnoteBody(root, reference, (embed, copy) => {
      const path = this.embedPaths.get(embed)
      if (path !== undefined) this.embedPaths.set(copy, path)
    })
    if (!body) return
    const popover = new HoverPopover(this, reference, 300)
    this.hoverPending = popover
    const preview = popover.hoverEl.createDiv({ cls: ['carve-hover-preview', 'carve-footnote-preview', 'markdown-rendered'] })
    preview.append(body)
    // The clone lost its listeners; switchers also get fresh ids so they do not drive the note's own tabs.
    decorateSwitchers(preview)
    addCopyButtons(preview, setIcon, (text) => navigator.clipboard.writeText(text))
    this.markUnresolved(preview)
    this.wireLinks(preview, reference)
  }

  private async renderHover(popover: HoverPopover, file: TFile, linktext: string): Promise<void> {
    const body = popover.hoverEl.createDiv({ cls: ['carve-hover-preview', 'markdown-rendered'] })
    const source = await this.app.vault.cachedRead(file)
    const expansion = await this.expand(source, file.path)
    if (this.hoverPending !== popover) return
    body.replaceChildren(renderedFragment(expansion ? expansion.html : renderCarve(source, this.plugin.renderSettings()), sanitizeHTMLToDom))
    if (!expansion) claimRenderedOrigins(body, file.path)
    decorateCallouts(body, setIcon)
    decorateSwitchers(body)
    this.resolveImages(body, file.path)
    addCopyButtons(body, setIcon, (text) => navigator.clipboard.writeText(text))
    await this.resolveEmbeds(body, file.path, 0)
    try { await decorateRich(body, { loadMathJax, renderMath, finishRenderMath, loadMermaid }, '', () => this.hoverPending === popover) } catch (error) { console.error('Carve: rich content', error) }
    this.markUnresolved(body)
    const known = expansion ? headingsFromDocument(expansion.doc) : extractMetadata(source).headings
    this.wireLinks(body, undefined, known, file.path)
    const heading = linktext.split('#')[1]
    if (heading) {
      const wanted = safeDecodeURIComponent(heading).toLocaleLowerCase()
      const headings = pageHeadings(body, null, known).map((item) => ({ ...item, id: item.id.toLocaleLowerCase(), text: item.text.toLocaleLowerCase(), oldText: item.oldText?.toLocaleLowerCase() }))
      const target = (headings.find((item) => item.id === wanted) ?? headingByText(headings, wanted))?.item
      if (target) window.setTimeout(() => { if (this.hoverPending === popover) scrollToElement(target) }, 320)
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

  private drawInspector(parent: HTMLElement, metadata: CarveMetadata): void { drawInspector(this, parent, metadata) }
}
