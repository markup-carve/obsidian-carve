import { createRequire } from 'node:module'
import { compileFunction } from 'node:vm'
import { build } from 'esbuild'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'

const window = new Window({ url: 'https://vault.test/' })
installObsidianDom(window)
Object.assign(globalThis, { DOMParser: window.DOMParser, HTMLElement: window.HTMLElement, HTMLImageElement: window.HTMLImageElement, HTMLAnchorElement: window.HTMLAnchorElement, MutationObserver: window.MutationObserver, getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window) })
Object.assign(window.Element.prototype, {
  setText(text) { this.textContent = text },
  appendText(text) { this.append(text) },
  setAttr(name, value) { this.setAttribute(name, value) },
  addClass(...names) { this.classList.add(...names) },
  removeClass(...names) { this.classList.remove(...names) },
  toggleClass(name, on) { this.classList.toggle(name, on) },
  hide() { this.hidden = true },
  show() { this.hidden = false },
  toggle(on) { this.hidden = !on },
})
Object.defineProperty(window.Node.prototype, 'doc', { get() { return this.ownerDocument ?? this } })
Object.defineProperty(window.Node.prototype, 'win', { get() { return window } })

const obsidian = `
export class Events {
  handlers = []
  on(name, run) { const ref = { name, run }; this.handlers.push(ref); return ref }
  offref(ref) { this.handlers = this.handlers.filter((item) => item !== ref) }
  trigger(name, ...args) { for (const ref of [...this.handlers]) if (ref.name === name) ref.run(...args) }
}
class Component { registerEvent() {} register() {} addChild(child) { return child } registerDomEvent() {} registerInterval() {} }
export class TAbstractFile {}
export class TFolder extends TAbstractFile {}
export class TFile extends TAbstractFile {
  constructor(path) { super(); this.stat = { mtime: 1, size: 0 }; this.move(path) }
  move(path) { this.path = path; this.name = path.split('/').at(-1); this.extension = this.name.split('.').at(-1); this.basename = this.name.slice(0, -this.extension.length - 1) }
}
export class Plugin extends Component {
  views = new Map()
  commands = new Map()
  constructor(app) { super(); this.app = app }
  registerView(type, create) { this.views.set(type, create) }
  addCommand(command) { this.commands.set(command.id, command) }
  addStatusBarItem() { return document.createElement('div') }
  addSettingTab() {} registerExtensions() {} registerHoverLinkSource() {}
  async loadData() { return null }
  async saveData() {}
}
export class WorkspaceLeaf {}
export class ItemView extends Component {
  constructor(leaf) { super(); this.leaf = leaf; this.app = leaf.app; this.containerEl = document.createElement('div'); this.contentEl = this.containerEl.createDiv() }
  addAction() { return document.createElement('button') }
  getState() { return {} } async setState() {} getEphemeralState() { return {} } setEphemeralState() {}
}
export class TextFileView extends ItemView {
  file = null
  async onOpen() {}
  requestSave() {}
  async save() {}
}
export class MarkdownView extends TextFileView {}
export class Modal {
  constructor(app) { this.app = app; this.titleEl = document.createElement('div'); this.contentEl = document.createElement('div') }
  open() { this.onOpen?.() } close() { this.onClose?.() }
}
export class FuzzySuggestModal extends Modal {
  setPlaceholder() {}
  getSuggestions(query) { const search = prepareFuzzySearch(query); return this.getItems().filter((item) => search(this.getItemText(item))).map((item) => ({ item })) }
}
export class PluginSettingTab {}
export class HoverPopover { hoverEl = document.createElement('div') }
export class Menu {}
export class Setting {}
export class Notice { constructor(message) { globalThis.__carveNotices.push(String(message)) } }
export const Platform = { isMobile: false }
export const normalizePath = (path) => path.replace(/\\/+/g, '/').replace(/^\\/|\\/$/g, '')
export const setIcon = () => {}
export const debounce = (run) => run
export const moment = () => ({ format: () => '' })
export const loadPrism = async () => { throw new Error('no Prism in tests') }
export const loadMathJax = async () => {}
export const loadMermaid = async () => ({})
export const finishRenderMath = async () => {}
export const renderMath = () => document.createElement('span')
export const prepareFuzzySearch = (query) => (text) => text.includes(query) ? { score: 0 } : null
export const sanitizeHTMLToDom = (html) => { const box = document.createElement('template'); box.innerHTML = html; return box.content }
`
/** Lays nothing out; `shown` lists the slides a link went to. */
const reveal = `
export default class {
  shown = []
  constructor(element) { this.element = element }
  async initialize() {} destroy() {} layout() {}
  getHorizontalSlides() { return Array.from(this.element.querySelector('.slides').children) }
  getIndices(slide) { return { h: slide ? this.getHorizontalSlides().indexOf(slide) : 0, v: 0 } }
  slide(h) { this.shown.push(h) }
}
`
const bundled = await build({
  stdin: { contents: "export { default as CarvePlugin } from './src/main.ts'; export { CARVE_REVIEW_TYPE } from './src/main.ts'; export { CARVE_VIEW_TYPE } from './src/carve-view.ts'; export { CarveSearchModal } from './src/view-helpers.ts'; export { TFile, Events } from 'obsidian'", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, loader: { '.css': 'text' },
  plugins: [{ name: 'obsidian-host', setup(host) {
    host.onResolve({ filter: /^(?:obsidian|reveal\.js)$/ }, ({ path }) => ({ path, namespace: 'mock' }))
    host.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: path === 'obsidian' ? obsidian : reveal }))
  } }],
})
globalThis.__carveNotices = []
export const notices = globalThis.__carveNotices
const loaded = { exports: {} }
compileFunction(bundled.outputFiles[0].text, ['module', 'exports', 'require'], { filename: 'plugin.js' })(loaded, loaded.exports, createRequire(import.meta.url))
const { CarvePlugin, CARVE_REVIEW_TYPE, CARVE_VIEW_TYPE, TFile, Events } = loaded.exports
export const { CarveSearchModal } = loaded.exports

