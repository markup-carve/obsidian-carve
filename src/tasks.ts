import type { DocumentNode } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'
import { insideRanges } from './render.js'
import { unescapePunctuation } from './wiki-source.js'

/** The nine task boxes of C2-B-046; `X` reads as `x`. */
export type TaskState = 'todo' | 'done' | 'in-progress' | 'blocked' | 'canceled' | 'partial' | 'other'
export const TASK_STATES: Record<string, TaskState> = { ' ': 'todo', _: 'todo', x: 'done', X: 'done', '/': 'in-progress', '!': 'blocked', '-': 'canceled', '>': 'partial', '?': 'other' }
/** Attribute keys a task date may sit on, as in `[due]{due=2026-12-10}`; documented in `docs/reference.md`. */
export const TASK_DATE_KEYS = ['due', 'scheduled', 'done'] as const
export type TaskDateKey = typeof TASK_DATE_KEYS[number]

/** `offset` counts a CRLF as one character, as the editor does. */
export interface CarveTask { line: number; offset: number; state: TaskState; text: string; tags: string[]; dates: Partial<Record<TaskDateKey, string>> }

interface TreeNode { type?: string; children?: TreeNode[]; title?: unknown; value?: unknown; name?: unknown; task?: { mark?: string }; attrs?: { keyValues?: [string, string][] }; pos?: { startLine?: number; startOffset?: number; endOffset?: number } }

interface InlineNode extends TreeNode { fallback?: TreeNode[]; target?: unknown; href?: unknown; text?: unknown; glyph?: unknown; key?: unknown; alt?: unknown }

/** What a reader sees: an extension's fallback (a wiki link's label), a mention's name, an autolink's text. */
const BLOCKS = new Set(['paragraph', 'heading', 'block_quote', 'admonition', 'div', 'list', 'list_item', 'code_block', 'table'])

/** A canonical wiki link without a label shows its page, not the fragment. */
function wikiLabel(node: InlineNode): string {
  const shown = node.fallback ? inlineText(node.fallback) : ''
  const target = (node as { props?: { target?: unknown } }).props?.target
  return typeof target === 'string' && shown === target ? target.replace(/#.*$/, '') || target : shown
}

const CODE_GUARD = '\u0000'

export function inlineText(nodes: readonly InlineNode[], codeGuard = ''): string {
  return nodes.map((node): string => {
    if (node.type === 'tag' && typeof node.name === 'string') return `#${node.name}`
    if (node.type === 'mention' && typeof node.target === 'string') return `@${node.target}`
    if (node.type === 'autolink') return typeof node.text === 'string' ? node.text : typeof node.href === 'string' ? node.href : ''
    // A nested list holds other tasks.
    if (node.type === 'list') return ''
    if (node.type === 'soft_break' || node.type === 'hard_break' || node.type === 'non_breaking_space') return ' '
    // As the word count reads them: a typographic glyph as shown, a symbol as written.
    if (node.type === 'smart_punctuation' && typeof node.glyph === 'string') return node.glyph
    if (node.type === 'symbol' && typeof node.name === 'string') return `:${node.name}:`
    if (node.type === 'abbreviation' && typeof node.key === 'string') return node.key
    if (node.type === 'image' && typeof node.alt === 'string') return node.alt
    if (node.type === 'inline_extension' && node.name === 'carve.wiki') return wikiLabel(node)
    // Comments are hidden in the reading view, so they stay out of the label.
    if (node.type === 'critic_comment' || node.type === 'comment') return ''
    if (node.type === 'code' && typeof node.value === 'string') return node.value.replaceAll('[[', `[${codeGuard}[`)
    if (typeof node.value === 'string') return node.value
    // A container (an admonition, also one inside a quote) keeps its title apart from its blocks.
    const title = Array.isArray(node.title) ? inlineText(node.title as TreeNode[], codeGuard) : ''
    // Inline nodes run together; blocks (a quote's paragraphs) are separated.
    const blocks = node.children?.some((child) => BLOCKS.has(child.type ?? '')) ?? false
    if (node.children?.length) return [title, ...(blocks ? node.children.map((child) => inlineText([child], codeGuard)) : [inlineText(node.children, codeGuard)])].filter(Boolean).join(' ')
    if (title) return title
    return node.fallback ? inlineText(node.fallback, codeGuard) : ''
  }).join('')
}

function visitInline(nodes: readonly TreeNode[], task: CarveTask, linked: (node: TreeNode) => boolean): void {
  for (const node of nodes) {
    if (node.type === 'list') continue
    // Only a tag on the task's own line files the task under it; a continuation line is the task's notes.
    if (node.type === 'tag' && typeof node.name === 'string' && !task.tags.includes(node.name) && !linked(node) && (node.pos?.startLine ?? task.line) === task.line) task.tags.push(node.name)
    for (const [key, value] of node.attrs?.keyValues ?? []) if ((TASK_DATE_KEYS as readonly string[]).includes(key) && !task.dates[key as TaskDateKey]) task.dates[key as TaskDateKey] = value
    if (Array.isArray(node.title)) visitInline(node.title as TreeNode[], task, linked)
    if (node.children) visitInline(node.children, task, linked)
  }
}

/** A paragraph or heading reads as one line; a container's title and blocks are joined by spaces. */
function label(own: TreeNode | undefined, links: readonly string[]): string {
  if (!own) return ''
  // Code keeps its text, so its brackets are kept from matching a link's.
  let text = own.type === 'paragraph' || own.type === 'heading' ? inlineText(own.children ?? [], CODE_GUARD).trim() : inlineText([own], CODE_GUARD).replace(/\s+/g, ' ').trim()
  // A legacy `[[Page#Section|label]]` reads as the reading view shows it: the label, else the page; code keeps its text.
  for (const link of links.map(unescapePunctuation)) text = text.split(link).join(LEGACY.exec(link)?.[2] || LEGACY.exec(link)?.[1]?.trim() || link)
  return text.replaceAll(CODE_GUARD, '')
}

const LEGACY = /^!?\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]$/

