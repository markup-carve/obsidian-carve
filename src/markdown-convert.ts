import { AST_VERSION, parse, write } from '@markup-carve/carve'
import { importDocument } from '@markup-carve/carve/import'
import { toMarkdown } from '@markup-carve/carve/export'
import { includePathForWikiTarget } from './wiki-convert.js'
import { withCrvExtension } from './metadata.js'
import { escapeWikiTarget } from './wiki-source.js'

export interface Conversion { source: string; losses: string[] }

export function folderLossLines(items: { path: string; losses: string[] }[]): string[] {
  return items.filter((item) => item.losses.length).flatMap((item) => [`${item.path}: ${item.losses.length} losses`, ...item.losses.slice(0, 5).map((loss) => `  ${loss}`), ...(item.losses.length > 5 ? [`  +${item.losses.length - 5} more`] : [])])
}

export async function currentConversionSource(filePath: string, activePath: string | undefined, buffer: (() => string) | undefined, read: () => Promise<string>): Promise<string> {
  return activePath === filePath && buffer ? buffer() : read()
}

export async function replaceConvertedNote<T extends { path: string }>(file: T, target: string, content: string, rename: (file: T, path: string) => Promise<void>, modify: (file: T, content: string) => Promise<void>): Promise<void> {
  const original = file.path
  await rename(file, target)
  try { await modify(file, content) }
  catch (error) {
    try { await rename(file, original) }
    catch (rollbackError) { throw new AggregateError([error, rollbackError], `Conversion failed and ${original} could not be restored`) }
    throw error
  }
}

/** Reads each note from disk, or from the open view that holds unsaved edits when one does. */
export async function readFolderConversionSources<T extends { path: string }>(files: T[], buffers: ReadonlyMap<string, ReadonlyArray<() => string>>, read: (file: T) => Promise<string>): Promise<{ sources: { file: T; source: string }[]; failed: T[] }> {
  const sources: { file: T; source: string }[] = []
  const failed: T[] = []
  for (const file of files) {
    try {
      const saved = await read(file)
      const open = (buffers.get(file.path) ?? []).map((buffer) => buffer())
      sources.push({ file, source: open.find((text) => text !== saved) ?? saved })
    } catch { failed.push(file) }
  }
  return { sources, failed }
}

export function availableNotePath(path: string, exists: (path: string) => boolean): string {
  if (!exists(path)) return path
  const dot = path.lastIndexOf('.')
  const stem = path.slice(0, dot), extension = path.slice(dot)
  let number = 1
  while (exists(`${stem} ${number}${extension}`)) number++
  return `${stem} ${number}${extension}`
}

