import { Modal, sanitizeHTMLToDom, type App } from 'obsidian'
import { isDomInstance, markRichClasses, parseTrustedHtml, renderedFragment } from './dom-html.js'
import { textInputModal } from './text-input-modal.js'
import { appendOpaqueConstruct, editOpaqueWithPrompts, opaqueBlock, renderOpaqueConstruct, sourceToVisualDocument, updateOpaqueConstruct, visualHtmlToSource, type OpaqueConstruct } from './wysiwyg.js'
import { addTableColumn, addTableRow, alignTableColumn, createTable, deleteTableColumn, deleteTableRow, ensureCellPlaceholder, ensureTablePlaceholders, focusCell, isSimpleTable, moveTableColumn, moveTableRow, parseTableSize, selectionCell, setTableCaption, sortTableColumn, tableCellRectangle, tableCellsToTsv, toggleTableHeader, toggleTableHeaderAxis } from './visual-table.js'
import { applyVisualInputRule, backspaceVisualListItem, normalizeVisualTaskCaret, visualTaskCaretKey, clearVisualFormatting, continueVisualList, formatVisualBlock, indentVisualListItem, insertFormattedText, insertPlainText, insertSanitizedHtml, insertVisualLink, insertVisualRule, toggleVisualList, toggleVisualTask, toggleVisualTaskAtSelection, unlinkVisualSelection, wrapVisualSelection } from './visual-editing.js'
import { captureVisualSnapshot, restoreVisualSnapshot, type VisualSnapshot } from './visual-history.js'
import type { ExtensionSettings } from './standard-extensions.js'

declare global { interface HTMLElementTagNameMap { 'carve-opaque': HTMLElement } }

export interface VisualHost {
  app: App
  contentEl: HTMLElement
  source: string
  visualOriginal: string
  saveTimer: number | null
  visualCleanup: (() => void) | null
  plugin: { scheduleStatus(): void; settings: { extensions: ExtensionSettings } }
  decorateVisualRich(root: HTMLElement): Promise<void>
  requestSave(): void
  draw(): Promise<void>
}

class CarveConstructModal extends Modal {
  constructor(app: App, private item: OpaqueConstruct, private save: (source: string) => void, private extensions: ExtensionSettings) { super(app) }
  onOpen(): void {
    this.titleEl.setText(`Edit ${this.item.kind.replace(/_/g, ' ')}`)
    this.contentEl.addClass('carve-construct-editor')
    const editor = this.contentEl.createEl('textarea', { attr: { 'aria-label': 'Exact Carve source', rows: '10', spellcheck: 'false' } })
    editor.value = this.item.source
    this.contentEl.createDiv({ cls: 'carve-construct-preview-label', text: 'Live preview' })
    const preview = this.contentEl.createDiv({ cls: ['carve-construct-preview', 'markdown-rendered'], attr: { role: 'status', 'aria-live': 'polite', 'aria-label': 'Construct preview' } })
    const update = (): void => { preview.replaceChildren(renderedFragment(renderOpaqueConstruct({ ...this.item, source: editor.value }, this.extensions), sanitizeHTMLToDom)) }
    editor.addEventListener('input', update); update()
    const actions = this.contentEl.createDiv({ cls: 'carve-construct-actions' })
    const cancel = actions.createEl('button', { text: 'Cancel', attr: { type: 'button' } }); cancel.addEventListener('click', () => this.close())
    const save = actions.createEl('button', { text: 'Save', cls: 'mod-cta', attr: { type: 'button' } })
    save.addEventListener('click', () => { this.save(editor.value); this.close() })
    editor.addEventListener('keydown', (event) => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); save.click() } })
    editor.focus(); editor.setSelectionRange(0, editor.value.length)
  }
}

export function mountVisualEditor(host: VisualHost): void {
  new VisualEditorSession(host).mount()
}

class VisualEditorSession {
  private readonly visual: ReturnType<typeof sourceToVisualDocument>
  private readonly shell: HTMLDivElement
  private readonly toolbar: HTMLDivElement
  private readonly surface: HTMLElement
  private readonly status: HTMLDivElement
  private readonly history: VisualSnapshot[]
  private historyIndex = 0
  private readonly commandButtons = new Map<string, HTMLButtonElement>()
  private readonly pendingFormats = new Set<string>()
  private tableTools!: HTMLDivElement
  private quickTableTools!: HTMLDivElement
  private undo!: HTMLButtonElement
  private redo!: HTMLButtonElement
  private activeTableCell: HTMLTableCellElement | null = null
  private tableSelectionAnchor: HTMLTableCellElement | null = null
  private selectedTableCells: HTMLTableCellElement[] = []

