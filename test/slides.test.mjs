import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
import { renderCarve } from '../dist-test/render.js'
import { splitSlides } from '../dist-test/slides.js'

installObsidianDom(new Window())

const slidesOf = (source) => {
  const article = document.createElement('article')
  article.innerHTML = renderCarve(source)
  return splitSlides(article)
}
const text = (slide) => slide.textContent.replace(/\s+/g, ' ').trim()

test('a thematic break ends a slide and is dropped', () => {
  const slides = slidesOf('One\n\n***\n\nTwo\n')
  assert.deepEqual(slides.map(text), ['One', 'Two'])
  assert.equal(slides.some((slide) => slide.querySelector('hr')), false)
})

test('a level-one heading starts a slide, inside the engine section wrappers', () => {
  const slides = slidesOf('= First\n\nA\n\n== Sub\n\nB\n\n= Second\n\nC\n')
  assert.deepEqual(slides.map(text), ['First A Sub B', 'Second C'])
  assert.equal(slides[1].querySelector('h1').id, 'Second')
})

test('a break right before a heading makes no empty slide', () => {
  assert.equal(slidesOf('= A\n\nx\n\n***\n\n= B\n\ny\n').length, 2)
})

test('breaks and headings nested in a quote or list stay put', () => {
  const slides = slidesOf('> quoted\n>\n> ***\n>\n> still quoted\n\n- item\n')
  assert.equal(slides.length, 1)
  assert.ok(slides[0].querySelector('blockquote hr'))
})

test('an empty note has no slides', () => {
  assert.deepEqual(slidesOf(''), [])
})

test('footnotes and other nested sections become divs, so reveal does not stack them', () => {
  const slides = slidesOf('Text[^1]\n\n[^1]: The note.\n')
  assert.equal(slides.length, 1)
  assert.equal(slides[0].querySelector('section'), null)
  assert.ok(slides[0].querySelector('div[role=doc-endnotes]'))
})

test('slides and converted nested sections retain a popout owner document', () => {
  const popout = new Window()
  const article = popout.document.createElement('article')
  article.innerHTML = '<p>One</p><hr><section role="doc-endnotes"><p>Note</p></section>'
  const slides = splitSlides(article)
  assert.deepEqual(slides.map(text), ['One', 'Note'])
  for (const slide of slides) assert.equal(slide.ownerDocument, popout.document)
  assert.equal(slides[1].querySelector('div[role="doc-endnotes"]').ownerDocument, popout.document)
})