type TreeNode = { type: string; value?: string; children?: TreeNode[]; [key: string]: unknown }
type Options = { resolve?: (target: string) => 'carve' | 'markdown' | null; resolvePath?: (target: string) => string | null; sourcePath?: string; targetPath?: string; calloutRegions?: string[][] }
const supportedKinds = new Set(['note', 'tip', 'warning', 'danger', 'info', 'success', 'example', 'quote'])
const textNode = (value: string): TreeNode => ({ type: 'text', value })
const parsedBlock = (source: string): TreeNode => (parse(source) as unknown as TreeNode).children![0]
const parsedInline = (source: string): TreeNode => parsedBlock(source).children![0]
const encodePath = (path: string): string => path.split('/').map((part) => encodeURIComponent(part).replace(/[()!'*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)).join('/')
const safeDecode = (value: string): string => { try { return decodeURIComponent(value) } catch { return value } }

function transformBlocks(nodes: TreeNode[], options: Options, losses: string[], source: string): TreeNode[] {
  const output: TreeNode[] = []
  for (let position = 0; position < nodes.length; position++) {
    const node = nodes[position]
    if ((node.type === 'paragraph' || node.type === 'heading') && node.children && (node.children[0]?.value ?? '').trim() !== '%%') {
      // The text before the comment keeps its block: a heading stays a heading.
      const opener = (children: TreeNode[]): TreeNode => node.type === 'heading' ? { ...node, children } : { type: 'paragraph', children }
      const markerCount = (items: TreeNode[]): number => items.reduce((count, item) => count + (item.type === 'text' ? (item.value?.match(/%%/g)?.length ?? 0) : 0), 0)
      if (markerCount(node.children) % 2) {
        let end = position + 1
        const odd = (item: TreeNode): boolean => textMarkers(item) % 2 === 1
        while (end < nodes.length && !odd(nodes[end])) end++
        if (end < nodes.length && nodes[end].type !== 'paragraph') {
          // The comment closes inside a heading, list or quote: hide that whole block rather than expose part of it.
          const [before, hiddenStart] = splitAtMarker(node.children, 'last')
          const hidden = [...inlineLines(hiddenStart), '', ...nodes.slice(position + 1, end + 1).flatMap((item) => [...writtenLines(item), ''])].slice(0, -1)
          losses.push(`text after a comment that ends inside a ${nodes[end].type.replace('_', ' ')} kept in the comment`)
          if (trimInline(before).length) output.push(opener(transformInline(trimInline(before), options, losses)))
          output.push(...hidden.map((line) => ({ type: 'comment', form: 'line', value: line })))
          position = end
          continue
        }
        if (end < nodes.length) {
          const between = nodes.slice(position + 1, end)
          if (node.type === 'paragraph' && between.every((item) => item.type === 'paragraph')) {
            let parts = node.children.slice()
            for (const item of [...between, nodes[end]]) parts = [...parts, textNode('\n\n'), ...item.children!]
            const converted = transformInline(parts, options, losses)
            output.push({ type: 'paragraph', children: converted.map((part) => part.type === 'comment' && typeof part.value === 'string' ? { ...part, value: part.value.replace(/\s*\n\s*/g, ' ') } : part) })
          } else {
            // A comment across headings, lists or code becomes line comments between the text around it.
            const [before, hiddenStart] = splitAtMarker(node.children, 'last')
            const [hiddenEnd, after] = splitAtMarker(nodes[end].children!, 'first')
            const hidden = [...inlineLines(hiddenStart), '', ...between.flatMap((item) => [...writtenLines(item), '']), ...inlineLines(hiddenEnd)]
            if (trimInline(before).length) output.push(opener(transformInline(trimInline(before), options, losses)))
            output.push(...hidden.map((line) => ({ type: 'comment', form: 'line', value: line })))
            if (trimInline(after).length) output.push({ type: 'paragraph', children: transformInline(trimInline(after), options, losses) })
          }
          position = end
          continue
        }
      }
    }
    const lines = (item: TreeNode): string[] | null => item.type === 'paragraph' && item.children?.every((part) => part.type === 'text' || part.type === 'soft_break')
      ? item.children.map((part) => part.type === 'soft_break' ? '\n' : part.value ?? '').join('').split('\n') : null
    const first = lines(node)
    if (first?.[0]?.trim() === '%%') {
      let end = position
      let content = first.slice(1)
      // Blocks inside the comment stay hidden as their Carve source, one line comment per line.
      // A closing marker right after a quote or list is absorbed into it, so that block closes the comment too.
      const closes = (line: string | undefined): boolean => line?.trim() === '%%' || /^\s*(?:(?:> ?)+|[-*+] |\d+[.)] |\. )?\\?%%\s*$/.test(line ?? '')
      // The closing marker can sit inside a paragraph, with text after it that stays visible.
      let closeAt = content.findIndex(closes)
      while (closeAt < 0 && end + 1 < nodes.length) {
        const next = lines(nodes[end + 1]) ?? writtenLines(nodes[end + 1])
        content = [...content, '', ...next]
        end++
        closeAt = content.findIndex(closes)
      }
      if (closeAt >= 0) {
        output.push(...content.slice(0, closeAt).map((line) => ({ type: 'comment', form: 'line', value: line })))
        const rest = content.slice(closeAt + 1)
        if (rest.some((line) => line.trim())) output.push({ type: 'paragraph', children: transformInline(rest.flatMap((line, index) => index ? [{ type: 'soft_break' }, textNode(line)] : [textNode(line)]), options, losses) })
        position = end
        continue
      }
    }
    if (node.type === 'block_quote' && node.children?.[0]?.type === 'paragraph') {
      const first = node.children[0]
      const marker = /^\[!([a-z][\w-]*)\]([-+])?(?:[ \t]+([^\n]*))?/i.exec(first.children?.[0]?.value ?? '')
      if (marker) {
        if (marker[2]) losses.push('callout fold state dropped')
        const kind = marker[1].toLowerCase()
        if (!supportedKinds.has(kind)) losses.push(`callout kind ${kind} converted to note`)
        const remaining = (first.children ?? []).slice()
        const tail = (remaining[0].value ?? '').slice(marker[0].length)
        if (tail) remaining[0] = textNode(tail)
        else remaining.shift()
        const breakAt = remaining.findIndex((part) => part.type === 'soft_break')
        const title = transformInline([...(marker[3]?.trim() ? [textNode(marker[3].trim())] : []), ...remaining.slice(0, breakAt < 0 ? remaining.length : breakAt)], options, losses)
        if (breakAt < 0) remaining.length = 0
        else remaining.splice(0, breakAt + 1)
        const body = remaining.length ? [{ type: 'paragraph', children: remaining }, ...node.children.slice(1)] : node.children.slice(1)
        // GFM loses explicit quote depth on lazy continuations, so inspect source markers for that boundary.
        const region = options.calloutRegions?.shift() ?? source.split('\n')
        for (let index = 0; index < body.length; index++) {
          const nested = body[index]
          const paragraph = nested.type === 'block_quote' ? nested.children?.[0] : undefined
          if (paragraph?.type !== 'paragraph') continue
          const parts = paragraph.children ?? []
          // Walk the callout's lines in order, so a repeated text matches the line it came from.
          const depth = (line: string): number => /^\s*((?:> ?)*)/.exec(line)![1].replace(/ /g, '').length
          const stripped = (line: string): string => line.replace(/^\s*(?:> ?)*/, '')
          let cursor = 0
          const lineOf = (value: string): number => {
            const found = region.findIndex((line, at) => at >= cursor && stripped(line) === value)
            if (found >= 0) cursor = found + 1
            return found
          }
          // Group the paragraph's lines by the quote depth they were written at: depth 1 is callout body, deeper stays nested.
          const lines: TreeNode[][] = [[]]
          for (const part of parts) { if (part.type === 'soft_break') lines.push([]); else lines.at(-1)!.push(part) }
          let current = 2
          const depths = lines.map((line) => {
            if (line.length === 1 && line[0].type === 'text') { const at = lineOf(line[0].value ?? ''); if (at >= 0) current = depth(region[at]) >= 2 ? 2 : 1 }
            return current
          })
          if (depths.every((value) => value === 2)) continue
          const join = (group: TreeNode[][]): TreeNode[] => group.flatMap((line, at) => at ? [{ type: 'soft_break' }, ...line] : line)
          const pieces: TreeNode[] = []
          for (let start = 0; start < lines.length;) {
            let end = start
            while (end + 1 < lines.length && depths[end + 1] === depths[start]) end++
            const paragraphNode = { ...paragraph, children: join(lines.slice(start, end + 1)) }
            pieces.push(depths[start] === 2 ? { ...nested, children: [paragraphNode] } : paragraphNode)
            start = end + 1
          }
          const rest = nested.children!.slice(1)
          if (rest.length) {
            const last = pieces.at(-1)!
            if (last.type === 'block_quote') last.children = [...last.children!, ...rest]
            else pieces.push({ ...nested, children: rest })
          }
          body.splice(index, 1, ...pieces)
          index += pieces.length - 1
        }
        output.push({ type: 'admonition', kind: supportedKinds.has(kind) ? kind : 'note', ...(title.length ? { title } : {}), children: transformBlocks(body, options, losses, source) })
        continue
      }
    }
    // A reference definition must keep the destination of the links that use it.
    if (node.type === 'link_reference_definition' && typeof node.href === 'string') {
      output.push({ ...node, href: retargetHref(node.href, options) ?? node.href })
      continue
    }
    if (node.children && node.type !== 'code_block' && node.type !== 'raw_block' && node.type !== 'frontmatter') {
      if (node.type === 'paragraph' || node.type === 'heading') {
        const raw = node.children.map((part) => part.type === 'text' ? part.value ?? '' : part.type === 'soft_break' ? '\n' : '\u0000').join('')
        if (node.type === 'paragraph' && /^%%\n[\s\S]+\n%%$/.test(raw)) {
          output.push(...raw.slice(3, -3).split('\n').map((line) => ({ type: 'comment', form: 'line', value: line })))
          continue
        }
        const children = transformInline(node.children, options, losses)
        if (node.type === 'paragraph' && children.length === 1 && children[0].type === 'inline_extension' && (children[0].attrs as { keyValues?: string[][] } | undefined)?.keyValues?.some(([key]) => key === 'embed')) {
          const target = children[0].children?.map((part) => part.type === 'tag' ? `#${String(part.name)}` : part.value ?? '').join('') ?? ''
          const [path, section] = target.split('#', 2)
          // An unresolved embed stays a wiki embed: an include would fix a target that may later be a Markdown note.
          const missingMarkdown = Boolean(options.resolvePath) && !options.resolvePath!(path)
          if (missingMarkdown) losses.push(`embed of ${path} not found; kept as a wiki embed`)
          if (!section && !missingMarkdown && !target.includes('|') && options.resolve?.(path) !== 'markdown') {
            const resolved = options.resolvePath?.(path)
            const include = resolved && options.sourcePath ? includePathForWikiTarget(path, options.sourcePath, resolved.replace(/\.md$/i, '.crv')) : withCrvExtension(path)
            output.push({ type: 'include', path: include })
            continue
          }
          if (section) losses.push('1 section embeds kept as link embeds')
        }
        // The writer spells a paragraph holding only an image as an image block, which it marks with this role.
        output.push({ ...node, children, ...(node.type === 'paragraph' && children.length === 1 && children[0].type === 'image' ? { role: 'image' } : {}) })
      } else output.push({ ...node, children: node.type === 'table_cell' ? transformInline(node.children, options, losses) : transformBlocks(node.children, options, losses, source) })
    } else output.push(node)
  }
  return output
}

/** `%%` markers in the text of a block; code, math and raw HTML hold none. */
const textMarkers = (node: TreeNode): number => node.type === 'text'
  ? node.value?.match(/%%/g)?.length ?? 0
  : ['code_block', 'code_span', 'code', 'raw_block', 'raw_inline', 'verbatim', 'math_inline', 'math_block'].includes(node.type) ? 0 : (node.children ?? []).reduce((count, child) => count + textMarkers(child), 0)
const writeNodes = (children: TreeNode[]): string => write({ ...(parse('') as unknown as TreeNode), children } as unknown as Parameters<typeof write>[0]).replace(/\n+$/, '')
const writtenLines = (block: TreeNode): string[] => writeNodes([block]).split('\n')
const inlineLines = (parts: TreeNode[]): string[] => {
  const trimmed = trimInline(parts)
  return trimmed.length ? writeNodes([{ type: 'paragraph', children: trimmed }]).split('\n') : []
}
function trimInline(parts: TreeNode[]): TreeNode[] {
  const out = parts.filter((part) => part.type !== 'text' || part.value)
  while (out[0]?.type === 'soft_break') out.shift()
  while (out.at(-1)?.type === 'soft_break') out.pop()
  if (out[0]?.type === 'text') out[0] = textNode((out[0].value ?? '').replace(/^\s+/, ''))
  const last = out.length - 1
  if (out[last]?.type === 'text') out[last] = textNode((out[last].value ?? '').replace(/\s+$/, ''))
  return out.filter((part) => part.type !== 'text' || part.value)
}

/** Splits inline nodes around the first or last `%%` in their text, dropping the marker. */
function splitAtMarker(parts: TreeNode[], which: 'first' | 'last'): [TreeNode[], TreeNode[]] {
  const order = parts.map((_, index) => index)
  for (const index of which === 'first' ? order : order.reverse()) {
    const part = parts[index]
    if (part.type !== 'text') continue
    const at = which === 'first' ? (part.value ?? '').indexOf('%%') : (part.value ?? '').lastIndexOf('%%')
    if (at < 0) continue
    return [[...parts.slice(0, index), textNode((part.value ?? '').slice(0, at))], [textNode((part.value ?? '').slice(at + 2)), ...parts.slice(index + 1)]]
  }
  return [parts, []]
}

/** The destination of a Markdown link that points at the note being converted or at one converted with it. */
function retargetHref(href: string, options: Options): string | null {
  if (!options.sourcePath) return null
  const hrefPath = href.split('#', 1)[0]
  const path = safeDecode(hrefPath).replace(/^\.\//, '')
  if (!/\.md$/i.test(path)) return null
  if (options.resolvePath?.(path) === options.sourcePath) {
    const name = options.targetPath?.split('/').at(-1) ?? options.sourcePath.split('/').at(-1)!.replace(/\.md$/i, '.crv')
    return hrefPath.slice(0, hrefPath.lastIndexOf('/') + 1) + encodeURIComponent(name) + href.slice(hrefPath.length)
  }
  // The extension may be percent-encoded, as in `Other%2Emd`.
  return options.resolve?.(path) === 'carve' ? hrefPath.replace(/(?:\.|%2E)md$/i, '.crv') + href.slice(hrefPath.length) : null
}

function transformInline(nodes: TreeNode[], options: Options, losses: string[]): TreeNode[] {
  const out: TreeNode[] = []
  for (const node of pairComments(nodes)) {
    if (node.type === 'link' && typeof node.href === 'string') {
      const href = retargetHref(node.href, options)
      if (href !== null) { out.push({ ...node, href }); continue }
    }
    if (node.type !== 'text') {
      if (node.children && !['code_span', 'raw_inline', 'verbatim', 'math_inline', 'link', 'image', 'inline_extension'].includes(node.type)) out.push({ ...node, children: transformInline(node.children, options, losses) })
      else out.push(node)
      continue
    }
    const value = node.value ?? ''
    const pattern = /(!?)\[\[([^\]\n]+)\]\]|(^|[\s(])#([^\s#.,;:!?()[\]{}'"]+)/gu
    let last = 0
    for (const match of value.matchAll(pattern)) {
      const lead = match[4] !== undefined ? match[3].length : 0
      if (match.index + lead > last) out.push(textNode(value.slice(last, match.index + lead)))
      if (match[4] !== undefined) {
        const tag = parsedInline(`#${match[4]}`)
        if (tag.type === 'tag' && tag.name === match[4]) out.push(tag)
        else {
          if (/^[^/]+\//.test(match[4]) && !/^\d+$/.test(match[4].split('/')[0])) losses.push(`nested tag #${match[4]} kept as text`)
          out.push(textNode(match[0].slice(lead)))
        }
        last = match.index + match[0].length
        continue
      }
      const divider = match[2].indexOf('|')
      const path = divider < 0 ? match[2] : match[2].slice(0, divider)
      const alias = divider < 0 ? undefined : match[2].slice(divider + 1).replaceAll('\\|', '|')
      const target = path.split('#', 1)[0]
      // The vault decides what a target is: `Guide.v1` can be a note and `photo` an image.
      const resolved = options.resolvePath?.(target) ?? null
      const note = /\.md$/i.test(resolved ?? '')
      const attachment = resolved ? !/\.(?:crv|md)$/i.test(resolved) : /\.[^./]+$/.test(target) && !/\.(?:crv|md)$/i.test(target)
      if (match[1] && attachment) {
        const name = (resolved ?? target).split('/').at(-1)!
        const size = alias?.match(/^(\d+)(?:x(\d+))?$/)
        // Carve resolves a bare path against the note's folder, Obsidian against the vault, so write what Obsidian found.
        const folder = options.sourcePath?.slice(0, options.sourcePath.lastIndexOf('/') + 1) ?? ''
        const located = resolved ? resolved.startsWith(folder) ? resolved.slice(folder.length) : `/${resolved}` : target
        const destination = encodePath(located) + path.slice(target.length)
        const label = (size ? name : alias ?? name).replace(/[\\[\]]/g, '\\$&')
        const form = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(resolved ?? target) ? `![${label}](${destination})${size ? `{width=${size[1]}${size[2] ? ` height=${size[2]}` : ''}}` : ''}` : `[${label}](${destination})`
        if (!form.startsWith('!')) losses.push(`embed of ${target} converted to a link`)
        out.push(parsedInline(form))
      } else {
        let explicit = path
        if (!path.startsWith('#')) {
          const resolved = options.resolvePath?.(target)
          if (options.sourcePath && resolved === options.sourcePath) {
            const name = options.targetPath?.split('/').at(-1) ?? options.sourcePath.split('/').at(-1)!.replace(/\.md$/i, '.crv')
            explicit = target.slice(0, target.lastIndexOf('/') + 1) + name + path.slice(target.length)
          } else if (options.resolve?.(target) === 'markdown' && !/\.md$/i.test(target)) explicit = target + '.md' + path.slice(target.length)
          else if (/\.md$/i.test(target) && options.resolve?.(target) === 'carve') explicit = target.replace(/\.md$/i, '.crv') + path.slice(target.length)
          else if (/\.[^./]+$/.test(target) && !/\.(?:crv|md)$/i.test(target) && (/\.crv$/i.test(resolved ?? '') || (note && options.resolve?.(target) === 'carve'))) explicit = target + '.crv' + path.slice(target.length)
        }
        const self = Boolean(options.sourcePath) && options.resolvePath?.(target) === options.sourcePath
        if (match[1] && !self && options.resolve?.(target) === 'markdown') {
          const linkPath = /\.md$/i.test(target) ? target : target + '.md'
          const label = alias ?? linkPath.split('/').at(-1)!
          losses.push(`embed of ${linkPath} converted to a link`)
          out.push(parsedInline(`[${label}](${encodePath(linkPath)}${path.slice(target.length)})`))
        } else out.push(parsedInline(`:wiki[${escapeWikiTarget(explicit)}${alias === undefined ? '' : `|${escapeWikiTarget(alias).replaceAll('|', '\\|')}`} ]${match[1] ? '{embed}' : ''}`.replace(' ]', ']')))
      }
      last = match.index + match[0].length
    }
    if (last < value.length) out.push(textNode(value.slice(last)))
    if (!last && !value.length) out.push(node)
  }
  return out
}

function pairComments(nodes: TreeNode[]): TreeNode[] {
  const result: TreeNode[] = []
  let open: TreeNode[] | null = null
  for (const node of nodes) {
    if (node.type !== 'text') { (open ?? result).push(node); continue }
    const parts = (node.value ?? '').split('%%')
    for (let i = 0; i < parts.length; i++) {
      if (parts[i]) (open ?? result).push(textNode(parts[i]))
      if (i < parts.length - 1) {
        if (open) {
          const value = open.map((part) => part.type === 'text' ? part.value : part.type === 'soft_break' ? '\n' : toMarkdown({ type: 'document', astVersion: AST_VERSION, children: [{ type: 'paragraph', children: [part] }] } as Parameters<typeof toMarkdown>[0]).output.trim()).join('').trim()
          result.push({ type: 'comment', form: 'braced', value })
          open = null
        } else open = []
      }
    }
  }
  if (open) result.push(textNode('%%'), ...open)
  return result
}

/** The characters around the token of an escaped mark: a wiki link after it must not touch a word, and a space would be trimmed. */
const WORD_EDGES = ['', '\uE000'], MARK_EDGES = ['\u2058', '\u2058']

export function markdownToCarve(source: string, options: Options = {}): Conversion {
  // The importer drops the backslash of `\[[` and `\[!`, so escaped Obsidian markers travel as unique tokens.
  const escapes: Array<[string, string]> = ['\\[[', '\\[!', '\\]', '\\|', '\\!', '\\#', '\\%'].map((escaped, index) => {
    let token = `CarveEscaped${index}x`
    while (source.includes(token)) token += 'x'
    return [token, escaped]
  })
  const wikiLinks = [...source.matchAll(/\\.|\[\[(?:\\.|[^[\]\n\\])*\]\]/g)].filter((match) => match[0].startsWith('[[')).map((match) => [match.index, match.index + match[0].length])
  // Only an odd run of backslashes escapes the marker after it; `\\[[` is a literal backslash and a live link.
  const protectedSource = source.replace(/(\\+)(\[\[|\[!|\]|\||!|#|%)/g, (found, slashes: string, marker: string, at: number) => {
    if (slashes.length % 2 === 0) return found
    const entry = escapes.find(([, escaped]) => escaped === `\\${marker}`)
    // The emphasis rules read an escaped mark as punctuation. In a wiki link that would split its text, so there it is part of a word.
    const [before, after] = wikiLinks.some(([from, to]) => at > from && at < to) ? WORD_EDGES : MARK_EDGES
    return entry ? slashes.slice(1) + before + entry[0] + after : found
  })
  // Callouts are transformed in source order, so each takes the quote lines from its own marker on.
  const sourceLines = source.split('\n')
  // A callout marker inside code or an HTML comment is text, not a callout start.
  let fence: string | null = null
  let htmlComment = false
  const inCode = sourceLines.map((line) => {
    if (htmlComment || /^\s*<!--/.test(line)) { htmlComment = !line.includes('-->'); return true }
    const open = /^\s*(?:> ?)*(`{3,}|~{3,})/.exec(line)?.[1]
    // A closing fence carries nothing but whitespace after its marker.
    const close = /^\s*(?:> ?)*(`{3,}|~{3,})\s*$/.exec(line)?.[1]
    if (fence) { if (close && close[0] === fence[0] && close.length >= fence.length) fence = null; return true }
    if (open) { fence = open; return true }
    return /^(?: {4}|\t)/.test(line)
  })
  const calloutRegions = sourceLines.flatMap((line, index) => {
    if (inCode[index] || !/^\s*(?:> ?)+\[![a-z]/i.test(line)) return []
    let end = index + 1
    while (end < sourceLines.length && /^\s*>/.test(sourceLines[end])) end++
    return [sourceLines.slice(index, end)]
  })
  options = { ...options, calloutRegions }
  const imported = importDocument(protectedSource, { from: 'gfm', math: true, highlight: true, fencedDivs: true })
  const losses = imported.diagnostics.filter((entry) => entry.channel === 'render-loss' || entry.fidelity === 'degraded' || entry.fidelity === 'dropped').map((entry) => entry.message)
  const document = imported.tree as unknown as TreeNode
  document.children = transformBlocks(document.children ?? [], options, losses, source)
  // Carve has no block ids in Obsidian's `^id` form, so a block reference loses its target.
  const prose = (nodes: TreeNode[]): string[] => nodes.flatMap((node) => node.type === 'text' ? [node.value ?? ''] : node.type === 'soft_break' ? ['\n'] : ['code_block', 'code_span', 'code', 'raw_block', 'raw_inline'].includes(node.type) ? [] : [...prose(node.children ?? []), '\n'])
  for (const id of new Set([...prose(document.children ?? []).join('').matchAll(/(?:^|\s)\^([A-Za-z0-9-]+)\s*$/gm)].map((match) => match[1]))) losses.push(`block id ^${id} has no Carve equivalent; links to it open the note`)
  const rawHtml = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap((node) => [...(node.type === 'raw_block' || node.type === 'raw_inline' ? [node] : []), ...rawHtml(node.children ?? [])])
  for (const node of rawHtml(document.children ?? [])) losses.push(`raw HTML shown as code: ${String(node.value ?? '').trim().slice(0, 40)}`)
  const written = write(document as unknown as Parameters<typeof write>[0])
  // An image embed's destination carries the token percent-encoded, and there the backslash is not part of the name.
  const restore = (value: string): string => [WORD_EDGES, MARK_EDGES].reduce((all, [before, after]) => escapes.reduce((text, [name, escaped]) => { const token = before + name + after; return text.replaceAll(token, escaped).replaceAll(encodeURIComponent(token), encodeURIComponent(escaped.slice(1))) }, all), value)
  return { source: restore(written), losses: losses.map(restore) }
}
