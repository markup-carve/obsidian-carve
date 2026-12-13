import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { installObsidianDom } from './setup-dom.mjs'
import { markRichClasses, parseTrustedHtml, renderedFragment } from '../dist-test/dom-html.js'
import { sourceToVisualDocument, visualHtmlToSource } from '../dist-test/wysiwyg.js'

installObsidianDom(new Window())

test('rendered HTML keeps internal links local after Obsidian sanitization', () => {
  const { document } = new Window()
  const sanitize = (html) => {
    const fragment = parseTrustedHtml(html, document)
    for (const link of fragment.querySelectorAll('a')) {
      link.setAttribute('target', '_blank')
      link.setAttribute('rel', 'noopener nofollow')
    }
    return fragment
  }
  const fragment = renderedFragment('<a href="#heading">Heading</a><a href="wiki/Note.crv">Note</a><a href="https://example.com">External</a><a href="mailto:a@example.com">Mail</a>', sanitize)
  const [heading, note, external, mail] = fragment.querySelectorAll('a')
  assert.equal(heading.hasAttribute('target'), false)
  assert.equal(note.hasAttribute('rel'), false)
  assert.equal(external.getAttribute('target'), '_blank')
  assert.equal(mail.getAttribute('rel'), 'noopener nofollow')
})

test('trusted HTML preserves editor and Mermaid nodes while removing executable content', () => {
  const { document } = new Window()
  const fragment = parseTrustedHtml('<carve-opaque contenteditable="false" data-id="a" onclick="bad()"><svg><foreignObject><div>label</div></foreignObject><a xlink:href=" JaVaScRiPt:bad()">x</a></svg></carve-opaque><img src=" javascript:bad()" onload="bad()"><script>bad()</script><iframe src="x"></iframe><object></object><embed>', document)
  const island = fragment.querySelector('carve-opaque')
  assert.equal(island.getAttribute('contenteditable'), 'false')
  assert.equal(island.dataset.id, 'a')
  assert.ok(island.querySelector('foreignObject'))
  assert.equal(island.hasAttribute('onclick'), false)
  assert.equal(fragment.querySelector('svg a').hasAttribute('xlink:href'), false)
  assert.equal(fragment.querySelector('img').hasAttribute('src'), false)
  assert.equal(fragment.querySelector('img').hasAttribute('onload'), false)
  assert.equal(fragment.querySelector('script,iframe,object,embed'), null)
})

test('task and quote classes follow the current DOM state', () => {
  const { document } = new Window()
  const root = document.createElement('div')
  root.append(parseTrustedHtml('<figure><blockquote>quote</blockquote></figure><ul><li><input type="checkbox">task</li></ul>', document))
  markRichClasses(root)
  assert.ok(root.querySelector('figure').classList.contains('carve-quote-figure'))
  const task = root.querySelector('li')
  assert.ok(task.classList.contains('carve-task-item'))
  task.querySelector('input').checked = true
  markRichClasses(root)
  assert.ok(task.classList.contains('carve-task-done'))
})

test('visual decoration classes do not enter Carve source', () => {
  const { document } = new Window()
  for (const source of ['- [ ] task\n', '- [x] done\n', '> quote\n^ caption\n']) {
    const visual = sourceToVisualDocument(source)
    const surface = document.createElement('article')
    surface.append(parseTrustedHtml(visual.html, document))
    assert.equal(visualHtmlToSource(surface.innerHTML, visual.frontmatter, visual.opaque).source, source)
  }
})

test('ordered task styling clears only its inline list marker', () => {
  const { document } = new Window()
  const root = document.createElement('div')
  root.innerHTML = '<ol><li style="list-style-type:none;color:red"><input type="checkbox">task</li><li style="list-style-type:upper-roman">plain</li></ol><ul><li style="list-style-type:none"><input type="checkbox">bullet</li></ul>'
  markRichClasses(root)
  assert.equal(root.querySelector('ol li').style.listStyleType, '')
  assert.equal(root.querySelector('ol li').style.color, 'red')
  assert.equal(root.querySelector('ol li + li').style.listStyleType, 'upper-roman')
  assert.equal(root.querySelector('ul li').style.listStyleType, 'none')
})
