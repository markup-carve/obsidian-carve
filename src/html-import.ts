import { importDocument } from '@markup-carve/carve'

export function importHtmlSource(html: string): { source: string; diagnostics: unknown[] } {
  const result = importDocument(html, { from: 'html', rawHtml: false })
  return { source: result.source, diagnostics: result.diagnostics }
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
      /font-family\s*:[^;]*(?:monospace|consolas|courier|menlo|monaco)/i.test(element.getAttribute('style') ?? ''))
    if (monospace && body.textContent?.trim() === monospace.textContent?.trim() &&
      Array.from(body.querySelectorAll('*')).every(element => ['DIV', 'SPAN', 'BR', 'META', 'STYLE'].includes(element.tagName))) return plain

    for (const span of Array.from(body.querySelectorAll('span[style]'))) {
      const style = span.getAttribute('style') ?? ''
      const tags: Array<'strong' | 'em' | 'del'> = []
      if (/font-weight\s*:\s*(?:bold|[7-9]00)\b/i.test(style)) tags.push('strong')
      if (/font-style\s*:\s*italic\b/i.test(style)) tags.push('em')
      if (/text-decoration(?:-line)?\s*:[^;]*\bline-through\b/i.test(style)) tags.push('del')
      if (!tags.length) continue
      let content: Node = createFragment()
      while (span.firstChild) content.appendChild(span.firstChild)
      for (const tag of tags) {
        const wrapper = createFragment().createEl(tag)
        wrapper.appendChild(content)
        content = wrapper
      }
      span.replaceWith(content)
    }
    const source = importHtmlSource(body.innerHTML).source
    return source.trim() ? source : plain
  } catch {
    return plain
  }
}
