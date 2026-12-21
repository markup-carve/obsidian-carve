import { FuzzySuggestModal, ItemView, Notice, TFile, type WorkspaceLeaf } from 'obsidian'
import type CarvePlugin from './main.js'
import { TASK_STATES, type CarveTask } from './tasks.js'
import { extractTasks } from './metadata.js'
import { filterTasks, reviewMarkNotes, vaultTags, type StateFilter } from './vault-lists.js'
import { renameTagEdits, tagRenameMissed, validTagName } from './tag-rename.js'
import { textInputModal } from './text-input-modal.js'
import { CARVE_VIEW_TYPE, CarveView } from './carve-view.js'
import { applyLinkEdits } from './rename-links.js'

export const CARVE_REVIEW_MARKS_TYPE = 'carve-review-marks'
export const CARVE_TASKS_TYPE = 'carve-tasks'

/** The leaf with unsaved edits; the editor holds LF, so a CRLF file compares with its line endings folded. */
function changedBuffer(views: readonly CarveView[], cached: string): CarveView | undefined {
  const saved = cached.replace(/\r\n/g, '\n')
  return views.find((view) => view.getViewData().replace(/\r\n/g, '\n') !== saved) ?? views[0]
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

abstract class IndexView extends ItemView {
  constructor(leaf: WorkspaceLeaf, protected plugin: CarvePlugin) { super(leaf) }
  private timer: number | null = null
  async onOpen(): Promise<void> {
    // A vault-wide rename saves note after note; one rebuild per burst, not per note.
    this.registerEvent(this.plugin.index.on('changed', () => { if (this.timer === null) this.timer = window.setTimeout(() => { this.timer = null; this.refresh() }, 200) }))
    this.register(() => { if (this.timer !== null) window.clearTimeout(this.timer) })
    this.refresh()
  }
  abstract refresh(): void
}

export class CarveReviewMarksView extends IndexView {
  getViewType(): string { return CARVE_REVIEW_MARKS_TYPE }
  getDisplayText(): string { return 'Carve review marks' }
  getIcon(): string { return 'messages-square' }
  refresh(): void {
    const root = this.contentEl; root.empty(); root.addClass('carve-vault-list')
    const notes = reviewMarkNotes(this.plugin.index.all())
    if (!notes.length) { root.createEl('p', { text: 'No Carve note has open review marks.' }); return }
    const list = root.createEl('ul')
    for (const note of notes) {
      const button = list.createEl('li').createEl('button', { cls: 'carve-vault-item' })
      button.createSpan({ text: note.path })
      button.createSpan({ cls: 'carve-vault-count', text: String(note.count) })
      button.addEventListener('click', () => void this.plugin.openCarve(note.path))
    }
  }
}

export class CarveTasksView extends IndexView {
  private state: StateFilter = 'open'
  private tag = ''
  /** The index holds the saved note; an open leaf with unsaved edits may have moved the task, so it is found again there. */
  private async openTask(path: string, task: CarveTask): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) { new Notice('That note is gone.'); this.refresh(); return }
    const saved = await this.app.vault.cachedRead(file)
    // Looked up after the read: a leaf may have switched notes meanwhile.
    const views = this.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE).map((leaf) => leaf.view).filter((view): view is CarveView => view instanceof CarveView && view.file?.path === path)
    // The list may predate the last save or an unsaved edit, so the task is found again in the text that will be shown.
    const view = views.find((item) => item.getViewData().replace(/\r\n/g, '\n') !== saved.replace(/\r\n/g, '\n')) ?? views[0]
    // Same label, state and dates first, so a done twin of an open task is not picked; then the label alone.
    const tasks = extractTasks(view ? view.getViewData() : saved).filter((item) => item.text === task.text)
    const exact = tasks.filter((item) => item.state === task.state && JSON.stringify(item.dates) === JSON.stringify(task.dates))
    const nearest = (exact.length ? exact : tasks).sort((a, b) => Math.abs(a.line - task.line) - Math.abs(b.line - task.line))[0]
    if (!nearest) { new Notice('That task is no longer in the note.'); this.refresh(); return }
    if (!view) { await this.plugin.openCarve(path, nearest.offset); return }
    // Revealed in the leaf the offset was read from, not one openCarve would pick by itself.
    this.app.workspace.setActiveLeaf(view.leaf, { focus: true })
    view.revealOffset(nearest.offset)
  }
  getViewType(): string { return CARVE_TASKS_TYPE }
  getDisplayText(): string { return 'Carve tasks' }
  getIcon(): string { return 'list-checks' }
  refresh(): void {
    const root = this.contentEl; root.empty(); root.addClass('carve-vault-list')
    const entries = this.plugin.index.all()
    const filters = root.createDiv({ cls: 'carve-task-filters' })
    const state = filters.createEl('select', { attr: { 'aria-label': 'Task state' } })
    for (const value of ['open', 'all', ...new Set(Object.values(TASK_STATES))]) state.createEl('option', { value, text: value })
    state.value = this.state
    state.addEventListener('change', () => { this.state = state.value as StateFilter; this.refresh() })
    const tags = [...new Set([...entries.values()].flatMap((data) => data.tasks.flatMap((task) => task.tags)))].sort()
    const tag = filters.createEl('select', { attr: { 'aria-label': 'Task tag' } })
    tag.createEl('option', { value: '', text: 'any tag' })
    for (const value of tags) tag.createEl('option', { value, text: `#${value}` })
    tag.value = tags.includes(this.tag) ? this.tag : ''
    tag.addEventListener('change', () => { this.tag = tag.value; this.refresh() })
    const groups = filterTasks(entries, this.state, tag.value)
    if (!groups.length) { root.createEl('p', { text: 'No matching tasks in Carve notes.' }); return }
    for (const group of groups) {
      root.createEl('h4', { text: group.path })
      const list = root.createEl('ul', { cls: 'carve-task-list' })
      for (const task of group.tasks) {
        const button = list.createEl('li', { cls: `is-${task.state}` }).createEl('button', { cls: 'carve-vault-item' })
        button.createSpan({ cls: 'carve-task-state', text: task.state })
        button.createSpan({ text: task.text || '(empty task)' })
        const dates = Object.entries(task.dates).map(([key, value]) => `${key} ${value}`).join(', ')
        if (dates) button.createSpan({ cls: 'carve-vault-count', text: dates })
        button.addEventListener('click', () => void this.openTask(group.path, task))
      }
    }
  }
}

