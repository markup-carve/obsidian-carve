import type { VaultMetadata } from './metadata.js'
import { isOpenTask, type CarveTask, type TaskState } from './tasks.js'

export type StateFilter = 'open' | 'all' | TaskState

/** Notes with open review marks, most first. */
export function reviewMarkNotes(entries: ReadonlyMap<string, VaultMetadata>): { path: string; count: number }[] {
  return [...entries].filter(([, data]) => data.reviewMarks > 0).map(([path, data]) => ({ path, count: data.reviewMarks })).sort((a, b) => b.count - a.count || a.path.localeCompare(b.path))
}

/** Tasks per note that pass the state and tag filters, notes in path order. */
export function filterTasks(entries: ReadonlyMap<string, VaultMetadata>, state: StateFilter, tag: string): { path: string; tasks: CarveTask[] }[] {
  const wanted = (task: CarveTask): boolean => (state === 'all' || (state === 'open' ? isOpenTask(task) : task.state === state)) && (!tag || task.tags.includes(tag))
  return [...entries].map(([path, data]) => ({ path, tasks: data.tasks.filter(wanted) })).filter((group) => group.tasks.length).sort((a, b) => a.path.localeCompare(b.path))
}

/** Every tag a Carve note carries, in its text or its `tags` frontmatter. */
export function vaultTags(entries: ReadonlyMap<string, VaultMetadata>): string[] {
  const tags = new Set<string>()
  for (const data of entries.values()) {
    for (const tag of data.tags) tags.add(tag)
    for (const key of ['tags', 'tag']) {
      const value = data.properties[key]
      for (const item of Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : []) if (typeof item === 'string' && item.replace(/^#/, '')) tags.add(item.replace(/^#/, ''))
    }
  }
  return [...tags].sort()
}
