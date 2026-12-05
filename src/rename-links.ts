import type { WikiMatch } from './render.js'

export interface LinkEdit { from: number; to: number; insert: string }

export type LinkResolver = (target: string, sourcePath: string) => string | null

/**
 * Rewrites the wikilinks that pointed at `oldPath` so they point at `newPath`.
 * `resolveBefore` answers as if the old file still existed, `resolveAfter` as
 * the vault is now. A replacement is written only when `resolveAfter` sends it
 * to `newPath`; a link no form can reach unambiguously stays as it was.
 */
export function renamedLinkEdits(source: string, matches: readonly WikiMatch[], sourcePath: string, oldPath: string, newPath: string, resolveBefore: LinkResolver, resolveAfter: LinkResolver): LinkEdit[] {
  const oldExtension = oldPath.split('.').at(-1)!.toLowerCase()
  // A bare target means `.crv`, so any other extension has to be spelled out.
  const forceExtension = !newPath.toLowerCase().endsWith('.crv')
  const newName = newPath.split('/').at(-1)!
  const edits: LinkEdit[] = []
  for (const match of matches) {
    const target = match.target
    if (resolveBefore(target, sourcePath) !== oldPath) continue
    const extension = forceExtension || target.toLowerCase().endsWith(`.${oldExtension}`)
    // `new.v1` would read as a file with extension `.v1`, so such a name keeps `.crv`.
    const strip = (path: string): string => { if (extension) return path; const bare = path.replace(/\.[^./]+$/, ''); return /\.[a-z0-9]+$/i.test(bare) ? path : bare }
    const full = `${target.startsWith('/') ? '/' : ''}${strip(newPath)}`
    const forms = [...new Set([...(target.includes('/') ? [] : [strip(newName)]), full, `/${strip(newPath)}`])]
    const replacement = forms.find((form) => resolveAfter(form, sourcePath) === newPath)
    if (replacement === undefined) continue
    const raw = source.slice(match.start, match.end)
    // Located after the opening brackets: `![[!]]` names the file `!` too.
    const from = match.start + raw.indexOf(target, raw.indexOf('[[') + 2)
    edits.push({ from, to: from + target.length, insert: replacement })
  }
  return edits
}

export function applyLinkEdits(source: string, edits: readonly LinkEdit[]): string {
  let result = ''
  let at = 0
  for (const edit of edits) { result += source.slice(at, edit.from) + edit.insert; at = edit.to }
  return result + source.slice(at)
}

export function rewriteRenamedLinks(...args: Parameters<typeof renamedLinkEdits>): string {
  return applyLinkEdits(args[0], renamedLinkEdits(...args))
}
