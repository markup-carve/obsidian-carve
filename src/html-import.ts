import { importDocument, writeWithDiagnostics } from '@markup-carve/carve'

export function importHtmlSource(html: string): { source: string; diagnostics: unknown[] } {
  const result = importDocument(html, { from: 'html', rawHtml: false })
  return { source: result.source, diagnostics: result.diagnostics }
}

interface TreeNode {
  type: string
  value?: string
  dir?: string
  children?: TreeNode[]
  attrs?: { keyValues?: [string, string][] }
  [key: string]: unknown
}

const STYLED_MARKS: [string, RegExp][] = [
  ['strong', /font-weight\s*:\s*(?:bold|[6-9]00)\b/i],
  ['emphasis', /font-style\s*:\s*italic\b/i],
  ['delete', /text-decoration(?:-line)?\s*:[^;]*\bline-through\b/i],
  ['underline', /text-decoration(?:-line)?\s*:[^;]*\bunderline\b/i],
]
const COPY_ATTRIBUTES = ['style', 'role', 'tabindex', 'aria-level']

/**
 * Drop the computed styles and editing attributes that browsers write into a copy, from the imported tree:
 * the importer needs them first, for widths, alignment and footnotes.
 */
function dropCopyNoise(node: TreeNode, outer: string[]): TreeNode[] {
  let style = ''
  const attrs = node.attrs
  if (attrs?.keyValues) {
    style = attrs.keyValues.find(([name]) => name === 'style')?.[1] ?? ''
    attrs.keyValues = attrs.keyValues.filter(([name]) => !COPY_ATTRIBUTES.includes(name))
    if (!attrs.keyValues.length) delete attrs.keyValues
    if (!Object.keys(attrs).length) delete node.attrs
  }
  if (node.dir === 'ltr' || node.dir === 'auto') delete node.dir
  const marks = node.type !== 'span' ? [] : STYLED_MARKS.filter(([type, pattern]) => pattern.test(style) &&
    !outer.includes(type) && (type !== 'underline' || !outer.includes('link'))).map(([type]) => type)
  const inner = [...outer, node.type, ...marks]
  for (const [key, value] of Object.entries(node)) {
    if (value && typeof (value as TreeNode).type === 'string') dropCopyNoise(value as TreeNode, inner)
    if (!Array.isArray(value) || key === 'extensions') continue
    const out: unknown[] = []
    for (const child of value as TreeNode[]) {
      if (typeof child?.type !== 'string') { out.push(child); continue }
      for (const item of dropCopyNoise(child, inner)) {
        const last = out[out.length - 1] as TreeNode | undefined
        if (item.type === 'text' && last?.type === 'text' && !item.attrs && !last.attrs) last.value = `${last.value}${item.value}`
        else out.push(item)
      }
    }
    node[key] = out
  }
  const bare = Object.keys(node).every(key => key === 'type' || key === 'children')
  const nodes = bare && (node.type === 'span' || node.type === 'div' && style) ? node.children ?? [] : [node]
  if (nodes.every(item => item.type === 'text' && !item.value?.trim())) return nodes
  return marks.reduce((children, type) => [{ type, children }], nodes)
}

function decodedFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

/** GitHub describes each footnote reference by the heading of the notes; a description that the copy holds stays. */
function keepDescriptions(link: Element, targets: ReadonlySet<string>): void {
  const kept = (link.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => targets.has(id))
  if (kept.length) link.setAttribute('aria-describedby', kept.join(' '))
  else link.removeAttribute('aria-describedby')
}

/** A browser copies the reference of a footnote with its full URL, and often without the note. */
function relinkFootnotes(body: HTMLElement): void {
  // The importer reads a note only from the list of such a section.
  const notes = body.querySelectorAll('section[role="doc-endnotes"] > ol > li[id], section.footnotes > ol > li[id]')
  const ids = new Set(Array.from(notes, note => note.id))
  const links = Array.from(body.querySelectorAll('a[role="doc-noteref"], a[data-footnote-ref], a.footnote-ref'))
  // The importer renumbers the notes and their references.
  const renumbered = new Set([...ids, ...links.map(link => link.id)])
  const targets = new Set(Array.from(body.querySelectorAll('[id]:not(h1, h2, h3, h4, h5, h6)'), element => element.id)
    .filter(id => !renumbered.has(id)))
  for (const link of links) {
    keepDescriptions(link, targets)
    const href = link.getAttribute('href') ?? ''
    const fragment = href.includes('#') ? href.slice(href.indexOf('#') + 1) : ''
    const id = [fragment, decodedFragment(fragment)].find(name => ids.has(name))
    if (id) {
      link.setAttribute('href', `#${id}`)
      link.setAttribute('role', 'doc-noteref')
      continue
    }
    link.removeAttribute('role')
    link.removeAttribute('data-footnote-ref')
    link.classList.remove('footnote-ref')
  }
}