class TagPicker extends FuzzySuggestModal<string> {
  constructor(private plugin: CarvePlugin, private pick: (tag: string) => void) { super(plugin.app); this.setPlaceholder('Tag to rename') }
  getItems(): string[] { return vaultTags(this.plugin.index.all()) }
  getItemText(item: string): string { return `#${item}` }
  onChooseItem(item: string): void { this.pick(item) }
}

/** Open notes are indexed first, so a tag typed a moment ago is offered too. */
export async function pickTagToRename(plugin: CarvePlugin): Promise<void> { await plugin.indexOpenNotes(); new TagPicker(plugin, (tag) => void renameTag(plugin, tag)).open() }

// Renames run one after another: `#a` to `#b` then `#b` to `#c` must not overtake each other.
let renaming: Promise<void> = Promise.resolve()

/** Rewrites the tag in every Carve note: an open note's buffer, unsaved edits included, else the file. */
export async function renameTag(plugin: CarvePlugin, from: string): Promise<void> {
  if (!from) return
  const answer = await textInputModal(plugin.app, `Rename #${from} to`, from)
  const to = answer?.trim().replace(/^#/, '')
  if (!to || to === from) return
  if (!validTagName(to)) { new Notice(`Carve would not read #${to} as one tag.`); return }
  const run = renaming.then(() => renameEverywhere(plugin, from, to))
  renaming = run.catch(() => undefined)
  await run
}

async function renameEverywhere(plugin: CarvePlugin, from: string, to: string): Promise<void> {
  let notes = 0
  const failed: string[] = [], missed: string[] = []
  for (const file of plugin.app.vault.getFiles().filter((entry) => entry.extension === 'crv')) {
    try {
      const cached = await plugin.app.vault.cachedRead(file)
      // Looked up per note: a leaf can move to another note while earlier notes are written.
      const views = plugin.app.workspace.getLeavesOfType(CARVE_VIEW_TYPE).map((leaf) => leaf.view).filter((view): view is CarveView => view instanceof CarveView && view.file === file)
      // Of several leaves on one note, the one with unsaved edits is the note.
      const view = changedBuffer(views, cached)
      if (tagRenameMissed(view?.getViewData() ?? cached, from, to)) missed.push(file.path)
      if (view) { if (view.rewriteSource((source) => renameTagEdits(source, from, to))) { await view.save(); notes++ } continue }
      // `process` writes even an unchanged file, so a note without the tag is not touched.
      if (!renameTagEdits(cached, from, to).length) continue
      await plugin.app.vault.process(file, (source) => applyLinkEdits(source, renameTagEdits(source, from, to)))
      notes++
    } catch (error) { failed.push(file.path); console.error(`Carve: renaming #${from} in ${file.path} failed`, error) }
  }
  const problems = [failed.length ? `${plural(failed.length, 'note')} could not be changed: ${failed.join(', ')}.` : '', missed.length ? `#${from} is left, or #${to} (or a child of it) listed twice in tags, where a rename would break the note (a heading, a reference link label, or frontmatter edited in the source): ${missed.join(', ')}.` : ''].filter(Boolean)
  new Notice([`Renamed #${from} to #${to} in ${plural(notes, 'Carve note')}.`, ...problems].join(' '), problems.length ? 10000 : undefined)
}
