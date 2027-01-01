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
  const copied = Array.from(body.children).filter(child => !['META', 'STYLE'].includes(child.tagName))
  const spans = copied.filter(child => child.tagName !== 'BR')
  if (!spans.length || Array.from(body.childNodes).some(node => node.nodeType === 3 && node.textContent?.trim())) return
  if (!spans.every(({ tagName, children, attributes }) => {
    const style = attributes.getNamedItem('style')?.value ?? ''
    return tagName === 'SPAN' && Array.from(children).every(child => child.tagName === 'BR') && MONOSPACE.test(style) && !/white-space\s*:\s*pre\b/i.test(style)
  })) return
  // Chrome ends a copy with a break that is no part of it; a break in code is a space (C2-M-022).
  if (copied[copied.length - 1].tagName === 'BR') copied.pop()?.remove()
  const inside = copied.slice(copied.indexOf(spans[0]), copied.indexOf(spans[spans.length - 1]))
  for (const br of [...inside.filter(child => child.tagName === 'BR'), ...spans.flatMap(span => Array.from(span.querySelectorAll('br')))]) br.replaceWith(' ')
  body.normalize()
  let code: HTMLElement | undefined
  let marks = ''
  for (const span of spans) {
    const style = span.getAttribute('style') ?? ''
    const own = STYLED_MARKS.filter(([, pattern]) => pattern.test(style)).join()
    if (!code || own !== marks) {
      code = body.ownerDocument.createElement('code')
      code.textContent = span.textContent
      span.replaceChildren(code)
      marks = own
      continue
    }
    const gap = span.previousSibling?.nodeType === 3 ? span.previousSibling : null
    code.textContent += (gap?.textContent ?? '') + (span.textContent ?? '')
    gap?.remove()
    span.remove()
  }
}

const PIXEL_WIDTH = /(?:^|;)\s*width\s*:\s*([\d.]+)px\s*(?:;|$)/i
const PERCENT_WIDTH = /(?:^|;)\s*width\s*:\s*([\d.]+)%\s*(?:;|$)/i

const spanOf = (element: Element, name: string, most = 1000): number =>
  Math.min(Math.max(Math.trunc(Number(element.getAttribute(name))) || 1, 1), most)

/** The number of columns that the cells of a table take, merged cells included. */
function columnCount(table: Element): number {
  let count = 0
  for (const section of [table, ...Array.from(table.querySelectorAll(':scope > thead, :scope > tbody, :scope > tfoot'))]) {
    let open: number[] = []
    for (const row of Array.from(section.querySelectorAll(':scope > tr'))) {
      let at = 0
      for (const cell of Array.from(row.querySelectorAll(':scope > td, :scope > th'))) {
        while (open[at] > 0) at++
        const rows = /^0+$/.test(cell.getAttribute('rowspan') ?? '') ? Infinity : spanOf(cell, 'rowspan', 65534)
        for (let left = spanOf(cell, 'colspan'); left > 0; left--) open[at++] = rows
      }
      count = Math.max(count, at)
      open = Array.from(open, left => (left ?? 0) - 1)
    }
  }
  return count
}

/** The share of each column in tenths of a percent, 1000 together at most; nothing where a column would get none. */
function columnShares(widths: number[]): number[] | undefined {
  const total = widths.reduce((sum, width) => sum + width, 0)
  const tenths = widths.map(width => Math.round(width / total * 1000))
  if (!tenths.every(share => share > 0) || tenths.length > 1000) return undefined
  const widest = [...tenths.keys()].sort((a, b) => tenths[b] - tenths[a])
  let over = tenths.reduce((sum, share) => sum + share, 0) - 1000
  while (over > 0) {
    for (const at of widest) {
      if (over > 0 && tenths[at] > 1) { tenths[at]--; over-- }
    }
  }
  return tenths
}

/**
 * A browser copies the percent width of a column as the pixels it had on the page. Where every column has
 * such a width, each gets its share back.
 */
function percentColumns(body: HTMLElement): void {
  for (const table of Array.from(body.querySelectorAll('table'))) {
    const pixels: number[] = []
    const percents: number[] = []
    for (const column of Array.from(table.querySelectorAll(':scope > colgroup > col'))) {
      const width = column.getAttribute('width') ?? ''
      if (/^[\d.]+%$/.test(width) && !column.hasAttribute('style')) column.setAttribute('style', `width: ${width}`)
      const style = column.getAttribute('style') ?? ''
      const span = spanOf(column, 'span')
      for (let left = span; left > 0; left--) {
        // The copied pixels of a <col span> are those of all its columns together, a percentage is that of each.
        pixels.push(Number(PIXEL_WIDTH.exec(style)?.[1] ?? 0) / span)
        percents.push(Number(PERCENT_WIDTH.exec(style)?.[1] ?? 0))
      }
      // The importer reads one column per <col>.
      column.removeAttribute('span')
      if (span > 1) column.replaceWith(...Array.from({ length: span }, () => column.cloneNode()))
    }
    if (!pixels.length) continue
    // The importer drops a <col> behind the last column.
    const count = columnCount(table)
    const used = [pixels, percents].map(list => list.slice(0, count))
    // The sum of decimal shares can lie just above 100.
    const tooWide = used[1].reduce((sum, width) => sum + width, 0) > 100.000001
    const widths = [used[0], tooWide ? used[1] : []].find(list => list.length === count && list.every(width => width > 0))
    const columns = Array.from(table.querySelectorAll(':scope > colgroup > col'))
    for (const [at, share] of (widths && columnShares(widths) || []).entries()) {
      columns[at].setAttribute('style', `width: ${share / 10}%`)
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
    // It drops one inside <code> as well, where a break is a space (C2-M-022).
    for (const br of Array.from(body.querySelectorAll('code br'))) br.replaceWith(' ')
    const { tree } = importDocument(body.innerHTML, { from: 'html', rawHtml: false })
    const source = writeWithDiagnostics(dropCopyNoise(tree as unknown as TreeNode, [])[0] as unknown as typeof tree).source
    return source.trim() ? source : plain
  } catch {
    return plain
  }
}
