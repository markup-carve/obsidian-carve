import { resolveVaultPath } from './includes.js'
import { withCrvExtension } from './metadata.js'

export function missingWikiPath(target: string, sourcePath: string, newNoteFolder: string): string | null {
  const clean = target.split('#', 1)[0]?.trim() ?? ''
  if (!clean || (/\.[a-z0-9]+$/i.test(clean) && !/\.crv$/i.test(clean))) return null
  const named = withCrvExtension(clean)
  if (clean.startsWith('/') || clean.includes('/')) return resolveVaultPath(named, sourcePath)
  return resolveVaultPath(named, `${newNoteFolder}/source.crv`)
}

export interface CarvePosition { anchor: number; head: number; editorScroll: number; previewScroll: number; editorTop?: number }

export function clampSelection(anchor: number, head: number, length: number): { anchor: number; head: number } {
  const clamp = (value: number): number => Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 0), length) : 0
  return { anchor: clamp(anchor), head: clamp(head) }
}

export function readPosition(value: unknown): CarvePosition | null {
  if (!value || typeof value !== 'object') return null
  const position = value as Partial<CarvePosition>
  if (typeof position.anchor !== 'number' || typeof position.head !== 'number') return null
  const scroll = (amount: unknown): number => typeof amount === 'number' && Number.isFinite(amount) ? Math.max(0, amount) : 0
  const top = typeof position.editorTop === 'number' && Number.isFinite(position.editorTop) ? Math.max(0, Math.trunc(position.editorTop)) : undefined
  return { anchor: position.anchor, head: position.head, editorScroll: scroll(position.editorScroll), previewScroll: scroll(position.previewScroll), ...(top === undefined ? {} : { editorTop: top }) }
}
