/** Text as Carve reads it: a backslash before ASCII punctuation only escapes it. */
export function unescapePunctuation(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1')
}

/** The target or fragment of a legacy `[[...]]`; before a label, a table cell spells the pipe as `\|`. */
export function legacyWikiText(raw: string, labeled = false): string {
  return unescapePunctuation(labeled ? raw.replace(/\\$/, '') : raw)
}

/** A label that is already Carve source: its own escapes stay, bare brackets and backslashes get one. */
export function escapeWikiLabel(source: string): string {
  return source.replace(/\\[!-/:-@[-`{-~]|[\\[\]]/g, (part) => part.length > 1 ? part : `\\${part}`)
}

/** Escape wiki target delimiters that a vault filename can contain. */
export function escapeWikiTarget(target: string): string {
  return target.replace(/[\\[\]]/g, '\\$&')
}

export function includePathToken(path: string, quoted = false): string {
  return quoted || /[\s"\\{}#]/.test(path) ? `"${path.replace(/["\\]/g, '\\$&')}"` : path
}
