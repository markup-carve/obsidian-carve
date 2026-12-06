/**
 * Live split: the preview follows the caret, and a click in the preview moves
 * the caret.
 *
 * The renderer's `sourceLines` option writes `data-source-line` on every block
 * (C2-H-016); `stampImageLines` adds it to standalone images. Blocks inside an included region (`data-carve-origin`) carry
 * lines of the included file and an embedded note has none, so neither maps
 * to the open note.
 */
import { ORIGIN_ATTRIBUTE } from './render.js'

const LINE = 'data-source-line'
/** An included region; links and images carry the attribute for their own resolution, not to mark foreign content. */
const INCLUDED = `[${ORIGIN_ATTRIBUTE}]:not(a):not(img), .carve-embedded-note`

function ownLine(element: Element): number | null {
  if (element.closest(INCLUDED)) return null
  const line = Number(element.getAttribute(LINE))
  return Number.isInteger(line) && line > 0 ? line : null
}

/** The innermost block that starts at or before `line`: the block the caret is in, or the one just above it. */
export function blockForLine(root: ParentNode, line: number): HTMLElement | null {
  let best: HTMLElement | null = null, bestLine = 0
  for (const element of Array.from(root.querySelectorAll<HTMLElement>(`[${LINE}]`))) {
    const start = ownLine(element)
    // Document order puts a nested block after its parent, so `>=` keeps the innermost one.
    if (start !== null && start <= line && start >= bestLine) { best = element; bestLine = start }
  }
  return best
}

/** The source line of the block under a click in the preview, or null for clicks that do something else. */
export function lineForClick(target: Element): number | null {
  if (target.closest('a, button, input, label, select, textarea, summary, .copy-code-button')) return null
  // Included and embedded content has no line in the open note, also inside one of the note's own blocks.
  if (target.closest(INCLUDED)) return null
  for (let element: Element | null = target.closest(`[${LINE}]`); element; element = element.parentElement?.closest(`[${LINE}]`) ?? null) {
    const line = ownLine(element)
    if (line !== null) return line
  }
  return null
}

/** Scroll the preview so `element` shows, a third down from the top; a block already on screen stays put. */
export function revealInPreview(preview: HTMLElement, element: HTMLElement): void {
  const view = preview.getBoundingClientRect(), box = element.getBoundingClientRect()
  if (box.top >= view.top && box.top <= view.bottom - Math.min(box.height, view.height / 3)) return
  preview.scrollTop += box.top - view.top - view.height / 3
}
