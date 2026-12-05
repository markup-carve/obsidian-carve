/** Escape wiki target delimiters that a vault filename can contain. */
export function escapeWikiTarget(target: string): string {
  return target.replace(/[\\[\]]/g, '\\$&')
}

export function includePathToken(path: string, quoted = false): string {
  return quoted || /[\s"\\{}#]/.test(path) ? `"${path.replace(/["\\]/g, '\\$&')}"` : path
}
