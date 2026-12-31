import { parseTrustedHtml } from './dom-html.js'
export interface RichRenderers {
  loadMathJax: () => Promise<void>
  renderMath: (tex: string, display: boolean) => HTMLElement
  finishRenderMath: () => Promise<void>
  loadMermaid: () => Promise<{ render: (id: string, source: string) => Promise<{ svg: string }> }>
}

let mermaidSerial = 0
const decoratedSwitchers = new WeakSet<HTMLElement>()
let switcherSerial = 0

/** Connect the standard CSS switchers to panels after Obsidian sanitizes their HTML. */
export function decorateSwitchers(root: HTMLElement): void {
  for (const group of Array.from(root.querySelectorAll<HTMLElement>('.tabs, .code-group'))) {
    if (decoratedSwitchers.has(group)) continue
    const inputs = Array.from(group.querySelectorAll<HTMLInputElement>(':scope > input[type="radio"]'))
    const labels = Array.from(group.querySelectorAll<HTMLLabelElement>(':scope > label'))
    const panels = Array.from(group.querySelectorAll<HTMLElement>(':scope > .tab-panel, :scope > .code-group-panel'))
    if (inputs.length !== panels.length) continue
    const name = `carve-switcher-${++switcherSerial}`
    for (const [index, input] of inputs.entries()) {
      input.name = name
      input.id = `${name}-${index}`
      if (labels[index]) labels[index].htmlFor = input.id
    }
    const select = (): void => { for (const [index, panel] of panels.entries()) panel.hidden = !inputs[index]?.checked }
    for (const input of inputs) input.addEventListener('change', select)
    decoratedSwitchers.add(group)
    select()
  }
  for (const spoiler of Array.from(root.querySelectorAll<HTMLElement>('span.spoiler'))) spoiler.tabIndex = 0
}

/** Shows the panel of a decorated switcher's `input`. */
export function choosePanel(input: HTMLInputElement): void {
  input.checked = true
  input.dispatchEvent(new (input.win as Window & typeof globalThis).Event('change'))
}

/** Rendered HTML without what ticking a task changes, so two renders that differ only in ticks compare equal. */
export function withoutTicks(html: string): string {
  return html.replace(/ data-(?:task-state|carve-task-line)="[^"]*"/g, '').replaceAll('<input type="checkbox" checked', '<input type="checkbox"')
}

/** Gives the disclosures and switchers of `to` the state they have in `from`; both hold the same containers. Those in embeds load later and are left out. */
export function copyContainers(from: ParentNode, to: ParentNode): void {
  const own = <T extends Element>(root: ParentNode, selector: string): T[] => Array.from(root.querySelectorAll<T>(selector)).filter((item) => !item.closest('.carve-embed-body'))
  const details = own<HTMLDetailsElement>(from, 'details')
  for (const [index, item] of own<HTMLDetailsElement>(to, 'details').entries()) item.open = details[index]?.open ?? item.open
  const switches = ':is(.tabs, .code-group) > input[type="radio"]', inputs = own<HTMLInputElement>(from, switches)
  for (const [index, input] of own<HTMLInputElement>(to, switches).entries()) if (inputs[index]?.checked && !input.checked) choosePanel(input)
}

/** Export all panels as labeled sections; a saved HTML file has no Obsidian listeners. */
export function staticSwitchers(root: HTMLElement): void {
  for (const group of Array.from(root.querySelectorAll<HTMLElement>('.tabs, .code-group'))) {
    const inputs = Array.from(group.querySelectorAll<HTMLInputElement>(':scope > input[type="radio"]'))
    const labels = Array.from(group.querySelectorAll<HTMLLabelElement>(':scope > label'))
    const panels = Array.from(group.querySelectorAll<HTMLElement>(':scope > .tab-panel, :scope > .code-group-panel'))
    if (inputs.length !== panels.length || labels.length !== panels.length) continue
    for (const [index, panel] of panels.entries()) {
      const label = labels[index]
      if (!label) continue
      const heading = panel.createEl('h3', { cls: group.classList.contains('tabs') ? 'tabs-label' : 'code-group-label' })
      heading.replaceChildren(...Array.from(label.childNodes))
      panel.prepend(heading)
      panel.hidden = false
      inputs[index]?.remove()
      label.remove()
    }
  }
}