  constructor(private readonly host: VisualHost) {
    host.visualOriginal = host.source
    this.visual = sourceToVisualDocument(host.source, host.plugin.settings.extensions)
    this.shell = host.contentEl.createDiv({ cls: 'carve-visual-shell' })
    this.toolbar = this.shell.createDiv({ cls: 'carve-visual-toolbar', attr: { role: 'toolbar', 'aria-label': 'Visual formatting' } })
    this.surface = this.shell.createEl('article', { cls: ['carve-visual-editor', 'markdown-rendered'], attr: { contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Carve visual editor', spellcheck: 'true' } })
    this.surface.replaceChildren(parseTrustedHtml(this.visual.html, this.surface.ownerDocument))
    void host.decorateVisualRich(this.surface)
    ensureTablePlaceholders(this.surface)
    this.status = this.shell.createDiv({ cls: 'carve-visual-status', attr: { role: 'status', 'aria-live': 'polite' } })
    this.history = [captureVisualSnapshot(this.surface)]
  }

  mount(): void {
    this.lockIfLossy()
    this.installInlineButtons()
    this.installLinkAndHistoryButtons()
    this.installAdvancedButtons()
    this.installTableActions()
    this.installTableUtilities()
    this.installInputEvents()
    this.installSelectionEvents()
    this.installOpaqueEvents()
    this.installKeyboardEvents()
    this.setInitialStatus()
    this.updateTableTools()
    this.surface.focus()
  }

  private lockIfLossy(): void {
    if (!this.visual.semanticLoss) return
    this.surface.contentEditable = 'false'
    this.shell.addClass('is-visual-locked')
    const unlock = this.toolbar.createEl('button', { text: 'Enable lossy editing', cls: 'carve-visual-unlock', attr: { type: 'button' } })
    unlock.addEventListener('click', () => {
      this.surface.contentEditable = 'true'; this.shell.removeClass('is-visual-locked'); unlock.remove()
      this.status.setText('Lossy editing enabled for this session. Revert source remains available.'); this.surface.focus()
    })
  }

  private sync(recordHistory = true): void {
    markRichClasses(this.surface)
    if (recordHistory && this.history[this.historyIndex]?.html !== this.surface.innerHTML) {
      this.history.splice(this.historyIndex + 1)
      this.history.push(captureVisualSnapshot(this.surface))
      this.historyIndex = this.history.length - 1
    }
    const result = visualHtmlToSource(this.surface.innerHTML, this.visual.frontmatter, this.visual.opaque)
    this.host.source = result.source
    this.host.plugin.scheduleStatus()
    this.status.setText(result.diagnostics.length ? `Imported with ${result.diagnostics.length} conversion warning(s).` : 'Saved as Carve source.')
    this.status.toggleClass('is-warning', result.diagnostics.length > 0)
    if (this.host.saveTimer !== null) window.clearTimeout(this.host.saveTimer)
    this.host.saveTimer = window.setTimeout(() => { this.host.requestSave(); this.host.saveTimer = null }, 250)
    this.updateTableTools()
  }

  private savedRange(): Range | null {
    const selection = this.surface.ownerDocument.getSelection()
    return selection?.rangeCount && this.surface.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null
  }

  private restoreRange(range: Range | null): void {
    if (!range) return
    const selection = this.surface.ownerDocument.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }

  private inlineCommand(tag: string): boolean {
    const selection = this.surface.ownerDocument.getSelection()
    if (selection?.isCollapsed && this.surface.contains(selection.anchorNode)) {
      if (this.pendingFormats.has(tag)) this.pendingFormats.delete(tag); else this.pendingFormats.add(tag)
      this.updateTableTools()
      return true
    }
    return wrapVisualSelection(this.surface, tag)
  }

  private installInlineButtons(): void {
    const commands: Array<[string, string, () => boolean, string?]> = [
      ['B', 'Bold', () => this.inlineCommand('strong'), 'strong'], ['I', 'Italic', () => this.inlineCommand('em'), 'em'], ['U', 'Underline', () => this.inlineCommand('u'), 'u'], ['S', 'Strikethrough', () => this.inlineCommand('s'), 's'],
      ['P', 'Paragraph', () => formatVisualBlock(this.surface, 'p'), 'p'], ['H1', 'Heading 1', () => formatVisualBlock(this.surface, 'h1'), 'h1'], ['H2', 'Heading 2', () => formatVisualBlock(this.surface, 'h2'), 'h2'], ['H3', 'Heading 3', () => formatVisualBlock(this.surface, 'h3'), 'h3'], ['H4', 'Heading 4', () => formatVisualBlock(this.surface, 'h4'), 'h4'], ['H5', 'Heading 5', () => formatVisualBlock(this.surface, 'h5'), 'h5'], ['H6', 'Heading 6', () => formatVisualBlock(this.surface, 'h6'), 'h6'], ['<>', 'Code block', () => formatVisualBlock(this.surface, 'pre'), 'pre'],
      ['x²', 'Superscript', () => this.inlineCommand('sup'), 'sup'], ['x₂', 'Subscript', () => this.inlineCommand('sub'), 'sub'], ['•', 'Bulleted list', () => toggleVisualList(this.surface, false), 'ul'], ['1.', 'Numbered list', () => toggleVisualList(this.surface, true), 'ol'], ['☐', 'Task list', () => toggleVisualTaskAtSelection(this.surface)], ['❯', 'Block quote', () => formatVisualBlock(this.surface, 'blockquote'), 'blockquote'],
      ['`c`', 'Inline code', () => this.inlineCommand('code'), 'code'], ['=', 'Highlight', () => this.inlineCommand('mark'), 'mark'],
      ['―', 'Horizontal rule', () => insertVisualRule(this.surface)], ['Tx', 'Remove formatting', () => clearVisualFormatting(this.surface)],
    ]
    for (const [caption, label, command, activeTag] of commands) {
      const button = this.toolbar.createEl('button', { text: caption, attr: { type: 'button', 'aria-label': label, title: label } })
      button.addEventListener('mousedown', (event) => {
        event.preventDefault()
        if (command()) this.sync(); else this.status.setText('Select compatible content first.')
        this.surface.focus()
      })
      if (activeTag) this.commandButtons.set(activeTag, button)
    }
  }

  private restoreHistory(direction: -1 | 1): void {
    const next = this.historyIndex + direction
    if (next < 0 || next >= this.history.length) return
    this.historyIndex = next
    restoreVisualSnapshot(this.surface, this.history[next])
    void this.host.decorateVisualRich(this.surface)
    ensureTablePlaceholders(this.surface)
    this.sync(false)
  }

  private installLinkAndHistoryButtons(): void {
    const link = this.toolbar.createEl('button', { text: 'Link', attr: { type: 'button', title: 'Create link' } })
    link.addEventListener('mousedown', (event) => { void (async () => {
      event.preventDefault()
      const range = this.savedRange()
      const url = await textInputModal(this.host.app, 'Link URL')
      if (!url) return
      const label = range?.collapsed ? await textInputModal(this.host.app, 'Link text', url) : null
      this.restoreRange(range)
      if (insertVisualLink(this.surface, url, label ?? url)) this.sync()
      this.surface.focus()
    })() })
    const unlink = this.toolbar.createEl('button', { text: 'Unlink', attr: { type: 'button', title: 'Remove link' } })
    unlink.addEventListener('mousedown', (event) => { event.preventDefault(); if (unlinkVisualSelection(this.surface)) this.sync(); this.surface.focus() })
    this.undo = this.toolbar.createEl('button', { text: 'Undo', attr: { type: 'button' } })
    this.undo.addEventListener('mousedown', (event) => { event.preventDefault(); this.restoreHistory(-1); this.surface.focus() })
    this.redo = this.toolbar.createEl('button', { text: 'Redo', attr: { type: 'button' } })
    this.redo.addEventListener('mousedown', (event) => { event.preventDefault(); this.restoreHistory(1); this.surface.focus() })
  }

  private addAdvancedButton(label: string, kind: string, source: string): void {
    const button = this.toolbar.createEl('button', { text: label, attr: { type: 'button', title: `Insert ${kind}`, 'aria-label': `Insert ${kind}` } })
    button.addEventListener('mousedown', (event) => {
      event.preventDefault()
      const range = this.savedRange()
      const created = appendOpaqueConstruct(this.visual.opaque, kind, source, this.host.source)
      const island = createFragment().createEl('carve-opaque')
      island.className = `carve-visual-opaque ${opaqueBlock(created.item) ? 'is-block' : 'is-inline'}`
      island.dataset.carveOpaque = String(created.index)
      island.contentEditable = 'false'; island.setAttribute('role', 'button'); island.tabIndex = 0
      island.setAttribute('aria-label', `Edit ${kind} construct`)
      island.title = 'Double-click for live source editing; Enter for structured fields'
      island.replaceChildren(parseTrustedHtml(renderOpaqueConstruct(created.item, this.host.plugin.settings.extensions), island.ownerDocument))
      const anchor = isDomInstance(range?.commonAncestorContainer, Element) ? range.commonAncestorContainer : range?.commonAncestorContainer.parentElement
      const block = anchor?.closest('p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,pre,table')
      if (opaqueBlock(created.item) && block && this.surface.contains(block)) block.after(island)
      else if (range) { range.deleteContents(); range.insertNode(island) }
      else this.surface.append(island)
      void this.host.decorateVisualRich(island)
      this.sync(); island.focus(); this.status.setText(`${kind} inserted.`); this.openOpaqueEditor(island)
    })
  }

  private installAdvancedButtons(): void {
    this.addAdvancedButton('Math', 'math', '$`x + y`')
    this.addAdvancedButton('Diagram', 'mermaid', '```mermaid\ngraph TD\nA --> B\n```')
    this.addAdvancedButton('Callout', 'admonition', '::: note "Note"\nWrite here.\n:::')
    this.addAdvancedButton('Footnote', 'footnote', '[^note]: Footnote text')
  }

  private clearCellSelection(): void {
    for (const cell of this.selectedTableCells) { cell.removeClass('is-carve-selected'); cell.removeAttribute('aria-selected') }
    this.selectedTableCells = []
  }

  private runTableAction(action: (cell: HTMLTableCellElement) => HTMLTableCellElement | null): void {
    const cell = selectionCell(this.surface) ?? this.activeTableCell
    if (!cell) return
    if (!isSimpleTable(cell.closest('table')!)) {
      this.status.setText('Merged cells are protected from structural table edits; use Source view.')
      this.status.addClass('is-warning'); return
    }
    this.clearCellSelection()
    const target = action(cell)
    if (!target) { this.status.setText('That table operation is unavailable at this boundary.'); this.status.addClass('is-warning'); return }
    focusCell(target)
    this.sync()
    this.updateTableTools()
  }

  private tableAction(label: string, action: (cell: HTMLTableCellElement) => HTMLTableCellElement | null): void {
    const button = this.tableTools.createEl('button', { text: label, attr: { type: 'button', title: label } })
    button.addEventListener('mousedown', (event) => { event.preventDefault(); this.runTableAction(action) })
  }

  private quickAction(label: string, title: string, action: (cell: HTMLTableCellElement) => HTMLTableCellElement | null): void {
    const button = this.quickTableTools.createEl('button', { text: label, attr: { type: 'button', title, 'aria-label': title } })
    button.addEventListener('mousedown', (event) => { event.preventDefault(); this.runTableAction(action) })
  }

  private installTableActions(): void {
    this.tableTools = this.toolbar.createDiv({ cls: 'carve-table-tools', attr: { role: 'group', 'aria-label': 'Table editing' } })
    this.tableAction('↑ Row', (cell) => addTableRow(cell, 'before')?.cells[cell.cellIndex] ?? null)
    this.tableAction('↓ Row', (cell) => addTableRow(cell, 'after')?.cells[cell.cellIndex] ?? null)
    this.tableAction('← Col', (cell) => addTableColumn(cell, 'before')[(cell.parentElement as HTMLTableRowElement).rowIndex] ?? null)
    this.tableAction('→ Col', (cell) => addTableColumn(cell, 'after')[(cell.parentElement as HTMLTableRowElement).rowIndex] ?? null)
    this.tableAction('− Row', (cell) => { const next = (cell.parentElement?.nextElementSibling ?? cell.parentElement?.previousElementSibling)?.children[cell.cellIndex] as HTMLTableCellElement | undefined; return deleteTableRow(cell) ? next ?? null : null })
    this.tableAction('− Col', (cell) => { const row = cell.parentElement as HTMLTableRowElement; const next = row.cells[cell.cellIndex + 1] ?? row.cells[cell.cellIndex - 1]; return deleteTableColumn(cell) ? next ?? null : null })
    this.tableAction('↑ Move', (cell) => moveTableRow(cell, 'before'))
    this.tableAction('↓ Move', (cell) => moveTableRow(cell, 'after'))
    this.tableAction('← Move', (cell) => moveTableColumn(cell, 'before'))
    this.tableAction('→ Move', (cell) => moveTableColumn(cell, 'after'))
    this.tableAction('A→Z', (cell) => sortTableColumn(cell))
    this.tableAction('Z→A', (cell) => sortTableColumn(cell, true))
    this.tableAction('Align ←', (cell) => alignTableColumn(cell, 'left'))
    this.tableAction('Align ↔', (cell) => alignTableColumn(cell, 'center'))
    this.tableAction('Align →', (cell) => alignTableColumn(cell, 'right'))
    this.tableAction('Cell header', (cell) => toggleTableHeader(cell))
    this.tableAction('Row header', (cell) => toggleTableHeaderAxis(cell, 'row'))
    this.tableAction('Column header', (cell) => toggleTableHeaderAxis(cell, 'column'))
    this.quickTableTools = this.shell.createDiv({ cls: 'carve-table-quick-tools', attr: { role: 'group', 'aria-label': 'Quick table insertion' } })
    this.quickAction('+↑', 'Insert row above', (cell) => addTableRow(cell, 'before')?.cells[cell.cellIndex] ?? null)
    this.quickAction('+↓', 'Insert row below', (cell) => addTableRow(cell, 'after')?.cells[cell.cellIndex] ?? null)
    this.quickAction('+←', 'Insert column left', (cell) => addTableColumn(cell, 'before')[(cell.parentElement as HTMLTableRowElement).rowIndex] ?? null)
    this.quickAction('+→', 'Insert column right', (cell) => addTableColumn(cell, 'after')[(cell.parentElement as HTMLTableRowElement).rowIndex] ?? null)
  }

  private installTableUtilities(): void {
    const clearCells = this.tableTools.createEl('button', { text: 'Clear cells', attr: { type: 'button', title: 'Clear selected cells' } })
    clearCells.addEventListener('mousedown', (event) => {
      event.preventDefault()
      const targets = this.selectedTableCells.length ? this.selectedTableCells : this.activeTableCell ? [this.activeTableCell] : []
      if (!targets.length) return
      for (const cell of targets) { cell.textContent = ''; ensureCellPlaceholder(cell) }
      this.clearCellSelection(); this.sync()
      this.status.setText(`${targets.length} table cell${targets.length === 1 ? '' : 's'} cleared.`)
      this.updateTableTools()
    })
    const copyCells = this.tableTools.createEl('button', { text: 'Copy cells', attr: { type: 'button', title: 'Copy selected cells as tab-separated text' } })
    copyCells.addEventListener('mousedown', (event) => {
      event.preventDefault()
      const targets = this.selectedTableCells.length ? this.selectedTableCells : this.activeTableCell ? [this.activeTableCell] : []
      const text = tableCellsToTsv(targets)
      if (!text) return
      void navigator.clipboard.writeText(text).then(() => this.status.setText(`${targets.length} cell${targets.length === 1 ? '' : 's'} copied.`), () => {
        this.status.setText('Clipboard access was unavailable.'); this.status.addClass('is-warning')
      })
    })
    this.installTableCaption()
    this.installTableInsertion()
    const revert = this.toolbar.createEl('button', { text: 'Revert source', cls: 'carve-visual-revert', attr: { type: 'button', title: 'Discard this visual editing session' } })
    revert.addEventListener('click', () => { this.host.source = this.host.visualOriginal; this.host.requestSave(); void this.host.draw() })
  }

  private installTableCaption(): void {
    const caption = this.tableTools.createEl('button', { text: 'Caption', attr: { type: 'button' } })
    caption.addEventListener('mousedown', (event) => { void (async () => {
      event.preventDefault()
      const cell = selectionCell(this.surface)
      const table = cell?.closest('table')
      if (!table) return
      const text = await textInputModal(this.host.app, 'Table caption (leave empty to remove)', table.caption?.textContent ?? '')
      if (text === null) return
      setTableCaption(table, text); this.sync(); this.updateTableTools()
    })() })
  }

  private installTableInsertion(): void {
    const insertTable = this.toolbar.createEl('button', { text: 'Table', attr: { type: 'button', title: 'Insert 2 × 2 table' } })
    insertTable.addEventListener('mousedown', (event) => { void (async () => {
      event.preventDefault()
      const range = this.savedRange()
      const size = parseTableSize(await textInputModal(this.host.app, 'Table size (rows × columns)', '2 × 2'))
      if (!size) return
      const table = createTable(...size)
      const anchor = isDomInstance(range?.commonAncestorContainer, Element) ? range.commonAncestorContainer : range?.commonAncestorContainer.parentElement
      const block = anchor?.closest('p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,pre,table')
      if (block && this.surface.contains(block)) block.after(table); else this.surface.append(table)
      focusCell(table.rows[0]?.cells[0]); this.sync(); this.updateTableTools()
    })() })
  }

  private updateTableTools(): void {
    this.activeTableCell = selectionCell(this.surface)
    const hasActiveCell = Boolean(this.activeTableCell && this.surface.contains(this.activeTableCell))
    this.tableTools.toggleClass('is-active', hasActiveCell)
    this.quickTableTools.toggleClass('is-active', hasActiveCell)
    this.undo.disabled = this.historyIndex === 0
    this.redo.disabled = this.historyIndex + 1 >= this.history.length
    if (hasActiveCell) {
      const rect = this.activeTableCell!.getBoundingClientRect()
      const view = this.surface.ownerDocument.defaultView!
      const left = Math.max(8, Math.min(view.innerWidth - 154, rect.left))
      const top = Math.max(8, rect.bottom + 42 < view.innerHeight ? rect.bottom + 4 : rect.top - 40)
      // Obsidian's guidelines ask for CSS properties instead of inline styles; the stylesheet reads these.
      const place = (x: number, y: number) => this.quickTableTools.setCssProps({ '--carve-quick-tools-left': `${x}px`, '--carve-quick-tools-top': `${y}px` })
      place(left, top)
      // A transformed ancestor makes `position: fixed` relative to it, not to the window; remove that offset.
      const placed = this.quickTableTools.getBoundingClientRect()
      if (placed.left !== left || placed.top !== top) place(2 * left - placed.left, 2 * top - placed.top)
    }
    const anchor = this.surface.ownerDocument.getSelection()?.anchorNode
    const element = isDomInstance(anchor, Element) ? anchor : anchor?.parentElement
    for (const [tag, button] of this.commandButtons) {
      const active = this.pendingFormats.has(tag) || Boolean(element?.closest(tag))
      button.toggleClass('is-active', active); button.setAttribute('aria-pressed', String(active))
    }
  }

  private installInputEvents(): void {
    this.surface.addEventListener('input', () => {
      for (const placeholder of Array.from(this.surface.querySelectorAll('br[data-carve-placeholder]'))) if (placeholder.parentElement?.textContent) placeholder.remove()
      applyVisualInputRule(this.surface)
      this.sync()
    })
    this.surface.addEventListener('beforeinput', (event) => {
      if (event.isComposing || event.inputType !== 'insertText' || !event.data || !this.pendingFormats.size) return
      event.preventDefault()
      if (insertFormattedText(this.surface, event.data, [...this.pendingFormats])) this.sync()
    })
    this.surface.addEventListener('compositionstart', () => this.status.setText('Composing text…'))
    this.surface.addEventListener('compositionend', () => { this.sync(); this.status.setText('Saved as Carve source.') })
    this.surface.addEventListener('change', (event) => {
      const checkbox = event.target
      if (isDomInstance(checkbox, HTMLInputElement) && toggleVisualTask(this.surface, checkbox)) {
        this.sync(); this.status.setText(checkbox.checked ? 'Task completed.' : 'Task reopened.')
      }
    })
    this.surface.addEventListener('paste', (event) => {
      const plain = event.clipboardData?.getData('text/plain')
      const html = event.clipboardData?.getData('text/html')
      if (html) { event.preventDefault(); if (insertSanitizedHtml(this.surface, html, sanitizeHTMLToDom)) this.sync(); return }
      if (plain) { event.preventDefault(); if (insertPlainText(this.surface, plain)) this.sync() }
    })
  }

  private installSelectionEvents(): void {
    this.surface.addEventListener('click', (event) => {
      const target = isDomInstance(event.target, Element) ? event.target.closest<HTMLTableCellElement>('td,th') : null
      if (target && event.shiftKey && this.tableSelectionAnchor?.closest('table') === target.closest('table')) {
        this.clearCellSelection()
        this.selectedTableCells = tableCellRectangle(this.tableSelectionAnchor, target)
        for (const cell of this.selectedTableCells) { cell.addClass('is-carve-selected'); cell.setAttribute('aria-selected', 'true') }
        this.status.setText(`${this.selectedTableCells.length} cells selected. Use Clear cells or a table operation.`)
      } else { this.clearCellSelection(); this.tableSelectionAnchor = target }
      this.updateTableTools()
    })
    this.surface.addEventListener('scroll', () => this.updateTableTools(), { passive: true })
    const repositionTableTools = (): void => this.updateTableTools()
    this.surface.ownerDocument.defaultView!.addEventListener('resize', repositionTableTools)
    const taskCaret = (): void => { if (this.surface.isContentEditable) normalizeVisualTaskCaret(this.surface) }
    this.surface.ownerDocument.addEventListener('selectionchange', taskCaret)
    this.host.visualCleanup = () => {
      this.surface.ownerDocument.defaultView!.removeEventListener('resize', repositionTableTools)
      this.surface.ownerDocument.removeEventListener('selectionchange', taskCaret)
    }
    this.surface.addEventListener('focusout', (event) => {
      const next = event.relatedTarget
      if (isDomInstance(next, Node) && (this.surface.contains(next) || this.toolbar.contains(next) || this.quickTableTools.contains(next))) return
      this.activeTableCell = null
      this.clearCellSelection(); this.tableTools.removeClass('is-active'); this.quickTableTools.removeClass('is-active')
    })
    this.surface.addEventListener('keyup', () => this.updateTableTools())
  }

  private async editOpaque(target: EventTarget | null): Promise<boolean> {
    const island = isDomInstance(target, Element) ? target.closest<HTMLElement>('.carve-visual-opaque') : null
    const index = Number(island?.dataset.carveOpaque)
    if (!island || !Number.isInteger(index) || !this.visual.opaque[index]) return false
    const next = await editOpaqueWithPrompts(this.visual.opaque[index], (label, value) => textInputModal(this.host.app, label, value))
    if (next === null) return true
    const updated = updateOpaqueConstruct(this.visual.opaque, index, next)
    if (updated) { island.replaceChildren(parseTrustedHtml(renderOpaqueConstruct(updated, this.host.plugin.settings.extensions), island.ownerDocument)); void this.host.decorateVisualRich(island) }
    this.status.setText('Protected construct updated byte-for-byte.'); this.status.removeClass('is-warning')
    this.sync(); island.focus()
    return true
  }

  private openOpaqueEditor(target: EventTarget | null): boolean {
    const island = isDomInstance(target, Element) ? target.closest<HTMLElement>('.carve-visual-opaque') : null
    const index = Number(island?.dataset.carveOpaque)
    if (!island || !Number.isInteger(index) || !this.visual.opaque[index]) return false
    new CarveConstructModal(this.host.app, this.visual.opaque[index], (next) => {
      const updated = updateOpaqueConstruct(this.visual.opaque, index, next)
      if (updated) {
        island.replaceChildren(parseTrustedHtml(renderOpaqueConstruct(updated, this.host.plugin.settings.extensions), island.ownerDocument))
        void this.host.decorateVisualRich(island); this.sync(); this.status.setText('Construct updated from the live editor.')
      }
    }, this.host.plugin.settings.extensions).open()
    return true
  }

  private installOpaqueEvents(): void {
    this.surface.addEventListener('dblclick', (event) => { if (this.openOpaqueEditor(event.target)) event.preventDefault() })
  }

  private onControlKey(event: KeyboardEvent): boolean {
    if (!event.ctrlKey && !event.metaKey) return false
    const key = event.key.toLowerCase()
    if (key === 'z' && !event.shiftKey) { event.preventDefault(); this.restoreHistory(-1); return true }
    if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); this.restoreHistory(1); return true }
    const tag = key === 'b' ? 'strong' : key === 'i' ? 'em' : null
    if (tag) { event.preventDefault(); if (this.inlineCommand(tag)) this.sync(); return true }
    if (event.key === 'Enter') { event.preventDefault(); if (toggleVisualTaskAtSelection(this.surface)) this.sync(); return true }
    if (event.altKey && /^Digit[1-6]$/.test(event.code)) { event.preventDefault(); if (formatVisualBlock(this.surface, `h${event.code.slice(-1)}`)) this.sync(); return true }
    if (event.shiftKey && event.code === 'Digit7') { event.preventDefault(); if (toggleVisualList(this.surface, true)) this.sync(); return true }
    if (event.shiftKey && event.code === 'Digit8') { event.preventDefault(); if (toggleVisualList(this.surface, false)) this.sync(); return true }
    return false
  }

  private onTableArrow(event: KeyboardEvent): boolean {
    const cell = selectionCell(this.surface)
    if (!cell || (!event.ctrlKey && !event.metaKey) || !/^Arrow(?:Up|Down|Left|Right)$/.test(event.key)) return false
    event.preventDefault()
    const table = cell.closest('table')!
    const row = cell.parentElement as HTMLTableRowElement
    const rowOffset = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    const columnOffset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    const target = table.rows[row.rowIndex + rowOffset]?.cells[cell.cellIndex + columnOffset]
    if (target) focusCell(target); else this.status.setText('Reached the table boundary.')
    this.updateTableTools()
    return true
  }

  private onTab(event: KeyboardEvent): void {
    if (indentVisualListItem(this.surface, event.shiftKey)) { event.preventDefault(); this.sync(); return }
    const selectionNode = this.surface.ownerDocument.getSelection()?.anchorNode
    const selectionElement = isDomInstance(selectionNode, Element) ? selectionNode : selectionNode?.parentElement
    if (selectionElement?.closest('li') && this.surface.contains(selectionElement)) {
      event.preventDefault()
      this.status.setText(event.shiftKey ? 'This item is already at the outermost list level.' : 'The first item cannot be nested without a preceding sibling.')
      return
    }
    const cell = selectionCell(this.surface)
    if (!cell) return
    event.preventDefault()
    const table = cell.closest('table')!
    const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>('th,td'))
    const current = cells.indexOf(cell)
    if (!event.shiftKey && current === cells.length - 1 && isSimpleTable(table)) {
      const row = addTableRow(cell, 'after')
      focusCell(row?.cells[0]); this.sync(); this.updateTableTools()
      return
    }
    focusCell(cells[current + (event.shiftKey ? -1 : 1)] ?? cell)
    this.updateTableTools()
  }

