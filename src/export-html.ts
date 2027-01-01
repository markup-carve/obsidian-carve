import { EXPORT_STYLE } from './export-style.js'
import { EMBED_BODY } from './footnote-hover.js'
import { safeDecodeURIComponent } from './render.js'

export const IMAGE_LIMIT = 10 * 1024 * 1024

export function stripExportArtifacts(root: HTMLElement): void {
  for (const element of Array.from(root.querySelectorAll('script,.copy-code-button,.carve-inline-title,[data-tooltip-position],.tooltip,[role="tooltip"]'))) element.remove()
  for (const element of [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]) {
    for (const attribute of Array.from(element.attributes)) if (attribute.name === 'contenteditable' || attribute.name.startsWith('data-carve-') || attribute.name.startsWith('on')) element.removeAttribute(attribute.name)
  }
}

/** Attributes that hold ids, separated by whitespace, as the engine prefixes them. */
const ID_REFERENCES = ['aria-describedby', 'aria-labelledby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'aria-details', 'aria-errormessage', 'aria-flowto', 'for', 'headers', 'list', 'form', 'itemref']

/** Gives an id in an embed a name of its own where the note or an earlier embed has the same one, and points the embed's references at it. */
export function separateEmbedIds(root: HTMLElement): void {
  const scopes = new Map<Element | null, Element[]>([[null, []]])
  for (const element of Array.from(root.querySelectorAll('*'))) {
    const embed = element.closest(EMBED_BODY)
    const own = scopes.get(embed)
    if (own) own.push(element)
    else scopes.set(embed, [element])
  }
  const authored = new Set(Array.from(root.querySelectorAll('[id]'), (element) => element.id))
  const used = new Set<string>()
  // Names are never given back, so the search for a free one goes on where the last one for that id ended.
  const counts = new Map<string, number>()
  for (const [embed, elements] of scopes) {
    const renamed = new Map<string, string>()
    for (const element of elements) {
      if (!element.id || !used.has(element.id) || embed === null) continue
      let name = renamed.get(element.id)
      if (name === undefined) {
        let count = counts.get(element.id) ?? 2
        while (authored.has(`${element.id}-${count}`)) count++
        counts.set(element.id, count + 1)
        name = `${element.id}-${count}`
      }
      renamed.set(element.id, name)
      authored.add(name)
      element.id = name
    }
    for (const element of elements) {
      if (element.id) used.add(element.id)
      if (!renamed.size) continue
      const href = element.getAttribute('href')
      const target = href?.startsWith('#') ? renamed.get(safeDecodeURIComponent(href.slice(1))) : undefined
      if (target !== undefined) element.setAttribute('href', `#${encodeURIComponent(target)}`)
      for (const name of ID_REFERENCES) {
        const value = element.getAttribute(name)
        if (value) element.setAttribute(name, value.split(/\s+/).map((id) => renamed.get(id) ?? id).join(' '))
      }
    }
  }
}

export interface ExportImage { path: string; mime: string; size?: number }
export async function inlineExportImages(root: HTMLElement, resolve: (src: string, image: HTMLImageElement) => ExportImage | null, readBinary: (path: string) => Promise<ArrayBuffer>, keptSrc: (path: string) => string = (path) => path): Promise<number> {
  let kept = 0
  for (const image of Array.from(root.querySelectorAll<HTMLImageElement>('img[src]'))) {
    const src = image.getAttribute('src') ?? ''
    if (/^(?:https?:|data:)/i.test(src)) continue
    const target = resolve(src, image)
    if (!target) continue
    // An SVG fragment picks a view or symbol of the file, embedded or not.
    const fragment = /#.*$/s.exec(src)?.[0] ?? ''
    const keep = (): void => { image.setAttribute('src', keptSrc(target.path) + fragment); kept++ }
    if (target.size !== undefined && target.size > IMAGE_LIMIT) { keep(); continue }
    try {
      const bytes = new Uint8Array(await readBinary(target.path))
      if (bytes.byteLength > IMAGE_LIMIT) { keep(); continue }
      image.setAttribute('src', `data:${target.mime};base64,${base64(bytes)}${fragment}`)
    } catch { keep() }
  }
  return kept
}

/** The path from the folder of the vault file `from` to the vault path `to`, as an HTML file beside `from` would link it. */
export function relativeHref(from: string, to: string): string {
  const base = from.split('/').slice(0, -1)
  const target = to.split('/')
  let common = 0
  while (common < base.length && common < target.length - 1 && base[common] === target[common]) common++
  return [...base.slice(common).map(() => '..'), ...target.slice(common)].join('/')
}

/** Percent-encode each path segment, so `#`, `?`, `%` and an unpaired parenthesis in a file name stay part of the path. */
export function encodePathHref(path: string): string {
  return path.split('/').map((segment) => segment === '..' ? segment : encodeURIComponent(segment).replaceAll('(', '%28').replaceAll(')', '%29')).join('/')
}

export function freeHtmlPath(sourcePath: string, exists: (path: string) => boolean): string | null {
  const slash = sourcePath.lastIndexOf('/')
  const dot = sourcePath.lastIndexOf('.')
  const stem = dot > slash ? sourcePath.slice(0, dot) : sourcePath
  for (let n = 1; n <= 10000; n++) {
    const path = `${stem}${n === 1 ? '' : `-${n}`}.html`
    if (!exists(path)) return path
  }
  return null
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return btoa(binary)
}

export function buildHtmlDocument(title: string, fragment: string): string {
  const escaped = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escaped}</title><style>${EXPORT_STYLE}</style></head><body><article class="carve-export">${fragment}</article></body></html>`
}
