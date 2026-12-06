import { NODE_TYPES, parse, type DocumentNode, type ExtensionDefinition } from '@markup-carve/carve'
import { toMarkdown } from '@markup-carve/carve/export'
import { stringify as stringifyYaml } from 'yaml'
import { parse as parseToml } from 'smol-toml'

export interface MarkdownResult { markdown: string; losses: string[] }

type TreeNode = { type: string; children?: TreeNode[]; [key: string]: unknown }

function nodeLabel(node: TreeNode): string {
  const pos = node.pos as { startLine?: number } | undefined
  return `${node.type}${pos?.startLine ? ` at line ${pos.startLine}` : ''}`
}

function asNodes(value: unknown): TreeNode[] | null {
  if (!Array.isArray(value)) return null
  return value.some((entry: unknown) => entry !== null && typeof entry === 'object' && 'type' in entry && typeof entry.type === 'string') ? value as TreeNode[] : null
}

export function exportMarkdown(source: string, extensions: readonly ExtensionDefinition[] = [], extraLosses: readonly string[] = []): MarkdownResult {
  const document = parse(source, { positions: true, extensions })
  const losses = [...extraLosses]
  const markers = new Map<string, string>()
  let markerId = 0
  const marker = (value: string): string => {
    let key: string
    do { key = `CARVEMARKDOWNMARKER${markerId++}END` } while (source.includes(key))
    markers.set(key, value)
    return key
  }
  const visit = (node: TreeNode, parent?: TreeNode): TreeNode => {
    const attrs = node.attrs as { id?: string; classes?: string[]; keyValues?: [string, string][] } | undefined
    const wiki = node.type === 'inline_extension' && node.name === 'carve.wiki'
    const unsupportedAttrs = attrs?.id || attrs?.classes?.length || attrs?.keyValues?.some(([name]) => !wiki || name !== 'embed')
    if (unsupportedAttrs) losses.push(`${nodeLabel(node)}: Dropped ${NODE_TYPES.block.includes(node.type) ? 'block' : 'inline'} attributes in Markdown`)
    if (node.type === 'comment') {
      const value = typeof node.value === 'string' ? node.value : ''
      const block = node.form === 'block' || value.includes('\n')
      const placeable = !value.includes('%%') && (block ? parent?.type === 'document' || parent?.type === 'paragraph' && parent.children?.length === 1 : parent?.type === 'paragraph')
      if (!placeable) { losses.push(`${nodeLabel(node)}: comment could not be placed in Obsidian Markdown`); return node }
      return block && parent?.type === 'document'
        ? { type: 'paragraph', children: [{ type: 'text', value: marker(`%%\n${value}\n%%`) }], pos: node.pos }
        : { type: 'text', value: marker(block ? `%%\n${value}\n%%` : `%%${value}%%`), pos: node.pos }
    }
    if (wiki) {
      const target = (node.props as { target?: unknown } | undefined)?.target
      const sourceBody = (node.source as { body?: string } | undefined)?.body
      if (typeof target !== 'string' || !target.trim()) { losses.push(`${nodeLabel(node)}: invalid wiki target`); return node }
      const label = sourceBody?.includes('|') ? sourceBody.slice(sourceBody.indexOf('|') + 1).trim() : ''
      const embed = attrs?.keyValues?.some(([name]) => name === 'embed') ?? false
      // A bare Carve target means `.crv`; Obsidian resolves a Markdown link to it only with the extension written.
      const hash = target.indexOf('#')
      const path = hash < 0 ? target : target.slice(0, hash)
      const linked = `${!path || /\.[a-z0-9]+$/i.test(path) ? path : `${path}.crv`}${hash < 0 ? '' : target.slice(hash)}`
      return { type: 'text', value: marker(`${embed ? '!' : ''}[[${linked}${label ? `|${label}` : ''}]]`), pos: node.pos }
    }
    if (node.type === 'inline_extension' || node.type === 'block_extension' || node.type === 'leaf_extension') losses.push(`${nodeLabel(node)}: extension semantics are not represented in Markdown`)
    if (node.type.startsWith('critic_') || node.type === 'insert' || node.type === 'delete' || node.type === 'substitute') losses.push(`${nodeLabel(node)}: review markup is not preserved`)
    if (node.type === 'directive' || node.type === 'div' || node.type === 'definition_list' || node.type === 'figure_group' || node.type === 'line_block') losses.push(`${nodeLabel(node)}: container semantics are not represented in Obsidian Markdown`)
    if (node.type === 'frontmatter' && node.format !== 'yaml') {
      try {
        const parsed: unknown = node.format === 'toml' ? parseToml(String(node.value)) : node.format === 'json' ? JSON.parse(String(node.value)) : null
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a metadata object')
        // The YAML writer keeps values only, so a TOML comment would vanish without a word.
        if (node.format === 'toml' && /^\s*#/m.test(String(node.value))) losses.push(`${nodeLabel(node)}: TOML comments are not kept in YAML frontmatter`)
        return { ...node, format: 'yaml', value: stringifyYaml(parsed).trimEnd() + '\n' }
      } catch { losses.push(`${nodeLabel(node)}: ${String(node.format)} frontmatter could not be converted to YAML`); return node }
    }
    const copy: TreeNode = { ...node }
    for (const [key, value] of Object.entries(node)) {
      const nodes = asNodes(value)
      if (nodes) copy[key] = nodes.map((child) => visit(child, node))
    }
    if (node.type === 'admonition') {
      if (node.groupLabel) losses.push(`${nodeLabel(node)}: group label is not represented in an Obsidian callout`)
      const title = copy.title as TreeNode[] | undefined
      const heading: TreeNode = { type: 'paragraph', children: [{ type: 'text', value: marker(`[!${String(node.kind)}]`) }, ...(title?.length ? [{ type: 'text', value: ' ' }, ...title] : [])] }
      return { type: 'block_quote', children: [heading, ...(copy.children ?? [])], pos: node.pos }
    }
    return copy
  }
  const transformed = visit(document as unknown as TreeNode) as unknown as DocumentNode
  const result = toMarkdown(transformed, { extensions, headingShift: 0, roundtrip: true, smartTypography: false, social: null, strictLosses: false, maxLosses: 1000 })
  for (const diagnostic of result.diagnostics) {
    if (diagnostic.code === 'markdown-attributes-dropped' && losses.some((item) => item.includes('Dropped block attributes in Markdown'))) continue
    losses.push(diagnostic.message)
  }
  if (result.suppressedDiagnostics) losses.push(`${result.suppressedDiagnostics} additional engine losses were suppressed`)
  // The writer escapes Obsidian's link brackets, so restore only generated markers.
  const markdown = result.output.replace(/CARVEMARKDOWNMARKER\d+END/g, (key) => markers.get(key) ?? key)
  return { markdown, losses: [...new Set(losses)] }
}
