import type { WikiMatch } from './render.js'
import { escapeWikiTarget, includePathToken } from './wiki-source.js'
import { mappedNodes } from './engine.js'

export interface LinkEdit { from: number; to: number; insert: string }

export type LinkResolver = (target: string, sourcePath: string) => string | null

function includePath(newPath: string, sourcePath: string, original: string): string {
  if (original.startsWith('/')) return `/${newPath}`
  const parent = sourcePath.split('/').slice(0, -1)
  const target = newPath.split('/')
  while (parent.length && target.length && parent[0] === target[0]) { parent.shift(); target.shift() }
  const relative = [...parent.map(() => '..'), ...target].join('/')
  return original.startsWith('./') && !relative.startsWith('.') ? `./${relative}` : relative
}

/**
 * Rewrites the wikilinks that pointed at `oldPath` so they point at `newPath`.
 * `resolveBefore` answers as if the old file still existed, `resolveAfter` as
 * the vault is now. A replacement is written only when `resolveAfter` sends it
 * to `newPath`; a link no form can reach unambiguously stays as it was.
 */
export function renamedLinkEdits(source: string, matches: readonly WikiMatch[], sourcePath: string, oldPath: string, newPath: string, resolveBefore: LinkResolver, resolveAfter: LinkResolver, resolveInclude?: (target: string) => string | null, resolveHeadingId?: (heading: string) => string | null): LinkEdit[] {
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
    if (match.legacy) {
      const suffix = `${match.fragment ? `#${escapeWikiTarget(match.fragment.slice(1))}` : ''}${match.alias ? `|${escapeWikiTarget(match.alias)}` : ''}`
      let insert = `:wiki[${escapeWikiTarget(replacement)}${suffix}]${match.embed ? '{embed}' : ''}`
      if (match.embed && !match.alias) {
        const lineStart = source.lastIndexOf('\n', match.start - 1) + 1
        const lineEnd = source.indexOf('\n', match.end)
        const alone = !source.slice(lineStart, match.start).trim() && !source.slice(match.end, lineEnd < 0 ? source.length : lineEnd).trim()
        const id = match.fragment ? resolveHeadingId?.(match.fragment.slice(1)) ?? null : ''
        if (alone && id !== null) insert = `{{ ${includePathToken(includePath(newPath, sourcePath, target))}${id ? `#${id}` : ''} }}`
      }
      edits.push({ from: match.start, to: match.end, insert })
    } else edits.push({ from: match.targetStart, to: match.targetEnd, insert: escapeWikiTarget(replacement) })
  }
  if (source.includes('{{') && resolveInclude) {
    for (const node of mappedNodes(source).filter((entry) => entry.type === 'include')) {
      const path = node.node.path
      if (typeof path !== 'string' || resolveInclude(path) !== oldPath) continue
      const original = source.slice(node.start, node.end)
      const parts = /^(\{\{\s+)(.*?)(\s+\}\}[ \t]*)$/s.exec(original)
      if (!parts) continue
      const quoted = parts[2].startsWith('"')
      const token = quoted ? /^"(?:\\.|[^"\\])*"/.exec(parts[2])?.[0] : path
      if (!token || !parts[2].startsWith(token)) continue
      const replacement = includePath(newPath, sourcePath, path)
      edits.push({ from: node.start, to: node.end, insert: `${parts[1]}${includePathToken(replacement, quoted)}${parts[2].slice(token.length)}${parts[3]}` })
    }
  }
  return edits.sort((a, b) => a.from - b.from)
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
