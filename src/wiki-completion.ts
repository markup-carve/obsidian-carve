import { mappedNodes } from './engine.js'
import { openFenceBefore } from './fences.js'
import { escapeWikiLabel, escapeWikiTarget, escapeWikiText, includePathToken, legacyWikiText, unescapePunctuation } from './wiki-source.js'
import { withCrvExtension } from './metadata.js'

export interface WikiFile { path: string; extension: string }
export interface WikiCandidate { path: string; label: string; insert: string }
export interface WikiContext { from: number; query: string; target?: string; embed: boolean }
export interface LinkFragmentContext { from: number; query: string; target: string }

/** A local Carve link destination whose fragment is being typed. */
export function linkFragmentContext(source: string, head: number): LinkFragmentContext | null {
  const before = source.slice(source.lastIndexOf('\n', head - 1) + 1, head)
  const match = /\[[^\]\n]*\]\(([^()\s#]+\.crv)#([^()\s#]*)$/.exec(before)
  if (!match || openFenceBefore(source, head) !== null) return null
  const open = head - match[0].length
  const start = Math.max(0, source.lastIndexOf('\n\n', open) + 1)
  const blank = source.indexOf('\n\n', head)
  const block = source.slice(start, blank < 0 ? source.length : blank)
  const blocked = mappedNodes(block).some((node) => node.start <= open - start && node.end > open - start && /^(?:code|code_span|inline_code|code_block|fenced_code|comment|critic_comment|raw_inline)$/.test(node.type))
  if (blocked) return null
  return { from: head - match[2].length, query: match[2], target: match[1] }
}

/** Replace a partial fragment while keeping an existing link title and closer. */
export function linkFragmentInsertion(source: string, from: number, head: number, id: string): { from: number; to: number; insert: string } {
  const tail = source.slice(head)
  const end = /^[^\s)]*/.exec(tail)?.[0].length ?? 0
  const rest = tail.slice(end)
  const hasClose = /^\s*(?:(?:"[^"\n]*"|'[^'\n]*')\s*)?\)/.test(rest)
  return { from, to: head + end, insert: encodeURIComponent(id) + (hasClose ? '' : ')') }
}

export function wikiCandidates(files: readonly WikiFile[]): WikiCandidate[] {
  const spell = (file: WikiFile): string => file.extension === 'crv' ? file.path.slice(0, -4) : file.path
  const counts = new Map<string, number>()
  for (const file of files) { const name = spell(file).split('/').at(-1)!; counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1) }
  return files.map((file) => { const full = spell(file); const name = full.split('/').at(-1)!; const insert = counts.get(name.toLowerCase()) === 1 ? name : full; return { path: file.path, label: insert, insert } })
}

/** Find the canonical opener that still owns the caret, including nested brackets. */
function openCanonicalAt(before: string): number {
  const open = before.lastIndexOf(':wiki[')
  if (open < 0) return -1
  let depth = 1
  for (let at = open + 6; at < before.length; at++) {
    const char = before[at]
    if (char === '\\' && (before[at + 1] === '[' || before[at + 1] === ']')) { at++; continue }
    if (char === '[') depth++
    else if (char === ']') { depth--; if (depth === 0) return -1 }
  }
  return open
}

/** End of the current canonical target or heading, leaving its delimiter in place. */
function canonicalFieldEnd(source: string, open: number, from: number, heading: boolean): number {
  let depth = 1
  for (let at = open + 6; at < source.length; at++) {
    const char = source[at]
    if (char === '\\' && source[at + 1] === '|' && at >= from) return at
    if (char === '\\' && (source[at + 1] === '[' || source[at + 1] === ']')) { at++; continue }
    if (at >= from && (char === '|' || !heading && char === '#' || depth === 1 && char === ']')) return at
    if (char === '[') depth++
    else if (char === ']') { depth--; if (depth === 0) return at }
    if (char === '\n') return at
  }
  return source.length
}

export function wikiContext(source: string, head: number): WikiContext | null {
  const before = source.slice(0, head)
  const lineStart = before.lastIndexOf('\n') + 1
  const legacy = before.lastIndexOf('[[')
  const canonical = openCanonicalAt(before)
  const isLegacy = canonical < 0
  const open = isLegacy ? legacy : canonical
  const delimiter = isLegacy ? 2 : 6
  if (open < lineStart || isLegacy && before.lastIndexOf(']]') > open || openFenceBefore(source, head) !== null) return null
  const inner = source.slice(open + delimiter, head)
  if ((isLegacy && /[\]\n|]/.test(inner)) || (!isLegacy && /[\n|]/.test(inner)) || open > 0 && source[open - 1] === '\\') return null
  // Only the paragraph around the caret is parsed: a code span or comment never crosses a blank line, and fences were checked above.
  const start = Math.max(0, source.lastIndexOf('\n\n', open) + 1)
  const blank = source.indexOf('\n\n', head)
  const block = source.slice(start, blank === -1 ? source.length : blank)
  const at = open - start
  const blocked = mappedNodes(block).some((node) => node.start <= at && node.end > at && /^(?:code|code_span|inline_code|code_block|fenced_code|comment|critic_comment|raw_inline)$/.test(node.type))
  if (blocked) return null
  const hash = inner.indexOf('#')
  const embed = open > 0 && source[open - 1] === '!'
  const decode = (value: string): string => isLegacy ? value : unescapePunctuation(value)
  return hash < 0 ? { from: open + delimiter, query: decode(inner), embed } : { from: open + delimiter + hash + 1, query: decode(inner.slice(hash + 1)), target: decode(inner.slice(0, hash)), embed }
}

