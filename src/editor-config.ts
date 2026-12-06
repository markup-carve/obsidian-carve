/**
 * Obsidian's editor settings that the Carve Source editor follows.
 *
 * The Source and Live split editors are the plugin's own CodeMirror
 * instances, so Obsidian does not apply these to them. Obsidian keeps them in
 * its vault config, which has no public reader; a missing reader falls back to
 * Obsidian's defaults.
 */
export interface EditorConfig { spellcheck: boolean; vimMode: boolean; readableLineLength: boolean }

export const DEFAULT_EDITOR_CONFIG: EditorConfig = { spellcheck: true, vimMode: false, readableLineLength: true }

export function editorConfig(vault: object): EditorConfig {
  const reader = (vault as { getConfig?: unknown }).getConfig
  const read = (key: keyof EditorConfig): boolean => {
    const value: unknown = typeof reader === 'function' ? (reader as (key: string) => unknown).call(vault, key) : undefined
    return typeof value === 'boolean' ? value : DEFAULT_EDITOR_CONFIG[key]
  }
  return { spellcheck: read('spellcheck'), vimMode: read('vimMode'), readableLineLength: read('readableLineLength') }
}
