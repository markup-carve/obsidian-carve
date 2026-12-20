import type { DocumentNode } from '@markup-carve/carve'
import { byteToUtf16 } from './engine.js'

/** The nine task boxes of C2-B-046; `X` reads as `x`. */
export type TaskState = 'todo' | 'done' | 'in-progress' | 'blocked' | 'canceled' | 'partial' | 'other'
export const TASK_STATES: Record<string, TaskState> = { ' ': 'todo', _: 'todo', x: 'done', X: 'done', '/': 'in-progress', '!': 'blocked', '-': 'canceled', '>': 'partial', '?': 'other' }
/** Attribute keys a task date may sit on, as in `[due]{due=2026-12-10}`; documented in `docs/reference.md`. */
export const TASK_DATE_KEYS = ['due', 'scheduled', 'done'] as const
export type TaskDateKey = typeof TASK_DATE_KEYS[number]

export interface CarveTask { line: number; offset: number; state: TaskState; text: string; tags: string[]; dates: Partial<Record<TaskDateKey, string>> }

interface TreeNode { type?: string; children?: TreeNode[]; value?: unknown; name?: unknown; task?: { mark?: string }; attrs?: { keyValues?: [string, string][] }; pos?: { startLine?: number; startOffset?: number } }

interface InlineNode extends TreeNode { fallback?: TreeNode[]; target?: unknown; href?: unknown; text?: unknown }

/** What a reader sees: an extension's fallback (a wiki link's label), a mention's name, an autolink's text. */
function inlineText(nodes: readonly InlineNode[]): string {
  return nodes.map((node): string => {
    if (node.type === 'tag' && typeof node.name === 'string') return `#${node.name}`
    if (node.type === 'mention' && typeof node.target === 'string') return `@${node.target}`
    if (node.type === 'autolink') return typeof node.text === 'string' ? node.text : typeof node.href === 'string' ? node.href : ''
    if (node.type === 'soft_break') return ' '
    if (typeof node.value === 'string' && node.type !== 'critic_comment') return node.value
    if (node.children?.length) return inlineText(node.children)
    return node.fallback ? inlineText(node.fallback) : ''
  }).join('')
}

function visitInline(nodes: readonly TreeNode[], task: CarveTask): void {
  for (const node of nodes) {
    if (node.type === 'tag' && typeof node.name === 'string' && !task.tags.includes(node.name)) task.tags.push(node.name)
    for (const [key, value] of node.attrs?.keyValues ?? []) if ((TASK_DATE_KEYS as readonly string[]).includes(key) && !task.dates[key as TaskDateKey]) task.dates[key as TaskDateKey] = value
    if (node.children) visitInline(node.children, task)
  }
}

/** Every task item, nested ones included; only the item's own paragraph counts, not its sub-items. */
export function tasksFromDocument(document: DocumentNode, source: string): CarveTask[] {
  const tasks: CarveTask[] = []
  const offset = byteToUtf16(source)
  const visit = (nodes: readonly TreeNode[]): void => {
    for (const node of nodes) {
      const mark = node.type === 'list_item' ? node.task?.mark : undefined
      if (mark !== undefined && node.pos?.startOffset !== undefined) {
        const own = (node.children ?? []).filter((child) => child.type === 'paragraph')[0]
        const task: CarveTask = { line: node.pos.startLine ?? 1, offset: offset(node.pos.startOffset), state: TASK_STATES[mark] ?? 'other', text: own?.children ? inlineText(own.children).trim() : '', tags: [], dates: {} }
        if (own?.children) visitInline(own.children, task)
        tasks.push(task)
      }
      if (node.children) visit(node.children)
    }
  }
  visit(document.children)
  return tasks
}

export const isOpenTask = (task: CarveTask): boolean => task.state !== 'done' && task.state !== 'canceled'