export function wikiInsertion(source: string, from: number, to: number, value: string, heading = false, headingId?: string, includePath?: string): { from: number; to: number; insert: string; cursor: number } {
  const escaped = heading ? escapeWikiText(value) : escapeWikiTarget(value)
  const before = source.slice(0, from)
  const canonicalOpen = openCanonicalAt(before)
  const legacyOpen = before.lastIndexOf('[[')
  const legacy = canonicalOpen < 0
  const end = legacy ? to + (heading ? /^(?:(?!\\\|)[^\]|\n])*/ : /^(?:(?!\\\|)[^\]|#\n])*/).exec(source.slice(to))![0].length : canonicalFieldEnd(source, canonicalOpen, to, heading)
  const tail = source.slice(end)
  const close = legacy ? ']]' : ']'
  const hasClose = tail.startsWith(close)
  const hasContinuation = /^\\?\|/.test(tail) || !heading && tail.startsWith('#')
  const replacement = `${escaped}${hasClose || hasContinuation ? '' : close}`
  if (!legacy) return { from, to: end, insert: replacement, cursor: from + escaped.length + (hasClose ? close.length : hasContinuation ? 0 : close.length) }
  const start = legacyOpen > 0 && source[legacyOpen - 1] === '!' ? legacyOpen - 1 : legacyOpen
  const embed = start < legacyOpen
  const written = source.slice(legacyOpen + 2, from)
  const prefix = `:wiki[${heading ? `${escapeWikiTarget(legacyWikiText(written.replace(/#.*$/, ''), false))}#` : written}`
  const lineEnd = source.indexOf('\n', end)
  const limit = lineEnd < 0 ? source.length : lineEnd
  const foundClose = source.indexOf(']]', end)
  const legacyClose = foundClose >= 0 && foundClose < limit ? foundClose : -1
  const continuation = hasContinuation ? source.slice(end, legacyClose >= 0 ? legacyClose : limit) : ''
  // The text after the target is already Carve source; a table cell spells the separator `\|`.
  const pipe = /\\?\|/.exec(continuation)
  const fragment = pipe ? continuation.slice(0, pipe.index) : continuation
  const alias = pipe ? `${pipe[0]}${escapeWikiLabel(continuation.slice(pipe.index + pipe[0].length))}` : ''
  const suffix = `${fragment.startsWith('#') ? `#${escapeWikiLabel(fragment.slice(1))}` : fragment}${alias}]`
  const insert = `${prefix}${escaped}${suffix}${embed ? '{embed}' : ''}`
  const replacedEnd = hasClose ? end + 2 : continuation ? legacyClose >= 0 ? legacyClose + 2 : limit : end
  if (embed && !source.slice(source.lastIndexOf('\n', start - 1) + 1, start).trim() && !source.slice(replacedEnd, limit).trim() && !alias) {
    const target = heading ? legacyWikiText(written.split('#', 1)[0], false) : value
    const fragmentId = heading ? headingId : fragment.startsWith('#') ? undefined : ''
    if (fragmentId !== undefined) {
      const include = `{{ ${includePathToken(includePath ?? withCrvExtension(target))}${fragmentId ? `#${fragmentId}` : ''} }}`
      return { from: start, to: replacedEnd, insert: include, cursor: start + include.length }
    }
  }
  return { from: start, to: replacedEnd, insert, cursor: start + prefix.length + escaped.length + (hasClose || !hasContinuation ? 1 : 0) }
}
