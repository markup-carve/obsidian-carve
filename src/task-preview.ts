import { byteToUtf16, mappedNodes } from './engine.js'
import { taskToggle } from './live-preview.js'

export const TASK_OFFSET_ATTRIBUTE = 'data-carve-task-offset'
export const TASK_LINE_ATTRIBUTE = 'data-carve-task-line'
/** The other markers on the task's line, as in `- - [ ] task`; absent for a task with none. */
export const TASK_PREFIX_ATTRIBUTE = 'data-carve-task-prefix'

const markersBefore = (source: string, at: number): string => source.slice(source.lastIndexOf('\n', at - 1) + 1, at).replace(/[ \t>]+/g, '')

type TaskRecord = { type?: string; task?: unknown; pos?: { file?: string; startOffset?: number }; attrs?: { keyValues?: [string, string][] } }

export function stampTaskOffsets(tree: unknown, sources: Map<string | undefined, { original: string; rendered: string }>): void {
  // The tree was parsed from the legacy-rewritten text, whose offsets differ from the file's;
  // the n-th task of one is the n-th task of the other.
  const tasks = new Map<string | undefined, { rendered: Map<number, number>; original: { offset: number; line: string; prefix: string }[]; toUtf16: (offset: number) => number }>()
  for (const [file, { original, rendered }] of sources) {
    const isTask = (node: { type: string; node: unknown }): boolean => node.type === 'list_item' && (node.node as TaskRecord).task !== undefined
    const renderedStarts = mappedNodes(rendered).filter(isTask).map((node) => node.start)
    tasks.set(file, { rendered: new Map(renderedStarts.map((start, index) => [start, index])), original: mappedNodes(original).filter(isTask).map((node) => ({ offset: node.start, line: original.slice(node.start).split(/\r?\n/, 1)[0], prefix: markersBefore(original, node.start) })), toUtf16: byteToUtf16(rendered) })
  }
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return
    const node = value as TaskRecord
    if (node.attrs?.keyValues) {
      node.attrs.keyValues = node.attrs.keyValues.filter(([key]) => key !== TASK_OFFSET_ATTRIBUTE && key !== TASK_LINE_ATTRIBUTE && key !== TASK_PREFIX_ATTRIBUTE)
      if (!node.attrs.keyValues.length) delete node.attrs.keyValues
      if (!Object.keys(node.attrs).length) delete node.attrs
    }
    if (node.type === 'list_item' && node.task !== undefined && node.pos?.startOffset !== undefined) {
      const entry = tasks.get(node.pos.file)
      const index = entry?.rendered.get(entry.toUtf16(node.pos.startOffset))
      const task = index === undefined ? undefined : entry?.original[index]
      if (task !== undefined) {
        node.attrs ??= {}
        node.attrs.keyValues = [...(node.attrs.keyValues ?? []), [TASK_OFFSET_ATTRIBUTE, String(task.offset)], [TASK_LINE_ATTRIBUTE, task.line]]
        if (task.prefix) node.attrs.keyValues.push([TASK_PREFIX_ATTRIBUTE, task.prefix])
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'attrs' || key === 'pos') continue
      if (Array.isArray(child)) for (const item of child) visit(item)
      else if (child && typeof child === 'object' && 'type' in child) visit(child)
    }
  }
  visit(tree)
}

export function clickedTaskEdit(source: string, offset: number, line: string, prefix = ''): { from: number; to: number; insert: string } | null {
  if (!Number.isSafeInteger(offset) || offset < 0 || !line) return null
  const taskStarts = new Set(mappedNodes(source).filter((node) => node.type === 'list_item' && node.node.task !== undefined).map((node) => node.start))
  const matchesAt = (at: number): boolean => source.startsWith(line, at) && (at + line.length === source.length || /[\r\n]/.test(source[at + line.length]))
  if (taskStarts.has(offset) && matchesAt(offset)) return taskToggle(source, offset)
  const matches: number[] = []
  for (let at = source.indexOf(line); at !== -1; at = source.indexOf(line, at + 1)) if (taskStarts.has(at) && matchesAt(at)) matches.push(at)
  // A task with the same text behind other markers is a different task.
  return matches.length === 1 && markersBefore(source, matches[0]) === prefix ? taskToggle(source, matches[0]) : null
}
