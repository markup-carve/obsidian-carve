import { Events, TFile, type App, type EventRef } from 'obsidian'
import { extractVaultMetadata, withCrvExtension, type VaultMetadata } from './metadata'
import { safeDecodeURIComponent } from './render'

/** What an index change touched: one note's content, or the set of notes itself (a rebuild, create, delete or rename). */
export type IndexChange = { path: string; structural: boolean } | undefined

const basename = (path: string): string => (path.split('/').at(-1) ?? path).toLocaleLowerCase()
const isCarvePath = (path: string): boolean => /\.crv$/i.test(path)

export class CarveIndex extends Events {
  private entries = new Map<string, VaultMetadata>()
  private refs: EventRef[] = []
  /** The latest read started per path; an older read, or one for a path deleted or renamed since, is dropped. */
  private reads = new Map<string, number>()
  private lastRead = 0
  constructor(private app: App, private resolve: (target: string, sourcePath: string, names: Map<string, TFile | null>) => string | null) { super() }

  async start(): Promise<void> {
    await this.rebuild()
    this.refs.push(this.app.vault.on('create', (file) => { if (file instanceof TFile && file.extension === 'crv') void this.refresh(file, true, true) }))
    this.refs.push(this.app.vault.on('modify', (file) => { if (file instanceof TFile && file.extension === 'crv') void this.refresh(file) }))
    this.refs.push(this.app.vault.on('delete', (file) => { this.drop(file.path); this.trigger('changed', { path: file.path, structural: isCarvePath(file.path) }) }))
    this.refs.push(this.app.vault.on('rename', (file, oldPath) => { this.drop(oldPath); if (file instanceof TFile && file.extension === 'crv') void this.refresh(file, true, true); else if (isCarvePath(oldPath)) this.trigger('changed', { path: oldPath, structural: true }) }))
  }

  stop(): void { for (const ref of this.refs) this.app.vault.offref(ref); this.refs = []; this.entries.clear(); this.reads.clear() }
  private drop(path: string): void { this.entries.delete(path); this.reads.delete(path) }
  get(path: string): VaultMetadata | undefined { return this.entries.get(path) }
  /** Indexes an open buffer that has not been saved yet. */
  update(path: string, source: string): void { try { this.entries.set(path, extractVaultMetadata(source)) } catch { /* keep the saved entry */ } }
  all(): ReadonlyMap<string, VaultMetadata> { return this.entries }

  /** Notes with a wiki link that navigation resolves to `path`. */
  backlinks(path: string): string[] {
    const name = basename(path)
    // Resolving can scan the vault, so only links naming this file are resolved, once per source folder and target, with one shared scan.
    const resolved = new Map<string, boolean>()
    const names = new Map<string, TFile | null>()
    // Navigation decodes a target twice, and cuts a fragment each time.
    const clean = (target: string): string => safeDecodeURIComponent(target.split('#', 1)[0] ?? '')
    const leadsHere = (target: string, source: string): boolean => {
      if (basename(withCrvExtension(clean(clean(target)))) !== name) return false
      const key = `${source.slice(0, source.lastIndexOf('/') + 1)}\0${target}`
      const known = resolved.get(key) ?? this.resolve(target, source, names) === path
      resolved.set(key, known)
      return known
    }
    return [...this.entries].filter(([source, data]) => source !== path && data.links.some((link) => leadsHere(link.target, source))).map(([source]) => source)
  }

  search(query: string): string[] {
    const needle = query.toLocaleLowerCase()
    return [...this.entries].filter(([path, data]) => path.toLocaleLowerCase().includes(needle) || data.headings.some((h) => h.text.toLocaleLowerCase().includes(needle)) || data.tags.some((tag) => tag.toLocaleLowerCase().includes(needle))).map(([path]) => path)
  }

  private async rebuild(): Promise<void> {
    await Promise.all(this.app.vault.getFiles().filter((file) => file.extension === 'crv').map((file) => this.refresh(file, false)))
    this.trigger('changed')
  }

  private async refresh(file: TFile, notify = true, structural = false): Promise<void> {
    const { path } = file, read = ++this.lastRead
    this.reads.set(path, read)
    let entry: VaultMetadata | null = null
    try { entry = extractVaultMetadata(await this.app.vault.cachedRead(file)) } catch { /* an unreadable note has no entry */ }
    if (this.reads.get(path) === read) { if (entry) this.entries.set(path, entry); else this.entries.delete(path) }
    if (notify) this.trigger('changed', { path, structural })
  }
}
