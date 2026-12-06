import { safeDecodeURIComponent, type WikiMatch } from './render.js'
import { escapeWikiTarget, includePathToken } from './wiki-source.js'
import { mappedNodes } from './engine.js'
import { encodePathHref } from './export-html.js'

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
  if (resolveInclude && (source.includes('](') || source.includes(']:'))) {
    for (const entry of mappedNodes(source)) {
      if (!['link', 'image', 'link_reference_definition'].includes(entry.type)) continue
      if (entry.type === 'link' && entry.node.key) continue
      const href = entry.type === 'image' ? entry.node.src : entry.node.href
      if (typeof href !== 'string') continue
      const destination = href.startsWith('<') && href.endsWith('>') ? href.slice(1, -1) : href
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(destination)) continue
      const suffixAt = destination.search(/[?#]/)
      const rawPath = suffixAt < 0 ? destination : destination.slice(0, suffixAt)
      const suffix = suffixAt < 0 ? '' : destination.slice(suffixAt)
      const decodedPath = safeDecodeURIComponent(rawPath)
      if (!decodedPath) continue
      const extensionless = !/\.[^/]+$/.test(decodedPath)
      const note = entry.type !== 'image'
      const relative = note && extensionless ? resolveInclude(`${decodedPath}.crv`) === oldPath : resolveInclude(decodedPath) === oldPath
      // Links also open by vault path or unique basename, as Obsidian resolves them.
      const linkPath = note && extensionless ? `${decodedPath}.crv` : decodedPath
      if (!relative && resolveBefore(linkPath, sourcePath) !== oldPath) continue
      const keepsExtension = (path: string): boolean => !(extensionless && note && newPath.toLowerCase().endsWith('.crv') && !/\.[a-z0-9]+$/i.test(path.slice(0, -4)))
      const bare = (path: string): string => keepsExtension(path) ? path : path.slice(0, -4)
      let replacement: string
      if (relative) replacement = bare(includePath(newPath, sourcePath, decodedPath))
      else {
        const newName = newPath.split('/').at(-1)!
        const forms = [...new Set([...(decodedPath.includes('/') ? [] : [newName]), `${decodedPath.startsWith('/') ? '/' : ''}${newPath}`, `/${newPath}`])]
        const form = forms.find((candidate) => resolveAfter(candidate, sourcePath) === newPath)
        if (form === undefined) continue
        replacement = bare(form)
      }
      if (rawPath.includes('%') || /[\s()<>#?%]/.test(replacement)) replacement = encodePathHref(replacement).replace(/\(/g, '%28').replace(/\)/g, '%29')
      const original = source.slice(entry.start, entry.end)
      let start = -1
      if (entry.type === 'link_reference_definition') {
        const prefix = /^\[(?:\\.|[^\]\\\n])+\]:[ \t]*/.exec(original)
        if (prefix) start = prefix[0].length
      } else {
        const labelEnd = closingBracket(original, original.startsWith('!') ? 1 : 0)
        if (labelEnd >= 0 && original[labelEnd + 1] === '(') start = labelEnd + 2
      }
      const token = start < 0 ? null : destinationToken(original, start)
      // The source may spell the destination with escapes the parsed value no longer has.
      if (!token || unescapePunctuation(token.text) !== destination) continue
      edits.push({ from: entry.start + token.start, to: entry.start + token.start + token.text.length, insert: replacement + suffix })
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

/** The unescaped `]` that closes the bracket opened at `open`, or -1. */
function closingBracket(text: string, open: number): number {
  if (text[open] !== '[') return -1
  let depth = 0
  for (let at = open; at < text.length; at++) {
    const char = text[at]
    if (char === '\\') { at++; continue }
    if (char === '[') depth++
    else if (char === ']' && --depth === 0) return at
  }
  return -1
}

/** The destination as written at `start`: inside `<...>`, or up to whitespace or the unbalanced `)`. */
function destinationToken(text: string, start: number): { start: number; text: string } | null {
  if (text[start] === '<') {
    for (let at = start + 1; at < text.length; at++) {
      if (text[at] === '\\') { at++; continue }
      if (text[at] === '>') return { start: start + 1, text: text.slice(start + 1, at) }
      if (text[at] === '\n') return null
    }
    return null
  }
  let depth = 0
  let at = start
  for (; at < text.length; at++) {
    const char = text[at]
    if (char === '\\') { at++; continue }
    if (/\s/.test(char)) break
    if (char === '(') depth++
    else if (char === ')') { if (depth === 0) break; depth-- }
  }
  return at > start ? { start, text: text.slice(start, at) } : null
}

const unescapePunctuation = (text: string): string => text.replace(/\\([!-/:-@[-`{-~])/g, '$1')