export async function decorateRich(root: HTMLElement, renderers: RichRenderers, scope = '', current: () => boolean = () => true): Promise<void> {
  const maths = Array.from(root.querySelectorAll<HTMLElement>(`${scope}.math[role="math"]`))
  if (maths.length) {
    // Obsidian loads MathJax on demand; renderMath throws until it has.
    let ready = true
    try { await renderers.loadMathJax() } catch (error) { ready = false; for (const math of maths) math.setAttribute('title', String(error)) }
    if (!current()) return
    if (ready) {
      for (const math of maths) {
        const display = math.classList.contains('display')
        const authored = math.textContent ?? ''
        const tex = authored.replace(display ? /^\\\[|\\\]$/g : /^\\\(|\\\)$/g, '')
        try {
          const typeset = renderers.renderMath(tex, display)
          for (const name of ['data-source-line', 'data-carve-origin']) { const value = math.getAttribute(name); if (value) typeset.setAttribute(name, value) }
          math.replaceWith(typeset)
        } catch (error) { math.setAttribute('title', String(error)) }
      }
      // A failed typesetting pass leaves the math as TeX; diagrams below still render.
      try { await renderers.finishRenderMath() } catch { /* math stays as TeX */ }
      if (!current()) return
    }
  }
  // A fence may spell the language `Mermaid`; the class keeps that case.
  const diagrams = Array.from(root.querySelectorAll<HTMLElement>(`${scope}pre.mermaid, ${scope}pre code`))
    .filter((element) => element.classList.contains('mermaid') || Array.from(element.classList).some((name) => name.toLowerCase() === 'language-mermaid'))
  if (!diagrams.length) return
  const mermaid = await renderers.loadMermaid()
  if (!current()) return
  for (const code of diagrams) {
    const container = code.matches('pre') ? code : code.parentElement
    try {
      const rendered = await mermaid.render(`carve-mermaid-${++mermaidSerial}`, code.textContent ?? '')
      if (!current()) return
      const host = createFragment().createDiv({ cls: 'carve-mermaid' }); host.replaceChildren(parseTrustedHtml(rendered.svg, root.ownerDocument))
      if (root.closest('.carve-present')) {
        for (const svg of Array.from(host.querySelectorAll<SVGElement>('svg'))) svg.style.removeProperty('max-width')
      }
      // Live split maps the diagram back to its fence through the source line.
      for (const name of ['data-source-line', 'data-carve-origin']) { const value = container?.getAttribute(name); if (value) host.setAttribute(name, value) }
      container?.replaceWith(host)
    } catch (error) {
      if (!current()) return
      container?.classList.add('carve-visual-render-error'); container?.setAttribute('title', String(error))
    }
  }
}

const icons: Record<string, string> = {
  note: 'pencil', abstract: 'clipboard-list', summary: 'clipboard-list', tldr: 'clipboard-list',
  info: 'info', todo: 'check-circle-2', tip: 'flame', hint: 'flame', important: 'flame',
  success: 'check', check: 'check', done: 'check', question: 'help-circle', help: 'help-circle', faq: 'help-circle',
  warning: 'alert-triangle', caution: 'alert-triangle', attention: 'alert-triangle',
  failure: 'x', fail: 'x', missing: 'x', danger: 'zap', error: 'zap', bug: 'bug',
  example: 'list', quote: 'quote', cite: 'quote',
}

export function decorateCallouts(root: HTMLElement, setIcon: (parent: HTMLElement, icon: string) => void): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('aside.admonition'))) {
    if (el.querySelector(':scope > .callout-title')) continue
    const type = Array.from(el.classList).find((name) => name !== 'admonition' && name !== 'callout') ?? 'note'
    el.classList.add('callout'); el.dataset.callout = type
    const title = createFragment().createDiv({ cls: 'callout-title' })
    const icon = title.createDiv({ cls: 'callout-icon' }); setIcon(icon, icons[type] ?? 'pencil')
    const inner = title.createDiv({ cls: 'callout-title-inner' })
    const authored = el.querySelector<HTMLElement>(':scope > .admonition-title')
    if (authored) inner.append(authored)
    else inner.textContent = el.getAttribute('aria-label') ?? type.charAt(0).toUpperCase() + type.slice(1)
    const content = createFragment().createDiv({ cls: 'callout-content' })
    while (el.firstChild) content.append(el.firstChild)
    el.append(title, content)
  }
}

export function renderPropertyValue(parent: HTMLElement, key: string, value: unknown): void {
  if (Array.isArray(value)) {
    parent.classList.add('carve-property-pills')
    for (const item of value) {
      const text = item !== null && typeof item === 'object' ? JSON.stringify(item) : String(item)
      parent.createSpan({ cls: 'carve-property-pill', text: key === 'tags' ? `#${text.replace(/^#/, '')}` : text })
    }
  } else parent.textContent = value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value)
}

/** Obsidian's copy button on every code block, as Markdown notes have it. */
export function addCopyButtons(root: HTMLElement, setIcon: (parent: HTMLElement, icon: string) => void, write: (text: string) => Promise<void>): void {
  for (const pre of Array.from(root.querySelectorAll<HTMLElement>('pre'))) {
    const code = pre.querySelector('code')
    if (!code || pre.querySelector(':scope > .copy-code-button')) continue
    const button = pre.createEl('button', { cls: 'copy-code-button', attr: { 'aria-label': 'Copy', type: 'button' } })
    setIcon(button, 'copy')
    button.addEventListener('click', (event) => {
      event.preventDefault(); event.stopPropagation()
      void write(code.textContent ?? '').then(() => { setIcon(button, 'check'); button.classList.add('mod-copied'); root.ownerDocument.defaultView?.setTimeout(() => { setIcon(button, 'copy'); button.classList.remove('mod-copied') }, 1500) })
    })
  }
}
