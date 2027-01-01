import { parseWithDiagnostics, type Diagnostic, type DocumentNode } from '@markup-carve/carve'
import { Modal, Notice, Platform, Plugin, TAbstractFile, TFile, TFolder, TextFileView, ItemView, WorkspaceLeaf, MarkdownView, loadPrism, moment, normalizePath, type App } from 'obsidian'
import { applyTemplate } from './templates'
import { availableNotePath, currentConversionSource, folderLossLines, markdownToCarve, readFolderConversionSources, replaceConvertedNote, type Conversion } from './markdown-convert'
import { CarveIndex } from './indexer'
import { headingIdFromSource, withCrvExtension } from './metadata'
import { safeDecodeURIComponent } from './render'
import { IncludeCache, resolveVaultPath, type VaultGateway } from './includes'
import { withCarveGrammar, type Prism } from './highlight'
import { wikilinkMatches } from './render'
import { applyLinkEdits, renamedLinkEdits, type LinkEdit } from './rename-links'
import { sourceLintDelay } from './source-lint'
import { countSegments, formatCount, textSegments } from './word-count'
import { DEFAULT_EXTENSIONS, type ExtensionSettings, type RenderSettings } from './standard-extensions'
import type { CslEntry } from '@markup-carve/carve/extensions'
import { parseCslJson } from './citations'

import { changeAt, collectReviewItems, countReviewMarks, reviewEdit, reviewAllSource, replyEdit, suggest, type ReviewEdit, type ReviewItem } from './review'
import { CarveSearchModal, LinkAuditModal, linkCandidates, showIssueNotice } from './view-helpers'
import { brokenLinks, orphanedNotes } from './link-audit'
import { toggleSuperscript, toggleSubscript, toggleComment, insertFootnote } from './editor-commands'
import { CarveSettingTab, isViewMode } from './settings'
import { convertLegacyWiki, convertLegacyWikiEdits, includePathForWikiTarget, preferChangedWikiBuffer } from './wiki-convert'
import { missingWikiPath } from './navigation-state'
import { CARVE_REVIEW_MARKS_TYPE, CARVE_TASKS_TYPE, CarveReviewMarksView, CarveTasksView, pickTagToRename, renameTag } from './vault-views'

import { CARVE_VIEW_TYPE, CarveView, type CarveViewMode } from './carve-view'
import { CARVE_PRESENT_VIEW_TYPE, CarvePresentView } from './present-view'
export { CARVE_VIEW_TYPE, CarveView, type CarveViewMode } from './carve-view'

export const CARVE_REVIEW_TYPE = 'carve-review'

export interface CarveSettings {
  /** The mode a Carve note opens in, unless its tab restores another one. */
  defaultMode: CarveViewMode
  updateLinksOnRename: boolean
  convertPastedHtml: boolean
  reviewAuthorName: string
  /** Vault path of a `.crv` file copied into each new note; empty for an empty note. */
  templatePath: string
  /** Folder for notes made by the command; empty follows Obsidian's own setting. */
  newNoteFolder: string
  includes: {
    /** Expand `{{ path }}` directives in the reading view (PART 9 section 19). */
    enabled: boolean
  }
  /** Vault path of a CSL-JSON library the citations extension resolves keys against; empty for none. */
  bibliographyPath: string
  extensions: ExtensionSettings
}

export const DEFAULT_SETTINGS: CarveSettings = { defaultMode: 'source', updateLinksOnRename: true, convertPastedHtml: true, reviewAuthorName: '', templatePath: '', newNoteFolder: '', includes: { enabled: true }, bibliographyPath: '', extensions: DEFAULT_EXTENSIONS }


