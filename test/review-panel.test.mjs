import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin, notices } from './plugin-host.mjs'

const button = (panel, text) => [...panel.contentEl.querySelectorAll('button')].find((item) => item.textContent === text)

test('a review action on a note edited since the panel was drawn changes nothing but the panel', async () => {
  const host = await loadPlugin({ 'note.crv': 'A {+yes+}.' })
  const view = await host.open('note.crv')
  const panel = await host.openReview()
  view.editor.dispatch({ changes: { from: 0, insert: 'SAVE THIS ' } })
  button(panel, 'Accept').click()
  assert.equal(view.getViewData(), 'SAVE THIS A {+yes+}.')
  assert.equal(notices.at(-1), 'Carve: the note changed, so the review panel was updated. Try again.')
  button(panel, 'Accept').click()
  assert.equal(view.getViewData(), 'SAVE THIS A yes.')
})

test('selecting a stale card does not move the caret to old offsets', async () => {
  const host = await loadPlugin({ 'note.crv': 'Some text before {-gone-}' })
  const view = await host.open('note.crv')
  const panel = await host.openReview()
  view.editor.dispatch({ changes: { from: 0, to: 17 } })
  panel.contentEl.querySelector('.carve-review-card').click()
  assert.equal(view.editor.state.selection.main.to, 0)
  panel.contentEl.querySelector('.carve-review-card').click()
  assert.equal(view.editor.state.selection.main.to, '{-gone-}'.length)
})

test('a reply to a stale card is not written into the note', async () => {
  const host = await loadPlugin({ 'note.crv': 'A {+yes+}.' })
  const view = await host.open('note.crv')
  const panel = await host.openReview()
  button(panel, 'Reply').click()
  panel.contentEl.querySelector('textarea').value = 'Sure'
  view.editor.dispatch({ changes: { from: 0, insert: 'More ' } })
  button(panel, 'Save').click()
  assert.equal(view.getViewData(), 'More A {+yes+}.')
  assert.equal(panel.contentEl.querySelector('textarea')?.value, 'Sure', 'the typed reply stays open')
  button(panel, 'Save').click()
  assert.equal(view.getViewData(), 'More A {+yes+}{#Sure#}.')
})
