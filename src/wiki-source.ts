/** Text as Carve reads it: a backslash before ASCII punctuation only escapes it. */
export function unescapePunctuation(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1')
}

/** A target without the backslash of the `\|` that follows it in a table cell; `\\` at its end is its own. */
export function withoutCellEscape(raw: string): string {
  let run = 0
  while (raw[raw.length - 1 - run] === '\\') run++
  return run % 2 ? raw.slice(0, -1) : raw
}

/** The target or fragment of a legacy `[[...]]`; before a label, a table cell spells the pipe as `\|`. */
export function legacyWikiText(raw: string, labeled = false): string {
  return unescapePunctuation(labeled ? raw.replace(/\\$/, '') : raw)
}

/** A label that is already Carve source: its own escapes stay, bare brackets and backslashes get one. */
export function escapeWikiLabel(source: string): string {
  return source.replace(/\\[!-/:-@[-`{-~]|[\\[\]]/g, (part) => part.length > 1 ? part : `\\${part}`)
}

const escapeAll = (part: string): string => part.replace(/[^\p{L}\p{N}\s]/gu, '\\$&')

/** Escapes what `markup` matches, and a slash that would close italic text: `/a/ (b)` opens at the first one. */
function escapeMarkup(text: string, markup: RegExp): string {
  let open = false
  return text.replace(markup, (part, at: number) => {
    if (part !== '/') return escapeAll(part)
    if (open && !/[\p{L}\p{N}]/u.test(text[at + 1] ?? ' ')) return '\\/'
    if (!/[\p{L}\p{N}]/u.test(text[at - 1] ?? ' ') && /\S/.test(text[at + 1] ?? ' ')) open = true
    return part
  })
}

/** Plain text as a wiki label or heading fragment: markup is escaped, quotes and dashes stay typographic. */
export function escapeWikiText(text: string): string {
  return escapeMarkup(text, /[\\[\]`*{}]|%%+|\/+|:(?=[^\s:]+:)/g)
}

/** A wiki target that reads back as this file name: `Don't` and `a -- b` keep their characters. */
export function escapeWikiTarget(target: string): string {
  const hash = target.indexOf('#')
  const escaped = escapeMarkup(hash < 0 ? target : target.slice(0, hash), /[\\[\]`*{}'"]|--+|\.{3,}|[<>!=]{2,}|\+-|%%+|\/+|:(?=[^\s:]+:)/g)
  return hash < 0 ? escaped : `${escaped}#${escapeWikiText(target.slice(hash + 1))}`
}

export function includePathToken(path: string, quoted = false): string {
  return quoted || /[\s"\\{}#]/.test(path) ? `"${path.replace(/["\\]/g, '\\$&')}"` : path
}
