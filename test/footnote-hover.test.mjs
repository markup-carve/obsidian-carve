import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
import { renderCarve } from '../dist-test/render.js'
import { footnoteBody } from '../dist-test/footnote-hover.js'

installObsidianDom(new Window())

const rendered = (source) => {
  const root = document.createElement('div')
  root.innerHTML = renderCarve(source)
  return root
}

test('a footnote reference yields its note without the back-reference', () => {
  const root = rendered('Text.[^1] More.[^two]\n\n[^1]: The *first* note.\n\n[^two]: Second\n\n  with two paragraphs.\n')
  const [first, second] = root.querySelectorAll('a[role="doc-noteref"]')
  const one = document.createElement('div'); one.append(footnoteBody(root, first))
  assert.equal(one.innerHTML.trim(), '<p>The <strong>first</strong> note.</p>')
  const two = document.createElement('div'); two.append(footnoteBody(root, second))
  assert.equal(two.querySelectorAll('p').length, 2)
  assert.equal(two.querySelector('a[role="doc-backlink"]'), null)
})

test('an embedded note and its parent each find their own footnote', () => {
  const root = rendered('Parent.[^1]\n\n[^1]: Parent note.\n')
  const embed = document.createElement('div')
  embed.className = 'carve-embed-body'
  embed.innerHTML = renderCarve('Child.[^1]\n\n[^1]: Child note.\n')
  root.prepend(embed)
  const [child, parent] = root.querySelectorAll('a[role="doc-noteref"]')
  const text = (reference) => { const box = document.createElement('div'); box.append(footnoteBody(root, reference)); return box.textContent.trim() }
  assert.equal(text(child), 'Child note.')
  assert.equal(text(parent), 'Parent note.')
})

test('copy buttons are dropped for the caller to add again, and task boxes are disabled', () => {
  const root = rendered('Text.[^1]\n\n[^1]: Note.\n')
  const note = root.querySelector('li[id]')
  note.insertAdjacentHTML('beforeend', '<pre><code>x</code><button class="copy-code-button"></button></pre><input type="checkbox">')
  const box = document.createElement('div'); box.append(footnoteBody(root, root.querySelector('a[role="doc-noteref"]')))
  assert.equal(box.querySelector('.copy-code-button'), null)
  assert.equal(box.querySelector('input').disabled, true)
})

test('a reference without a matching note yields nothing', () => {
  const root = rendered('Text.\n')
  const link = document.createElement('a')
  link.setAttribute('href', '#fn9')
  assert.equal(footnoteBody(root, link), null)
  link.setAttribute('href', 'https://example.com')
  assert.equal(footnoteBody(root, link), null)
})

test('footnote fragments retain a popout owner document', () => {
  const popout = new Window()
  const root = popout.document.createElement('div')
  root.innerHTML = renderCarve('Text.[^1]\n\n[^1]: Note.\n')
  const body = footnoteBody(root, root.querySelector('a[role="doc-noteref"]'))
  assert.equal(body.ownerDocument, popout.document)
  assert.equal(body.textContent.trim(), 'Note.')
})