const MONOSPACE = /font-family\s*:[^;]*(?:monospace|consolas|courier|menlo|monaco)/i

/**
 * Chrome copies a paragraph that is only inline code without the <code>: what is left is a span in its font.
 * A copy from a code block keeps its <pre>, or the white space of one.
 */
function markCopiedCode(body: HTMLElement): void {
  const spans = Array.from(body.children).filter(child => !['META', 'STYLE'].includes(child.tagName))
  if (!spans.length || Array.from(body.childNodes).some(node => node.nodeType === 3 && node.textContent?.trim())) return
  if (!spans.every(({ tagName, children, attributes }) => {
    const style = attributes.getNamedItem('style')?.value ?? ''
    return tagName === 'SPAN' && !children.length && MONOSPACE.test(style) && !/white-space\s*:\s*pre\b/i.test(style)
  })) return
  const code = body.ownerDocument.createElement('code')
  code.textContent = spans.map(span => span.textContent ?? '').join('')
  spans[0].replaceChildren(code)
  for (const span of spans.slice(1)) span.remove()
}

const PIXEL_WIDTH = /(?:^|;)\s*width\s*:\s*([\d.]+)px\s*(?:;|$)/i

/**
 * A browser copies the percent width of a column as the pixels it had on the page. Where every column has
 * such a width, each gets its share back, rounded to tenths that add up to 100 at most.
 */
function percentColumns(body: HTMLElement): void {
  for (const table of Array.from(body.querySelectorAll('table'))) {
    const written = Array.from(table.querySelectorAll(':scope > colgroup > col'))
    for (const column of written) {
      const width = column.getAttribute('width') ?? ''
      if (/^[\d.]+%$/.test(width) && !column.hasAttribute('style')) column.setAttribute('style', `width: ${width}`)
    }
    const columns = written.map(column => ({
      column, pixels: Number(PIXEL_WIDTH.exec(column.getAttribute('style') ?? '')?.[1] ?? 0),
      span: Math.min(Math.max(Math.trunc(Number(column.getAttribute('span'))) || 1, 1), 1000),
    }))
    const total = columns.reduce((sum, { pixels }) => sum + pixels, 0)
    // The copied width of a <col span> is that of all its columns together.
    const tenths = columns.map(({ pixels, span }) => Math.round(pixels / span / total * 1000))
    if (!tenths.length || !tenths.every(share => share > 0)) continue
    const widest = tenths.indexOf(Math.max(...tenths))
    const over = columns.reduce((sum, { span }, at) => sum + span * tenths[at], 0) - 1000
    if (over > 0) tenths[widest] -= Math.ceil(over / columns[widest].span)
    for (const [at, { column, span }] of columns.entries()) {
      column.setAttribute('style', `width: ${tenths[at] / 10}%`)
      // The importer reads one column per <col>.
      column.removeAttribute('span')
      column.replaceWith(...Array.from({ length: span }, () => column.cloneNode()))
    }
  }
}

export function pasteHtmlSource(html: string, plain: string): string {
  if (!html) return plain
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const body = doc.body
    let sole: Element | null = body
    while (sole && ['BODY', 'DIV', 'SPAN'].includes(sole.tagName)) {
      const children: Element[] = Array.from(sole.children).filter(child => !['META', 'STYLE'].includes(child.tagName))
      if (children.length !== 1 || Array.from(sole.childNodes).some(node => node.nodeType === 3 && node.textContent?.trim())) break
      sole = children[0]
    }
    if (sole?.tagName === 'PRE') return plain

    const monospace = Array.from(body.querySelectorAll('div[style]')).find(element =>
      MONOSPACE.test(element.getAttribute('style') ?? ''))
    if (monospace && body.textContent?.trim() === monospace.textContent?.trim() &&
      Array.from(body.querySelectorAll('*')).every(element => ['DIV', 'SPAN', 'BR', 'META', 'STYLE'].includes(element.tagName))) return plain

    for (const wrapper of Array.from(body.querySelectorAll('b[id^="docs-internal-guid"]'))) {
      wrapper.replaceWith(...Array.from(wrapper.childNodes))
    }
    relinkFootnotes(body)
    percentColumns(body)
    markCopiedCode(body)
    // The importer drops a <br> inside <pre>, which would join the lines.
    for (const br of Array.from(body.querySelectorAll('pre br'))) br.replaceWith('\n')
    const { tree } = importDocument(body.innerHTML, { from: 'html', rawHtml: false })
    const source = writeWithDiagnostics(dropCopyNoise(tree as unknown as TreeNode, [])[0] as unknown as typeof tree).source
    return source.trim() ? source : plain
  } catch {
    return plain
  }
}
