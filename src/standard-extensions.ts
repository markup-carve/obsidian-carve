import {
  citations, codeGroup, details, glossary, headingNumbers, listTable, mathBlock, mermaid,
  smartQuotes, spoiler, tabs, tocPlacement,
  withExtensions, type CitationMode, type CslEntry, type ExtensionBundle,
} from '@markup-carve/carve/extensions'

export interface ExtensionSettings {
  disclosures: boolean
  tabsAndCodeGroups: boolean
  navigation: boolean
  glossaryAndCitations: boolean
  listTables: boolean
  headingNumbers: boolean
  quoteLocale: string
  citationMode: CitationMode
}

/** The settings plus the CSL-JSON library the host loaded, which is not stored with them. */
export type RenderSettings = ExtensionSettings & { bibliography?: readonly CslEntry[] }

export const DEFAULT_EXTENSIONS: ExtensionSettings = {
  disclosures: true,
  tabsAndCodeGroups: true,
  navigation: true,
  glossaryAndCitations: true,
  listTables: true,
  headingNumbers: false,
  quoteLocale: 'en',
  citationMode: 'numbered',
}

/** One registration for parsing, rendering, and document transforms in every preview. */
export function standardExtensions(settings: RenderSettings = DEFAULT_EXTENSIONS): ExtensionBundle {
  const bundles: ExtensionBundle[] = [mathBlock(), mermaid(), smartQuotes({ locale: settings.quoteLocale })]
  if (settings.disclosures) bundles.push(details(), spoiler())
  if (settings.tabsAndCodeGroups) bundles.push(tabs(), codeGroup())
  // Only at a `::: toc` directive: Obsidian's Outline already lists every note's headings.
  if (settings.navigation) bundles.push(tocPlacement())
  if (settings.headingNumbers) bundles.push(headingNumbers())
  if (settings.glossaryAndCitations) bundles.push(glossary(), citations({ mode: settings.citationMode, ...(settings.bibliography ? { bibliography: settings.bibliography } : {}) }))
  if (settings.listTables) bundles.push(listTable())
  // Graphviz, chart, and Vega Lite need renderers this host does not ship.
  return withExtensions(...bundles)
}
