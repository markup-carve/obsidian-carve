import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
import { renderCarve } from '../dist-test/render.js'
import { blockForLine, lineForClick } from '../dist-test/split-sync.js'

installObsidianDom(new Window())

const rendered = (source) => {
  const root = document.createElement('div')
  root.innerHTML = renderCarve(source, undefined, true, true)
  return root
}

test('the caret line maps to the innermost block at or above it', () => {
  const root = rendered('= Title\n\nFirst paragraph\nstill first.\n\n- one\n- two\n\nLast.\n')
  assert.equal(blockForLine(root, 1).tagName, 'H1')
  assert.equal(blockForLine(root, 4).textContent.trim(), 'First paragraph\nstill first.')
  assert.equal(blockForLine(root, 5).tagName, 'P')
  assert.equal(blockForLine(root, 7).textContent.trim(), 'two')
  assert.equal(blockForLine(root, 9).textContent.trim(), 'Last.')
})

test('a click maps to its block line, but not on links or controls', () => {
  const root = rendered('= Title\n\nText with a [link](https://example.com).\n')
  assert.equal(lineForClick(root.querySelector('h1')), 1)
  assert.equal(lineForClick(root.querySelector('p')), 3)
  assert.equal(lineForClick(root.querySelector('a')), null)
})

test('blocks from an included file never map to the open note', () => {
  const root = rendered('= Title\n\nOwn text.\n')
  root.insertAdjacentHTML('beforeend', '<div data-carve-origin="other.crv"><p data-source-line="9">Included.</p></div>')
  assert.equal(blockForLine(root, 9).textContent.trim(), 'Own text.')
  assert.equal(lineForClick(root.querySelector('[data-carve-origin] p')), null)
  const list = rendered('- item\n')
  list.querySelector('li').insertAdjacentHTML('beforeend', '<p data-carve-origin="other.crv">Nested include.</p>')
  assert.equal(lineForClick(list.querySelector('[data-carve-origin]')), null)
})

test('the note\'s own images still map; embedded notes do not', () => {
  const root = rendered('Text with ![pic](a.png) inline.\n\n:wiki[Child]{embed}\n')
  root.querySelector('img').setAttribute('data-carve-origin', 'note.crv')
  assert.equal(lineForClick(root.querySelector('img')), 1)
  const host = root.querySelectorAll('p')[1] ?? root.querySelector('p')
  host.insertAdjacentHTML('beforeend', '<div class="carve-embedded-note"><p>Child text.</p></div>')
  assert.equal(lineForClick(root.querySelector('.carve-embedded-note p')), null)
})

test('a standalone image maps both ways', () => {
  const root = rendered('Para\n\n![pic](a.png)\n\nAfter\n')
  assert.equal(blockForLine(root, 3).tagName, 'IMG')
  assert.equal(lineForClick(root.querySelector('img')), 3)
})

test('an authored source line never maps', () => {
  const root = rendered('Text ![pic](a.png){data-source-line=9} here.\n')
  assert.equal(root.querySelector('img').getAttribute('data-source-line'), null)
  assert.equal(lineForClick(root.querySelector('img')), 1)
})

test('without source lines nothing maps', () => {
  const root = document.createElement('div')
  root.innerHTML = renderCarve('= Title\n\nText.\n', undefined, true)
  assert.equal(blockForLine(root, 3), null)
})