/** Every task item, nested ones included; only the item's own first block counts, not its sub-items. */
export function tasksFromDocument(document: DocumentNode, source: string, skip: readonly { from: number; to: number }[] = []): CarveTask[] {
  const tasks: CarveTask[] = []
  const toUtf16 = byteToUtf16(source)
  // The editor folds CRLF into one line break, so an offset into the file would land later on every such line.
  // `skip` holds legacy wiki destinations, whose `#frag` parses as a tag but is the link's fragment.
  const inside = insideRanges(skip)
  const linked = (node: TreeNode): boolean => { const at = node.pos?.startOffset; return at !== undefined && skip.length > 0 && inside(toUtf16(at)) }
  // Tasks come in document order, so one forward scan counts the CRLFs before each.
  let next = source.indexOf('\r\n'), crlf = 0
  const offset = (at: number): number => {
    const value = toUtf16(at)
    while (next !== -1 && next < value) { crlf++; next = source.indexOf('\r\n', next + 2) }
    return value - crlf
  }
  // The legacy links written in an item, as their source text; skip ranges start where each link does.
  const legacyLinks = (node: TreeNode): string[] => {
    if (!skip.length || node.pos?.startOffset === undefined || node.pos.endOffset === undefined) return []
    const from = toUtf16(node.pos.startOffset), to = toUtf16(node.pos.endOffset)
    // Ranges are in document order, so the first one in the item is found by bisection.
    let low = 0, high = skip.length
    while (low < high) { const middle = (low + high) >> 1; if (skip[middle].from < from) low = middle + 1; else high = middle }
    const links: string[] = []
    for (let index = low; index < skip.length && skip[index].from < to; index++) links.push(source.slice(skip[index].from, source.indexOf(']]', skip[index].from) + 2))
    return links
  }
  const visit = (nodes: readonly TreeNode[]): void => {
    for (const node of nodes) {
      const mark = node.type === 'list_item' ? node.task?.mark : undefined
      if (mark !== undefined && node.pos?.startOffset !== undefined) {
        // The item's own first block (a paragraph, heading or quote); its sub-list holds other tasks.
        const own = (node.children ?? []).find((child) => child.type !== 'list')
        // An admonition keeps its title apart from its children.
        const inline = own ? [own] : []
        const task: CarveTask = { line: node.pos.startLine ?? 1, offset: offset(node.pos.startOffset), state: TASK_STATES[mark] ?? 'other', text: label(own, legacyLinks(node)), tags: [], dates: {} }
        visitInline(inline, task, linked)
        tasks.push(task)
      }
      if (node.children) visit(node.children)
    }
  }
  visit(document.children)
  return tasks
}

export const isOpenTask = (task: CarveTask): boolean => task.state !== 'done' && task.state !== 'canceled'
