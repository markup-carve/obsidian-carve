import type { CarveMetadata } from './metadata.js'

export interface BrokenLink { path: string; line: number; offset: number; target: string; embed: boolean }
export interface OutgoingLink { kind: 'Wiki link' | 'Embed' | 'Local link' | 'Include'; target: string; path: string | null }

/** Distinct destinations in one note, using the same resolvers as navigation and includes. */
export function outgoingLinks(metadata: CarveMetadata, sourcePath: string, resolveWiki: (target: string, sourcePath: string) => string | null, resolveLocal: (target: string, sourcePath: string) => string | null, resolveInclude: (target: string, sourcePath: string) => string | null): OutgoingLink[] {
  const entries: OutgoingLink[] = []
  const seen = new Set<string>()
  const add = (kind: OutgoingLink['kind'], target: string, resolve: typeof resolveWiki): void => {
    const path = resolve(target, sourcePath)
    const key = `${kind}\0${path ?? target}`
    if (seen.has(key)) return
    seen.add(key)
    entries.push({ kind, target, path })
  }
  for (const link of metadata.links) add(link.embed ? 'Embed' : 'Wiki link', link.target, resolveWiki)
  for (const target of metadata.references) add('Local link', target, resolveLocal)
  for (const target of metadata.includes) add('Include', target, resolveInclude)
  return entries
}

/** Wiki links in Carve notes whose target `resolve` cannot find, by note path and then line. */
export function brokenLinks(entries: ReadonlyMap<string, CarveMetadata>, resolve: (target: string, sourcePath: string) => string | null): BrokenLink[] {
  const broken: BrokenLink[] = []
  for (const [path, data] of entries) for (const link of data.links) if (resolve(link.target, path) === null) broken.push({ path, line: link.line, offset: link.offset, target: link.target, embed: link.embed })
  return broken.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
}

/** Carve notes no other note links to, embeds or includes; `linkedElsewhere` answers for links from outside the index, such as Markdown notes. */
export function orphanedNotes(entries: ReadonlyMap<string, CarveMetadata>, resolve: (target: string, sourcePath: string) => string | null, resolveInclude: (target: string, sourcePath: string) => string | null, linkedElsewhere: (path: string) => boolean): string[] {
  const linked = new Set<string>()
  const add = (target: string | null, path: string): void => { if (target !== null && target !== path) linked.add(target) }
  for (const [path, data] of entries) {
    for (const reference of [...data.links.map((link) => link.target), ...data.references]) add(resolve(reference, path), path)
    for (const include of data.includes) add(resolveInclude(include, path), path)
  }
  return [...entries.keys()].filter((path) => !linked.has(path) && !linkedElsewhere(path)).sort((a, b) => a.localeCompare(b))
}
