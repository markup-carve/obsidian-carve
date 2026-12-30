import { wikilinkMatches } from './render.js'
import { applyLinkEdits, type LinkEdit } from './rename-links.js'
import { escapeWikiLabel, escapeWikiTarget, includePathToken, legacyWikiText } from './wiki-source.js'
import { withCrvExtension } from './metadata.js'
import { resolveVaultPath } from './includes.js'

export interface WikiConversion {
  text: string
  edits: LinkEdit[]
  simple: number
  labeled: number
  includes: number
  inlineEmbeds: number
  unresolvedEmbeds: number
  unresolvedSectionEmbeds: number
  labeledEmbeds: number
}

export interface WikiBuffer { getViewData(): string }

/** Prefer the open buffer holding edits that the vault has not saved yet. */
export function preferChangedWikiBuffer<T extends WikiBuffer>(views: readonly T[], cached: string): T | undefined {
  return views.find((view) => view.getViewData() !== cached) ?? views[0]
}

export const INTERNAL_SOURCE_DRAG = 'application/x-carve-source-drag'

export type HeadingIdResolver = (target: string, heading: string) => string | null
export type IncludePathResolver = (target: string) => string | null

/** Use a local include only when it names the file the wiki resolver found. */
export function includePathForWikiTarget(target: string, sourcePath: string, resolvedPath: string): string {
  const written = withCrvExtension(target)
  return resolveVaultPath(written, sourcePath) === resolvedPath ? written : `/${resolvedPath}`
}

function includeForTarget(target: string, fragment: string, resolveHeadingId?: HeadingIdResolver, resolveIncludePath?: IncludePathResolver): string | null {
  const path = resolveIncludePath ? resolveIncludePath(target) : withCrvExtension(target)
  if (path === null) return null
  const id = fragment ? resolveHeadingId?.(target, fragment.slice(1)) ?? null : ''
  if (id === null) return null
  return `{{ ${includePathToken(path)}${id ? `#${id}` : ''} }}`
}

export function convertLegacyWiki(source: string, resolveHeadingId?: HeadingIdResolver, resolveIncludePath?: IncludePathResolver): WikiConversion {
  if (!source.includes('[[')) return { text: source, edits: [], simple: 0, labeled: 0, includes: 0, inlineEmbeds: 0, unresolvedEmbeds: 0, unresolvedSectionEmbeds: 0, labeledEmbeds: 0 }
  const edits: LinkEdit[] = []
  let simple = 0
  let labeled = 0
  let includes = 0
  let inlineEmbeds = 0
  let unresolvedEmbeds = 0
  let unresolvedSectionEmbeds = 0
  let labeledEmbeds = 0
  for (const match of wikilinkMatches(source)) {
    if (!match.legacy) continue
    if (!match.embed) { if (match.alias) labeled++; else simple++ }
    const body = `${escapeWikiTarget(match.target + match.fragment)}${match.alias ? `${match.inRow ? '\\' : ''}|${escapeWikiLabel(match.alias)}` : ''}`
    let insert = `:wiki[${body}]${match.embed ? '{embed}' : ''}`
    if (match.embed) {
      const lineStart = source.lastIndexOf('\n', match.start - 1) + 1
      const lineEnd = source.indexOf('\n', match.end)
      const alone = !source.slice(lineStart, match.start).trim() && !source.slice(match.end, lineEnd < 0 ? source.length : lineEnd).trim()
      if (!alone) inlineEmbeds++
      else if (match.alias) labeledEmbeds++
      else {
        const include = includeForTarget(match.target, match.fragment, resolveHeadingId, resolveIncludePath)
        if (include === null) { unresolvedEmbeds++; if (match.fragment) unresolvedSectionEmbeds++ }
        else { insert = include; includes++ }
      }
    }
    edits.push({ from: match.start, to: match.end, insert })
  }
  return { text: applyLinkEdits(source, edits), edits, simple, labeled, includes, inlineEmbeds, unresolvedEmbeds, unresolvedSectionEmbeds, labeledEmbeds }
}

export function convertLegacyWikiEdits(source: string, resolveHeadingId?: HeadingIdResolver, resolveIncludePath?: IncludePathResolver): LinkEdit[] { return convertLegacyWiki(source, resolveHeadingId, resolveIncludePath).edits }

export function wikiDropSource(text: string, standalone = false, resolveHeadingId?: HeadingIdResolver, resolveIncludePath?: IncludePathResolver): string | null {
  const value = text.trim()
  const legacy = /^(!?)\[\[([^\]\n]+)\]\]$/.exec(value)
  if (legacy) {
    if (legacy[1] && standalone && !legacy[2].includes('|')) {
      const hash = legacy[2].indexOf('#')
      const target = hash < 0 ? legacy[2] : legacy[2].slice(0, hash)
      const include = includeForTarget(legacyWikiText(target, false), hash < 0 ? '' : legacyWikiText(legacy[2].slice(hash), false), resolveHeadingId, resolveIncludePath)
      if (include !== null) return include
    }
    const pipe = legacy[2].indexOf('|')
    const target = legacyWikiText(pipe < 0 ? legacy[2] : legacy[2].slice(0, pipe), pipe >= 0)
    return `:wiki[${escapeWikiTarget(target)}${pipe < 0 ? '' : `|${escapeWikiLabel(legacy[2].slice(pipe + 1))}`}]${legacy[1] ? '{embed}' : ''}`
  }
  // `Guide.v1` would read as a file with extension `.v1`, so such a name keeps `.crv`.
  if (/^[^\n]+\.crv$/i.test(value)) { const bare = value.replace(/\.crv$/i, ''); return `:wiki[${escapeWikiTarget(/\.[a-z0-9]+$/i.test(bare) ? value : bare)}]` }
  return null
}

/**
 * Vault paths in a file-explorer drag. Obsidian puts one `obsidian://open`
 * link per file in the drag data; a Markdown note's `file` has no extension.
 * Returns null when the data is not such a drag, so other drops keep their path.
 */
export function explorerDropPaths(data: string, vaultName: string): string[] | null {
  const lines = data.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (!lines.length || !lines.every((line) => line.startsWith('obsidian://open?'))) return null
  const paths: string[] = []
  for (const line of lines) {
    const params = new URLSearchParams(line.slice('obsidian://open?'.length))
    const file = params.get('file')
    if (params.get('vault') === vaultName && file) paths.push(file)
  }
  return paths
}

/**
 * The wiki target for a dropped note, and its Carve link.
 * A Carve note drops `.crv` unless the rest still looks like an extension
 * (`Guide.v1.crv`), as in `wikiDropSource`; any other file keeps its extension,
 * since a bare target resolves to a Carve note.
 */
export function explorerDropTarget(linktext: string): string {
  const bare = linktext.replace(/\.crv$/i, '')
  return bare !== linktext && !/\.[a-z0-9]+$/i.test(bare) ? bare : linktext
}

export function explorerDropWiki(target: string): string { return `:wiki[${escapeWikiTarget(target)}]` }

/** A source editor's native drag keeps CodeMirror's move semantics. */
export function wikiDropFromTransfer(transfer: Pick<DataTransfer, 'getData'> | null): string | null {
  if (!transfer || transfer.getData(INTERNAL_SOURCE_DRAG) === '1') return null
  return wikiDropSource(transfer.getData('text/plain'))
}