export default class CarvePlugin extends Plugin {
  // Renames are handled one at a time: a scan sees the links the previous one wrote.
  private renameQueue: Promise<void> = Promise.resolve()
  index = new CarveIndex(this.app, (target, sourcePath, names) => this.resolveWiki(target, sourcePath, names)?.path ?? null)
  settings: CarveSettings = { defaultMode: DEFAULT_SETTINGS.defaultMode, updateLinksOnRename: DEFAULT_SETTINGS.updateLinksOnRename, convertPastedHtml: true, reviewAuthorName: '', templatePath: '', newNoteFolder: '', includes: { ...DEFAULT_SETTINGS.includes }, bibliographyPath: '', extensions: { ...DEFAULT_EXTENSIONS } }
  /** The loaded citation library; undefined without one, so no empty pool changes the output. */
  bibliography: CslEntry[] | undefined
  private bibliographyError = ''
  private bibliographyLoad = 0
  includeCache = new IncludeCache()
  private prismLoad: Promise<Prism | null> | null = null
  private statusItem: HTMLElement | null = null
  private statusTimer: number | null = null
  private statusIssues: Diagnostic[] = []
  private statusMarks = 0
  private statusSource = ''
  private parsedSource: string | null = null
  private parsedIssues: Diagnostic[] = []
  private parsedDocument: DocumentNode | null = null
  private wordItem: HTMLElement | null = null
  private reviewItem: HTMLElement | null = null
  /** Obsidian's assigned property types (`types.json`), so a known key gets the same editor in Carve notes. */
  propertyTypes: Record<string, string> = {}
  private wordSource: string | null = null
  private wordSegments: ReturnType<typeof textSegments> = []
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
    this.app.workspace.trigger('parse-style-settings')
    this.registerHoverLinkSource('carve', { display: 'Carve', defaultMod: true })
    this.statusItem = this.addStatusBarItem()
    this.statusItem.hide()
    this.statusItem.addEventListener('click', () => this.showIssues())
    this.wordItem = this.addStatusBarItem()
    this.wordItem.addClass('carve-word-count')
    this.wordItem.hide()
    this.reviewItem = this.addStatusBarItem()
    this.reviewItem.addClass('mod-clickable')
    this.reviewItem.hide()
    this.reviewItem.addEventListener('click', () => void this.openReviewPanel())
    void this.loadPropertyTypes()
    // Obsidian may change an assigned property type at any time; reading it again on a leaf change keeps the inspector close.
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => { this.scheduleStatus(); this.refreshReview(); void this.loadPropertyTypes() }))
    this.addSettingTab(new CarveSettingTab(this.app, this))
    this.registerView(CARVE_REVIEW_TYPE, (leaf) => new CarveReviewView(leaf, this))
    this.registerView(CARVE_REVIEW_MARKS_TYPE, (leaf) => new CarveReviewMarksView(leaf, this))
    this.registerView(CARVE_TASKS_TYPE, (leaf) => new CarveTasksView(leaf, this))
    this.registerView(CARVE_PRESENT_VIEW_TYPE, (leaf) => new CarvePresentView(leaf))
    this.registerView(CARVE_VIEW_TYPE, (leaf) => new CarveView(leaf, this)); this.registerExtensions(['crv'], CARVE_VIEW_TYPE); await this.index.start()
    this.app.workspace.onLayoutReady(() => void this.loadBibliography().then(() => { if (this.bibliography) for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) if (leaf.view instanceof CarveView) leaf.view.redraw() }))
    this.registerEvent(this.app.vault.on('modify', (file: TAbstractFile) => this.invalidate(file.path)))
    this.registerEvent(this.app.vault.on('create', (file: TAbstractFile) => { this.invalidate(file.path); this.refreshLinks() }))
    // A click on an unresolved [[Note.crv]] in a Markdown note makes Obsidian create `Note.crv.md`; it becomes the Carve note the link named.
    this.app.workspace.onLayoutReady(() => this.registerEvent(this.app.vault.on('create', (file: TAbstractFile) => { if (file instanceof TFile && /\.crv\.md$/i.test(file.path) && file.stat.size === 0) void this.claimCrvMd(file) })))
    this.registerEvent(this.app.vault.on('delete', (file: TAbstractFile) => { this.invalidate(file.path); this.refreshLinks() }))
    this.registerEvent(this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => { this.invalidate(oldPath); this.invalidate(file.path); this.refreshLinks(); if (file instanceof TFile && this.settings.updateLinksOnRename) { const newPath = file.path; this.renameQueue = this.renameQueue.then(() => this.updateRenamedLinks(oldPath, newPath)).catch((error: unknown) => console.error('Carve: updating links after a rename failed', error)) } }))
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => { if (file instanceof TFolder) { menu.addItem((item) => item.setTitle('New Carve note').setIcon('file-plus').onClick(() => void this.createCarveNote(file))); menu.addItem((item) => item.setTitle('Convert Markdown notes to Carve').setIcon('file-symlink').onClick(() => void this.convertMarkdownFolder(file))) } }))
    this.registerReviewCommands()
    this.addCommand({ id: 'new-note', name: 'Create new note', callback: () => void this.createCarveNote(this.newNoteParent()) })
    this.addCommand({ id: 'convert-markdown-note', name: 'Convert Markdown note', checkCallback: (checking) => { const file = this.app.workspace.getActiveFile(); if (file?.extension !== 'md') return false; if (!checking) void this.convertMarkdownNote(file, false); return true } })
    this.addCommand({ id: 'replace-markdown-note', name: 'Convert and replace Markdown note', checkCallback: (checking) => { const file = this.app.workspace.getActiveFile(); if (file?.extension !== 'md') return false; if (!checking) new ReviewConfirmModal(this.app, `Replace ${file.path} with a Carve note?`, () => void this.convertMarkdownNote(file, true)).open(); return true } })
    for (const [id, name, mode] of [['reading-view', 'Open reading view', 'preview'], ['source-view', 'Open source view', 'source'], ['split-view', 'Open live split view', 'split'], ['visual-view', 'Open experimental visual editor', 'visual']] as const) this.addCommand({ id, name, checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view) return false; if (!checking) view.setMode(mode); return true } })
    this.addCommand({ id: 'show-parse-issues', name: 'Show parse issues', checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view || (view.getMode() !== 'source' && view.getMode() !== 'split')) return false; return checking || view.showParseIssues() } })
    this.addCommand({ id: 'format-document', name: 'Format document', checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view?.file || (view.getMode() !== 'source' && view.getMode() !== 'split')) return false; if (!checking) view.formatDocument(); return true } })
    for (const [id, name, action] of [['fold-all', 'Fold all', 'all'], ['unfold-all', 'Unfold all', 'unfold'], ['fold-headings', 'Fold all headings', 'headings'], ['toggle-fold', 'Toggle fold', 'toggle']] as const) this.addCommand({ id, name, checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view?.file || (view.getMode() !== 'source' && view.getMode() !== 'split')) return false; return checking || view.foldSource(action) } })
    this.addCommand({ id: 'open-include', name: 'Open the included file', checkCallback: (checking) => this.app.workspace.getActiveViewOfType(CarveView)?.openInclude(checking) ?? false })
    this.addCommand({ id: 'copy-block-link', name: 'Copy link to this block', checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view?.file || (view.getMode() !== 'source' && view.getMode() !== 'split')) return false; if (!checking) void view.copyBlockLink(); return true } })
    this.addCommand({ id: 'search', name: 'Search files, headings, and tags', callback: () => new CarveSearchModal(this).open() })
    this.addCommand({ id: 'find-broken-links', name: 'Find broken links', callback: () => void this.findBrokenLinks() })
    this.addCommand({ id: 'open-review-marks', name: 'List notes with open review marks', callback: () => void this.openSideView(CARVE_REVIEW_MARKS_TYPE) })
    this.addCommand({ id: 'open-tasks', name: 'Open task list', callback: () => void this.openSideView(CARVE_TASKS_TYPE) })
    this.addCommand({ id: 'rename-tag', name: 'Rename tag', callback: () => pickTagToRename(this) })
    this.addCommand({ id: 'find-orphaned-notes', name: 'Find orphaned notes', callback: () => void this.findOrphanedNotes() })
    for (const [id, name, command] of [['superscript', 'Toggle superscript', toggleSuperscript], ['subscript', 'Toggle subscript', toggleSubscript], ['comment', 'Toggle comment', toggleComment], ['footnote', 'Insert footnote', insertFootnote]] as const) this.addCommand({ id, name, checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view || (view.getMode() !== 'source' && view.getMode() !== 'split')) return false; return checking || view.runSourceCommand(command) } })
    for (const [id, name, kind] of [['image', 'Insert image', 'image'], ['include', 'Include Carve note', 'include'], ['embed', 'Embed note', 'embed']] as const) this.addCommand({ id, name, checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view || (view.getMode() !== 'source' && view.getMode() !== 'split')) return false; return checking || view.pickSourceFile(kind) } })
    this.addCommand({ id: 'convert-wiki-note', name: 'Convert wiki links to :wiki (current note)', callback: () => void this.convertWikiLinks('note') })
    this.addCommand({ id: 'convert-wiki-vault', name: 'Convert wiki links to :wiki (whole vault)', callback: () => void this.convertWikiLinks('vault') })
    for (const [id, name, run] of [
      ['copy-flattened', 'Copy as a single document', (view: CarveView) => view.copyFlattened()],
      ['export-flattened', 'Export as a self-contained Carve file', (view: CarveView) => view.exportFlattened()],
      ['export-bundle', 'Export a bundle with every included file', (view: CarveView) => view.exportBundle()],
      ['copy-html', 'Copy as HTML', (view: CarveView) => view.copyHtml()],
      ['export-html', 'Export as HTML file', (view: CarveView) => view.exportHtml()],
      ['copy-markdown', 'Copy as Markdown', (view: CarveView) => view.copyMarkdown()],
      ['export-markdown', 'Export as Markdown', (view: CarveView) => view.exportMarkdown()],
    ] as const) this.addCommand({ id, name, checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view?.file) return false; if (!checking) void run(view); return true } })
    this.addCommand({ id: 'present', name: 'Present as slides', checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view?.file) return false; if (!checking) void view.present(); return true } })
    if (!Platform.isMobile) this.addCommand({ id: 'print', name: 'Print or save as PDF', checkCallback: (checking) => { const view = this.app.workspace.getActiveViewOfType(CarveView); if (!view?.file) return false; if (!checking) void view.printHtml(); return true } })
    this.scheduleStatus()
  }
  onunload(): void { if (this.statusTimer !== null) window.clearTimeout(this.statusTimer); this.wordItem?.doc.body.removeClass('carve-counting'); this.index.stop(); this.includeCache.clear() }

  scheduleStatus(): void {
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer)
    // A full parse costs about 90 ms per MB, so a big note waits for a longer pause in typing.
    const size = this.app.workspace.getActiveViewOfType(CarveView)?.getViewData().length ?? 0
    this.statusTimer = window.setTimeout(() => { this.statusTimer = null; this.refreshStatus() }, sourceLintDelay(size))
  }

  parseIssues(source: string): Diagnostic[] {
    if (source !== this.parsedSource) {
      this.parsedSource = source
      const parsed = parseWithDiagnostics(source)
      this.parsedDocument = parsed.tree
      this.parsedIssues = parsed.diagnostics.filter((entry) => entry.channel === 'parse' && !entry.code.startsWith('include-'))
    }
    return this.parsedIssues
  }

  private refreshStatus(): void {
    const view = this.app.workspace.getActiveViewOfType(CarveView)
    const source = view?.file ? view.getViewData() : ''
    if (source !== this.statusSource) { this.statusSource = source; this.statusIssues = view?.file ? view.parseIssues() : []; this.statusMarks = view?.file ? countReviewMarks(source, this.parsedSource === source ? this.parsedDocument ?? undefined : undefined) : 0 }
    if (this.statusIssues.length) { this.statusItem?.setText(`${this.statusIssues.length} Carve issue${this.statusIssues.length === 1 ? '' : 's'}`); this.statusItem?.show() }
    else this.statusItem?.hide()
    view?.setIssues(this.statusIssues)
    this.reviewItem?.setText(`${this.statusMarks} review mark${this.statusMarks === 1 ? '' : 's'}`)
    this.reviewItem?.toggle(this.statusMarks > 0)
    this.refreshWordCount(true)
  }

  /** Words in the active Carve note, or in its source selection; Obsidian's own counter reads raw source and is hidden meanwhile. */
  refreshWordCount(parse = false): void {
    const view = this.app.workspace.getActiveViewOfType(CarveView)
    this.wordItem?.doc.body.toggleClass('carve-counting', Boolean(view?.file))
    if (!view?.file) { this.wordItem?.hide(); return }
    const source = view.getViewData()
    if (source !== this.wordSource) {
      // A selection change can arrive before the debounced parse of an edit; the old segments' offsets no longer fit.
      if (parse) this.parseIssues(source)
      if (source !== this.parsedSource || !this.parsedDocument) return
      this.wordSource = source
      this.wordSegments = textSegments(this.parsedDocument, source)
    }
    const mode = view.getMode(), selection = mode === 'source' || mode === 'split' ? view.reviewSelection() : null
    const range = selection && selection.from !== selection.to ? selection : undefined
    this.wordItem?.setText(formatCount(countSegments(this.wordSegments, source, range)))
    this.wordItem?.show()
  }

  showIssues(): void { showIssueNotice(this.statusIssues) }

  /** Extension settings with the loaded citation library, for every render. */
  renderSettings(): RenderSettings { return this.bibliography ? { ...this.settings.extensions, bibliography: this.bibliography } : this.settings.extensions }

  /** Reads the CSL-JSON library the settings name; a problem is shown once until it changes. */
  async loadBibliography(notify = true): Promise<void> {
    const load = ++this.bibliographyLoad
    const path = this.settings.bibliographyPath === '' ? '' : normalizePath(this.settings.bibliographyPath)
    const file = path === '' ? null : this.app.vault.getAbstractFileByPath(path)
    let entries: CslEntry[] | undefined
    let error = ''
    if (path !== '' && !(file instanceof TFile)) error = 'file not found'
    else if (file instanceof TFile) {
      let text: string | null = null
      try { text = await this.app.vault.cachedRead(file) } catch (failure) { error = `could not be read: ${(failure as Error).message}` }
      if (text !== null) {
        const result = parseCslJson(text)
        entries = result.error && !result.entries.length ? undefined : result.entries
        error = result.error ?? ''
      }
    }
    // A later load, after another save or file change, owns the result.
    if (load !== this.bibliographyLoad) return
    this.bibliography = entries
    if (notify && error && error !== this.bibliographyError) new Notice(`Carve: citation library ${path}: ${error}`)
    this.bibliographyError = error
  }

  async loadSettings(): Promise<void> {
    const stored = (await this.loadData()) as Partial<CarveSettings> | null
    this.settings = { defaultMode: isViewMode(stored?.defaultMode) ? stored.defaultMode : DEFAULT_SETTINGS.defaultMode, updateLinksOnRename: stored?.updateLinksOnRename ?? DEFAULT_SETTINGS.updateLinksOnRename, convertPastedHtml: stored?.convertPastedHtml ?? true, reviewAuthorName: stored?.reviewAuthorName ?? '', templatePath: stored?.templatePath ?? '', newNoteFolder: stored?.newNoteFolder ?? '', includes: { ...DEFAULT_SETTINGS.includes, ...(stored?.includes ?? {}) }, bibliographyPath: stored?.bibliographyPath ?? '', extensions: { ...DEFAULT_EXTENSIONS, ...(stored?.extensions ?? {}) } }
  }

  private reviewTimer: number | null = null
  /** `now` after a review edit: cards must not keep offsets from before the edit. */
  refreshReview(now = false): void {
    if (this.reviewTimer !== null) window.clearTimeout(this.reviewTimer)
    const run = () => { this.reviewTimer = null; for (const leaf of this.app.workspace.getLeavesOfType(CARVE_REVIEW_TYPE)) if (leaf.view instanceof CarveReviewView) leaf.view.refresh() }
    if (now) run(); else this.reviewTimer = window.setTimeout(run, 300)
  }
  private reviewView(): CarveView | null { return this.app.workspace.getActiveViewOfType(CarveView) }
  renameTag(tag: string): Promise<void> { return renameTag(this, tag) }
  private async loadPropertyTypes(): Promise<void> {
    let types: Record<string, string> = {}
    const path = normalizePath(`${this.app.vault.configDir}/types.json`)
    try {
      const stored = JSON.parse(await this.app.vault.adapter.read(path)) as { types?: unknown }
      if (stored.types && typeof stored.types === 'object') types = Object.fromEntries(Object.entries(stored.types).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([key, type]) => [key.toLowerCase(), type]))
      // Obsidian matches property names without regard to case.
    } catch {
      // Only a removed file drops the assignments; a read during a partial write keeps the last good ones.
      if (await this.app.vault.adapter.exists(path)) return
    }
    if (JSON.stringify(types) === JSON.stringify(this.propertyTypes)) return
    this.propertyTypes = types
    // refreshLinks redraws the inspector, and waits while a property is being typed.
    for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) if (leaf.view instanceof CarveView) leaf.view.refreshLinks()
  }
  async openSideView(type: string): Promise<void> {
    let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(type)[0] ?? null
    if (!leaf) { leaf = this.app.workspace.getRightLeaf(false); await leaf?.setViewState({ type, active: true }) }
    if (leaf) await this.app.workspace.revealLeaf(leaf)
  }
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
    // Silent: the path setting saves on every keystroke.
    await this.loadBibliography(false)
    for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) { const view = leaf.view; if (view instanceof CarveView) view.redraw() }
  }

  /**
   * Re-render every reading view that included this path, or tried to: a
   * target that was missing is watched exactly so that creating it lands.
   */
  private invalidate(path: string): void {
    if (this.settings.bibliographyPath !== '' && path === normalizePath(this.settings.bibliographyPath)) void this.loadBibliography().then(() => { for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) if (leaf.view instanceof CarveView) leaf.view.redraw() })
    this.includeCache.invalidate(path)
    for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) {
      const view = leaf.view
      if (view instanceof CarveView && view.includes(path)) view.redraw()
    }
  }
  // One note at a time: a second call must see the path the first one took.
  private noteQueue: Promise<void> = Promise.resolve()
  private createCarveNote(parent: TFolder): Promise<void> {
    this.noteQueue = this.noteQueue.then(() => this.createCarveNoteNow(parent)).catch((error: unknown) => { console.error('Carve: create note', error); new Notice('Carve: could not create the note.') })
    return this.noteQueue
  }
  private async createCarveNoteNow(parent: TFolder): Promise<void> {
    let number = 0
    let path: string
    do { path = normalizePath(`${parent.path}/${number ? `Untitled ${number}` : 'Untitled'}.crv`); number++ } while (this.exists(path))
    await this.createNoteAt(path, false)
  }
  private async createNoteAt(path: string, newTab: boolean): Promise<void> {
    const created = (moment as unknown as () => { format(pattern: string): string })()
    const title = path.slice(path.lastIndexOf('/') + 1).replace(/\.crv$/i, '')
    const template = await this.readTemplate()
    const result = template === null ? { text: '', cursor: null, unknown: [] } : applyTemplate(template, { title, formatDate: (pattern) => created.format(pattern) })
    if (result.unknown.length) new Notice(`Carve: unknown template placeholder ${result.unknown.map((name) => `:tpl[${name}]`).join(', ')}`)
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    if (folder) {
      let current = ''
      for (const part of folder.split('/')) { current = current ? `${current}/${part}` : part; await this.makeFolder(current) }
    }
    const file = await this.app.vault.create(path, result.text)
    const leaf = this.app.workspace.getLeaf(newTab)
    await leaf.setViewState({ type: CARVE_VIEW_TYPE, state: { file: file.path, mode: 'source' }, active: true })
    if (leaf.view instanceof CarveView) leaf.view.placeCaret(result.cursor ?? result.text.length)
  }
  openWikiLink(target: string, sourcePath: string, newTab: boolean): Promise<void> {
    const clean = safeDecodeURIComponent(target)
    if (clean.startsWith('#')) return this.app.workspace.openLinkText(clean, sourcePath, newTab)
    const existing = this.resolveWiki(target, sourcePath)
    const parent = this.app.fileManager.getNewFileParent(sourcePath).path
    const path = missingWikiPath(clean, sourcePath, parent)
    if (existing || !path) return this.app.workspace.openLinkText(withCrvExtension(clean), sourcePath, newTab)
    this.noteQueue = this.noteQueue.then(async () => {
      const current = this.resolveWiki(target, sourcePath)
      if (current) { await this.app.workspace.openLinkText(withCrvExtension(clean), sourcePath, newTab); return }
      await this.createNoteAt(path, newTab)
    }).catch((error: unknown) => { console.error('Carve: create linked note', error); new Notice('Carve: could not create the linked note.') })
    return this.noteQueue
  }
  private newNoteParent(): TFolder {
    const folder = this.settings.newNoteFolder.trim()
    const configured = folder ? this.app.vault.getAbstractFileByPath(normalizePath(folder)) : null
    if (folder && !(configured instanceof TFolder)) new Notice(`Carve: folder ${folder} not found, using the default location.`)
    return configured instanceof TFolder ? configured : this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? '')
  }
  private async readTemplate(): Promise<string | null> {
    const path = this.settings.templatePath.trim()
    if (!path) return null
    const file = this.app.vault.getAbstractFileByPath(normalizePath(withCrvExtension(path)))
    if (file instanceof TFile) return this.app.vault.cachedRead(file)
    new Notice(`Carve: template ${path} not found, creating an empty note.`)
    return null
  }

  private conversionNotice(result: Conversion, path: string): void {
    const count = result.losses.length
    new Notice(count ? `Converted ${path} with ${count} losses: ${result.losses.slice(0, 3).join('; ')}` : `Converted ${path}.`)
  }
  private async convertMarkdownNote(file: TFile, replace: boolean): Promise<void> {
    try {
      const active = this.app.workspace.getActiveViewOfType(MarkdownView)
      const source = await currentConversionSource(file.path, active?.file?.path, active ? () => active.editor.getValue() : undefined, () => this.app.vault.read(file))
      const target = normalizePath(file.path.replace(/\.md$/i, '.crv'))
      if (replace && this.exists(target)) { new Notice(`Carve: ${target} already exists.`); return }
      const path = replace ? target : availableNotePath(target, (candidate) => this.exists(candidate))
      const result = markdownToCarve(source, { sourcePath: file.path, targetPath: path, resolvePath: (target) => this.app.metadataCache.getFirstLinkpathDest(target, file.path)?.path ?? null, resolve: (target) => {
        const found = this.app.metadataCache.getFirstLinkpathDest(target, file.path)
        if (!found) return null
        return found?.extension === 'md' && (!replace || found.path !== file.path) ? 'markdown' : 'carve'
      } })
      if (replace) {
        if (active?.file?.path === file.path) await active.save()
        await replaceConvertedNote(file, target, result.source, (note, path) => this.app.fileManager.renameFile(note, path), (note, content) => this.app.vault.modify(note, content))
        await this.app.workspace.getLeaf(false).openFile(file)
        this.conversionNotice(result, file.path)
      } else {
        const created = await this.app.vault.create(path, result.source)
        await this.app.workspace.getLeaf(false).openFile(created)
        this.conversionNotice(result, path)
      }
    } catch (error) { console.error('Carve: Markdown conversion', error); new Notice(`Carve: conversion failed: ${String(error)}`) }
  }
  /** Creates every converted note or none: the notes link to each other as if all of them exist. */
  private async createConvertedNotes(ready: { path: string; result: Conversion }[], skipped: number): Promise<void> {
    const taken = ready.filter((item) => this.exists(item.path))
    if (taken.length) { new Notice(`Carve: nothing converted, ${taken.map((item) => item.path).join(', ')} now exists.`); return }
    const created: TFile[] = []
    for (const item of ready) {
      try { created.push(await this.app.vault.create(item.path, item.result.source)) }
      catch (error) {
        console.error(`Carve: could not create ${item.path}`, error)
        const left: string[] = []
        for (const file of created) {
          const removed = await this.app.fileManager.trashFile(file).catch((trashError: unknown) => { console.error(`Carve: could not remove ${file.path}`, trashError); return false })
          if (!removed) left.push(file.path)
        }
        new Notice(left.length
          ? `Carve: could not create ${item.path}; these notes created before it could not be removed: ${left.join(', ')}.`
          : `Carve: could not create ${item.path}; the ${created.length} notes created before it were removed.`)
        return
      }
    }
    new Notice(`Converted ${created.length} notes; skipped ${skipped}.`)
  }
  private async convertMarkdownFolder(folder: TFolder): Promise<void> {
    const files = folder.children.filter((entry): entry is TFile => entry instanceof TFile && entry.extension === 'md')
    const buffers = new Map<string, Array<() => string>>()
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view
      if (view instanceof MarkdownView && view.file) buffers.set(view.file.path, [...(buffers.get(view.file.path) ?? []), () => view.editor.getValue()])
    }
    const eligible = files.filter((file) => !this.exists(normalizePath(file.path.replace(/\.md$/i, '.crv'))))
    const { sources, failed } = await readFolderConversionSources(eligible, buffers, (file) => this.app.vault.read(file))
    for (const file of failed) console.error(`Carve: could not read ${file.path}`)
    let skipped = files.length - sources.length
    const ready: { file: TFile; result: Conversion; path: string }[] = []
    const converting = new Set(sources.map(({ file }) => file.path))
    for (const { file, source } of sources) {
      const path = normalizePath(file.path.replace(/\.md$/i, '.crv'))
      const result = markdownToCarve(source, { sourcePath: file.path, resolvePath: (target) => this.app.metadataCache.getFirstLinkpathDest(target, file.path)?.path ?? null, resolve: (target) => {
        const found = this.app.metadataCache.getFirstLinkpathDest(target, file.path)
        if (!found) return null
        return found?.extension === 'md' && (!converting.has(found.path) || this.exists(normalizePath(found.path.replace(/\.md$/i, '.crv')))) ? 'markdown' : 'carve'
      } })
      ready.push({ file, result, path })
    }
    const report = [`${ready.length} notes to convert; ${skipped} skipped because a target exists or a file could not be read.`, `${ready.filter((item) => item.result.losses.length).length} notes report losses.`, ...folderLossLines(ready.map((item) => ({ path: item.file.path, losses: item.result.losses })))]
    const modal = new Modal(this.app)
    modal.titleEl.setText('Convert Markdown notes to Carve')
    modal.contentEl.createEl('pre', { cls: 'carve-wiki-report', text: report.join('\n') })
    const actions = modal.contentEl.createDiv({ cls: 'carve-construct-actions' })
    actions.createEl('button', { text: 'Cancel' }).addEventListener('click', () => modal.close())
    actions.createEl('button', { text: 'Convert', cls: 'mod-cta' }).addEventListener('click', () => { modal.close(); void this.createConvertedNotes(ready, skipped) })
    modal.open()
  }

  private async convertWikiLinks(scope: 'note' | 'vault'): Promise<void> {
    const active = this.app.workspace.getActiveViewOfType(CarveView)
    const files = scope === 'note' ? active?.file ? [active.file] : [] : this.app.vault.getFiles().filter((file) => file.extension === 'crv')
    if (!files.length) { new Notice('Open a Carve note to convert its wiki links.'); return }
    const noteSources = new Map<string, string>()
    for (const note of this.app.vault.getFiles().filter((entry) => entry.extension === 'crv')) {
      const open = this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE).map((leaf) => leaf.view).find((view) => view instanceof CarveView && view.file?.path === note.path)
      try { noteSources.set(note.path, open instanceof CarveView ? open.getViewData() : await this.app.vault.cachedRead(note)) } catch { /* An unreadable target keeps its legacy heading embed. */ }
    }
    const report: string[] = []
    for (const file of files) {
      try {
        const cached = await this.app.vault.cachedRead(file)
        const views = this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE).map((leaf) => leaf.view).filter((candidate): candidate is CarveView => candidate instanceof CarveView && candidate.file?.path === file.path)
        const view = scope === 'note' ? active : preferChangedWikiBuffer(views, cached)
        const source = view?.getViewData() ?? cached
        const resolveHeadingId = (target: string, heading: string): string | null => {
          const note = this.resolveCarve(target, file.path)
          const text = note ? noteSources.get(note.path) : undefined
          return text === undefined ? null : headingIdFromSource(text, heading)
        }
        const resolveIncludePath = (target: string): string | null => {
          const note = this.resolveWiki(target, file.path)
          return note ? includePathForWikiTarget(target, file.path, note.path) : null
        }
        const result = convertLegacyWiki(source, resolveHeadingId, resolveIncludePath)
        if (result.edits.length) {
          if (view) { view.rewriteSource((current) => convertLegacyWikiEdits(current, resolveHeadingId, resolveIncludePath)); await view.save() }
          else await this.app.vault.process(file, (current) => convertLegacyWiki(current, resolveHeadingId, resolveIncludePath).text)
        }
        report.push(`${file.path}: ${result.simple} U-423, ${result.labeled} U-424, ${result.includes} includes, ${result.inlineEmbeds} inline embeds, ${result.unresolvedEmbeds} unresolved embeds, ${result.labeledEmbeds} labeled embeds`)
      } catch (error) { report.push(`${file.path}: error: ${String(error)}`) }
    }
    const modal = new Modal(this.app)
    modal.titleEl.setText('Convert wiki links to :wiki')
    modal.contentEl.createEl('pre', { cls: 'carve-wiki-report', text: report.join('\n') })
    modal.open()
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
      const found = [...paths].filter((path) => path.split('/').at(-1)!.toLowerCase() === basename)
      return found.length === 1 ? found[0] : null
    }
    const beforeAt = resolver(oldPath, newPath)
    // Inside the renamed note a link meant what it meant from the note's old folder.
    const before = (target: string, sourcePath: string): string | null => beforeAt(target, sourcePath === newPath ? oldPath : sourcePath)
    // The renamed file counts as present even if a later rename already moved it on.
    const after = resolver(newPath, oldPath)
    const renamedFile = this.app.vault.getAbstractFileByPath(newPath)
    let renamedSource: string | null = null
    if (renamedFile instanceof TFile && renamedFile.extension === 'crv') {
      const view = this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE).map((leaf) => leaf.view).find((candidate) => candidate instanceof CarveView && candidate.file?.path === newPath)
      try { renamedSource = view instanceof CarveView ? view.getViewData() : await this.app.vault.cachedRead(renamedFile) } catch { /* An unreadable target keeps its legacy heading embed. */ }
    }
    const edits = (source: string, path: string): LinkEdit[] => renamedLinkEdits(source, wikilinkMatches(source), path, oldPath, newPath, before, after, (target) => resolveVaultPath(target, path === newPath ? oldPath : path), (heading) => renamedSource === null ? null : headingIdFromSource(renamedSource, heading))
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
      if ((!cached.includes('[[') && !cached.includes(':wiki[') && !cached.includes('{{') && !cached.includes('](') && !cached.includes(']:')) || rewrite(cached, file.path) === cached) continue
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
  resolveWiki(target: string, sourcePath: string, names?: Map<string, TFile | null>): TFile | null {
    const clean = safeDecodeURIComponent(target).split('#', 1)[0] ?? ''
    return /\.[a-z0-9]+$/i.test(clean) && !/\.crv$/i.test(clean) ? this.app.metadataCache.getFirstLinkpathDest(clean, sourcePath) : this.findCarve(clean, sourcePath, names)
  }
  async openCarve(path: string, offset?: number): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(normalizePath(path))
    if (!(file instanceof TFile)) return
    if (offset !== undefined) {
      // The offset comes from the buffer the audit read, which may be an unsaved one in another leaf.
      const views = this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE).map((leaf) => leaf.view).filter((view): view is CarveView => view instanceof CarveView && view.file === file)
      const open = preferChangedWikiBuffer(views, await this.app.vault.cachedRead(file))
      if (open) { this.app.workspace.setActiveLeaf(open.leaf, { focus: true }); open.revealOffset(offset); return }
    }
    const leaf = this.app.workspace.getLeaf(false)
    await leaf.openFile(file)
    if (offset !== undefined && leaf.view instanceof CarveView) leaf.view.revealOffset(offset)
  }
  private resolvedPath = (target: string, sourcePath: string): string | null => this.resolveWiki(target, sourcePath)?.path ?? null
  async indexOpenNotes(): Promise<void> {
    const open = new Map<TFile, CarveView[]>()
    for (const leaf of this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE)) if (leaf.view instanceof CarveView && leaf.view.file) open.set(leaf.view.file, [...open.get(leaf.view.file) ?? [], leaf.view])
    for (const [file, views] of open) { const view = preferChangedWikiBuffer(views, await this.app.vault.cachedRead(file)); if (view) this.index.update(file.path, view.getViewData()) }
  }
  private async findBrokenLinks(): Promise<void> {
    await this.indexOpenNotes()
    const broken = brokenLinks(this.index.all(), this.resolvedPath)
    if (!broken.length) { new Notice('Carve: no broken links.'); return }
    new LinkAuditModal(this, broken.map((link) => ({ path: link.path, offset: link.offset, text: link.target, note: `${link.path}:${link.line}${link.embed ? ' (embed)' : ''}` })), `${broken.length} broken link${broken.length === 1 ? '' : 's'}`).open()
  }
  private async findOrphanedNotes(): Promise<void> {
    await this.indexOpenNotes()
    const { resolvedLinks } = this.app.metadataCache
    const indexed = this.index.all()
    const fromOther = new Set(Object.entries(resolvedLinks).filter(([source]) => !indexed.has(source)).flatMap(([source, targets]) => Object.keys(targets).filter((target) => target !== source)))
    const includePath = (target: string, sourcePath: string): string | null => { const path = resolveVaultPath(target, sourcePath); return path !== null && this.app.vault.getAbstractFileByPath(path) instanceof TFile ? path : null }
    const orphans = orphanedNotes(this.index.all(), this.resolvedPath, includePath, (path) => fromOther.has(path))
    if (!orphans.length) { new Notice('Carve: no orphaned notes.'); return }
    new LinkAuditModal(this, orphans.map((path) => ({ path, text: path.split('/').at(-1)?.replace(/\.crv$/i, '') ?? path, note: path })), `${orphans.length} orphaned note${orphans.length === 1 ? '' : 's'}`).open()
  }
  /** `names` keeps the vault scan for a basename while many targets are resolved in one go. */
  resolveCarve(target: string, sourcePath: string, names?: Map<string, TFile | null>): TFile | null {
    return this.findCarve(safeDecodeURIComponent(target).split('#', 1)[0] ?? '', sourcePath, names)
  }
  /** `clean` is a decoded path: a second decoding would turn a name that holds `%20` into another one. */
  private findCarve(clean: string, sourcePath: string, names?: Map<string, TFile | null>): TFile | null {
    const wanted = withCrvExtension(clean)
    for (const candidate of linkCandidates(wanted, sourcePath)) { const file = this.app.vault.getAbstractFileByPath(candidate); if (file instanceof TFile) return file }
    if (wanted.startsWith('/')) return null
    const basename = wanted.split('/').at(-1)?.toLocaleLowerCase() ?? ''
    const known = names?.get(basename)
    if (known !== undefined) return known
    // Only a basename one Carve file has: picking among several would depend on vault order.
    const matches = this.app.vault.getFiles().filter((file) => file.extension === 'crv' && file.name.toLocaleLowerCase() === basename)
    const only = matches.length === 1 ? matches[0] : null
    names?.set(basename, only)
    return only
  }
}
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
    const source = view.getViewData()
    const items = collectReviewItems(source)
    if (!items.length) { root.createEl('p', { text: 'No changes or comments in this note.' }); return }
    for (const item of items) this.card(root, view, item, source)
  }
  private card(root: HTMLElement, view: CarveView, item: ReviewItem, source: string): void {
    // A card's offsets count in the text it was drawn from, and the redraw after an edit is delayed.
    const current = (): boolean => {
      if (view.getViewData() === source) return true
      this.refresh()
      new Notice('Carve: the note changed, so the review panel was updated. Try again.')
      return false
    }
    const apply = (edit: ReviewEdit): void => { if (current()) view.applyReview([edit]) }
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
    card.addEventListener('click', () => { if ((view.getReviewMode() === 'source' || view.getReviewMode() === 'split') && current()) view.selectReview(item.from, item.markTo) })
    if (view.getReviewMode() === 'visual') return
    const actions = card.createDiv({ cls: 'carve-review-actions' })
    const button = (label: string, run: () => void, cls?: string): HTMLButtonElement => { const el = actions.createEl('button', { text: label, cls }); el.addEventListener('click', (event) => { event.stopPropagation(); run() }); return el }
    if (item.kind === 'comment') button('Resolve', () => apply(reviewEdit(item, 'resolve')), 'mod-cta')
    else { button('Accept', () => apply(reviewEdit(item, 'accept')), 'mod-cta'); button('Reject', () => apply(reviewEdit(item, 'reject'))) }
    const reply = button('Reply', () => {
      reply.disabled = true
      const form = card.createDiv({ cls: 'carve-review-form' })
      form.addEventListener('click', (event) => event.stopPropagation())
      const box = form.createEl('textarea', { attr: { 'aria-label': 'Reply', rows: '3' } })
      const error = form.createEl('p', { cls: 'carve-review-error' })
      const row = form.createDiv({ cls: 'carve-review-actions' })
      row.createEl('button', { text: 'Save', cls: 'mod-cta' }).addEventListener('click', () => { const edit = replyEdit(item, box.value.trim(), this.plugin.settings.reviewAuthorName); if (edit instanceof Error) error.setText(edit.message); else if (current()) view.applyReview([edit]); else { root.createEl('p', { cls: 'carve-review-error', text: 'Reply not saved:' }); root.createDiv({ cls: 'carve-review-form' }).createEl('textarea', { attr: { 'aria-label': 'Reply not saved', readonly: '', rows: '3' } }).value = box.value } })
      row.createEl('button', { text: 'Cancel' }).addEventListener('click', () => { form.remove(); reply.disabled = false })
      box.focus()
    })
  }
}
