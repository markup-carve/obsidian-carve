import { Modal, type App } from 'obsidian'

class TextInputModal extends Modal {
  private resolveResult: (value: string | null) => void
  private result: string | null = null

  constructor(app: App, private label: string, private initial: string, resolve: (value: string | null) => void) {
    super(app)
    this.resolveResult = resolve
  }

  onOpen(): void {
    this.titleEl.setText(this.label)
    const input = this.contentEl.createEl('input', { type: 'text', attr: { 'aria-label': this.label } })
    input.value = this.initial
    const actions = this.contentEl.createDiv({ cls: 'carve-construct-actions' })
    actions.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.close())
    const ok = actions.createEl('button', { text: 'OK', cls: 'mod-cta' })
    const submit = (): void => { this.result = input.value; this.close() }
    ok.addEventListener('click', submit)
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submit() } })
    input.focus()
    input.select()
  }

  onClose(): void { this.resolveResult(this.result) }
}

export function textInputModal(app: App, label: string, initial = ''): Promise<string | null> {
  return new Promise((resolve) => new TextInputModal(app, label, initial, resolve).open())
}