  private onKeydown(event: KeyboardEvent): void {
    if (this.onControlKey(event)) return
    if (event.key === 'Escape' && (this.pendingFormats.size || this.selectedTableCells.length)) {
      this.pendingFormats.clear(); this.clearCellSelection(); this.updateTableTools()
      this.status.setText('Pending formatting and table selection cleared.'); return
    }
    if (event.key === 'Enter' && isDomInstance(event.target, Element) && event.target.closest('.carve-visual-opaque')) {
      event.preventDefault(); void this.editOpaque(event.target); return
    }
    if (!event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && visualTaskCaretKey(this.surface, event.key)) {
      event.preventDefault(); return
    }
    if (event.key === 'Enter' && continueVisualList(this.surface)) { event.preventDefault(); this.sync(); return }
    if (event.key === 'Backspace' && backspaceVisualListItem(this.surface)) { event.preventDefault(); this.sync(); return }
    if (this.onTableArrow(event)) return
    if (event.key === 'Tab') this.onTab(event)
  }

  private installKeyboardEvents(): void {
    this.surface.addEventListener('keydown', (event) => this.onKeydown(event))
  }

  private setInitialStatus(): void {
    if (this.visual.semanticLoss) {
      this.status.addClass('is-warning')
      this.status.setText('Protected: rendered HTML cannot preserve every construct in this activeDocument. Visual editing is locked until explicitly enabled; Source and Live split are lossless.')
    } else if (this.visual.canonicalizes || this.visual.diagnostics.length) {
      this.status.addClass('is-warning')
      this.status.setText(`Experimental: editing will canonicalize this document${this.visual.diagnostics.length ? ` and reported ${this.visual.diagnostics.length} import warning(s)` : ''}. Frontmatter is preserved verbatim; use Source for unsupported constructs.`)
    } else this.status.setText('Experimental visual mode. Frontmatter is preserved verbatim.')
  }
}
