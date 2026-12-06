import {
  citations, codeGroup, details, glossary, headingNumbers, listTable, mathBlock, mermaid,
  smartQuotes, spoiler, standardTabsRenderer, tocPlacement, tocRenderers,
  withExtensions, type ExtensionBundle,
} from '@markup-carve/carve/extensions'
import { tabsExtensions } from '@markup-carve/carve'

export interface ExtensionSettings {
  disclosures: boolean
  tabsAndCodeGroups: boolean
  navigation: boolean
  glossaryAndCitations: boolean
  listTables: boolean
  headingNumbers: boolean
  quoteLocale: string
}

export const DEFAULT_EXTENSIONS: ExtensionSettings = {
  disclosures: true,
  tabsAndCodeGroups: true,
  navigation: true,
  glossaryAndCitations: true,
  listTables: true,
  headingNumbers: false,
  quoteLocale: 'en',
}

/** One registration for parsing, rendering, and document transforms in every preview. */
export function standardExtensions(settings: ExtensionSettings = DEFAULT_EXTENSIONS): ExtensionBundle {
  const bundles: ExtensionBundle[] = [mathBlock(), mermaid(), smartQuotes({ locale: settings.quoteLocale })]
  if (settings.disclosures) bundles.push(details(), spoiler())
  if (settings.tabsAndCodeGroups) bundles.push(
    { extensions: tabsExtensions, renderers: { 'carve.tabs': standardTabsRenderer() } }, codeGroup(),
  )
  if (settings.navigation) bundles.push({
    // Only at a `::: toc` directive: Obsidian's Outline already lists every note's headings.
    extensions: [tocPlacement()], renderers: { 'carve.tocPlacement': tocRenderers['carve.tocPlacement'] },
  })
  if (settings.headingNumbers) bundles.push({ extensions: [headingNumbers()], renderers: {} })
  if (settings.glossaryAndCitations) bundles.push(glossary(), citations())
  if (settings.listTables) bundles.push(listTable())
  // Graphviz, chart, and Vega Lite need renderers this host does not ship.
  return withExtensions(...bundles)
}
