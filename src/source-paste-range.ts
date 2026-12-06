import { StateEffect, StateField } from '@codemirror/state'

export interface PasteRange { from: number; to: number; deleted: boolean }

export const startPasteRange = StateEffect.define<{ id: number; from: number; to: number }>()
export const stopPasteRange = StateEffect.define<number>()

export const pasteRanges = StateField.define<ReadonlyMap<number, PasteRange>>({
  create: () => new Map(),
  update(value, tr) {
    const ranges = new Map<number, PasteRange>()
    for (const [id, range] of value) {
      let deleted = range.deleted
      if (!deleted && range.from < range.to) {
        tr.changes.iterChanges((from, to) => {
          if (from <= range.from && to >= range.to && to > from) deleted = true
        })
      }
      const from = tr.changes.mapPos(range.from, 1)
      const to = deleted || range.from === range.to ? from : tr.changes.mapPos(range.to, -1)
      if (range.from < range.to && to <= from) deleted = true
      ranges.set(id, { from, to: deleted ? from : to, deleted })
    }
    for (const effect of tr.effects) {
      if (effect.is(startPasteRange)) ranges.set(effect.value.id, { from: effect.value.from, to: effect.value.to, deleted: false })
      if (effect.is(stopPasteRange)) ranges.delete(effect.value)
    }
    return ranges
  },
})