/** The real plugin on an in-memory vault; `files` maps a vault path to its text. */
export async function loadPlugin(files) {
  const texts = new Map(Object.entries(files))
  const entries = new Map([...texts.keys()].map((path) => [path, new TFile(path)]))
  const vault = Object.assign(new Events(), {
    configDir: '.obsidian',
    adapter: { read: async () => '{}', exists: async () => false },
    getConfig: () => undefined,
    getName: () => 'Vault',
    getFiles: () => [...entries.values()],
    getAbstractFileByPath: (path) => entries.get(path) ?? null,
    getResourcePath: (file) => `app://vault/${file.path}?1`,
    cachedRead: async (file) => texts.get(file.path),
    read: async (file) => texts.get(file.path),
    readBinary: async (file) => new TextEncoder().encode(texts.get(file.path)).buffer,
    create: async (path, text) => { texts.set(path, text); entries.set(path, new TFile(path)); vault.trigger('create', entries.get(path)) },
    remove: (path) => { const file = entries.get(path); entries.delete(path); texts.delete(path); vault.trigger('delete', file) },
  })
  const leaves = []
  const workspace = Object.assign(new Events(), {
    active: null,
    getLeavesOfType: (type) => leaves.filter((leaf) => leaf.type === type),
    getMostRecentLeaf: () => workspace.active,
    getActiveViewOfType: (type) => workspace.active?.view instanceof type ? workspace.active.view : null,
    getActiveFile: () => workspace.active?.view.file ?? null,
    getLeaf: () => addLeaf(CARVE_VIEW_TYPE),
    setActiveLeaf: (leaf) => { workspace.active = leaf },
    onLayoutReady: (run) => run(),
    requestSaveLayout: () => {},
  })
  const app = { vault, workspace, metadataCache: Object.assign(new Events(), { resolvedLinks: {}, getFirstLinkpathDest: () => null, getFileCache: () => null }), fileManager: {} }
  const plugin = new CarvePlugin(app)
  const addLeaf = (type) => {
    const leaf = { app, type, openFile: async (file) => { leaf.view.file = file; workspace.active = leaf; leaf.view.setViewData(texts.get(file.path), true) } }
    leaf.setViewState = async (state) => { leaf.type = state.type; leaf.view = plugin.views.get(state.type)(leaf) }
    leaf.view = plugin.views.get(type)(leaf)
    document.body.append(leaf.view.containerEl)
    leaves.push(leaf)
    return leaf
  }
  await plugin.onload()
  return {
    plugin, vault, texts,
    open: async (path) => { const leaf = addLeaf(CARVE_VIEW_TYPE); await leaf.openFile(entries.get(path)); return leaf.view },
    openReview: async () => { const { view } = addLeaf(CARVE_REVIEW_TYPE); await view.onOpen(); return view },
  }
}
