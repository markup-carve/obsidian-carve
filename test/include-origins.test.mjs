import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin } from './plugin-host.mjs'

const settled = () => new Promise((resolve) => { setTimeout(resolve, 20) })
const PLACES = { '': 'root', 'sub/': 'sub', 'sub/deep/': 'deep', 'other/': 'other' }
const assets = Object.fromEntries(Object.entries(PLACES).flatMap(([folder, name]) => [[`${folder}pic.png`, name], [`${folder}Doc.crv`, name]]))

/** The folder each image and link leads to, by its text, in the export and in Reading view. */
async function places(files) {
  const host = await loadPlugin({ ...files, ...assets })
  const view = await host.open('note.crv')
  await view.exportHtml()
  assert.ok(host.texts.has('note.html'), 'the note is exported')
  const page = new DOMParser().parseFromString(host.texts.get('note.html'), 'text/html')
  const exported = [
    ...Array.from(page.querySelectorAll('img'), (image) => [image.getAttribute('alt'), atob(image.getAttribute('src').split(',')[1])]),
    ...Array.from(page.querySelectorAll('a[href$=".crv"]'), (link) => [link.textContent, PLACES[link.getAttribute('href').replace('Doc.crv', '')]]),
  ]
  await view.setState({ mode: 'preview' }, {})
  await settled()
  const shown = Array.from(view.contentEl.querySelectorAll('.carve-document img'), (image) => [image.getAttribute('alt'), PLACES[/^app:\/\/vault\/(.*)pic\.png/.exec(image.getAttribute('src'))[1]]])
  assert.deepEqual(shown, exported.slice(0, shown.length))
  return exported
}

const expectPlaces = (found, names) => assert.deepEqual(found.sort(), Object.entries(names).flatMap(([place, texts]) => texts.split(' ').map((text) => [text, place])).sort())

test('images and links in a footnote of an included file resolve from its folder', async () => {
  const child = `a[^a] b^[![inline](pic.png) [inlink](Doc.crv)]

![body](pic.png)

[r]: pic.png

[^a]: ![foot](pic.png) ![ref][r] [link](Doc.crv) [[Doc|wiki]]

    > ![quote](pic.png)

    | ![cell](pic.png) |
    ^ cap ![tablecaption](pic.png)

    ![figure](pic.png)
    ^ cap ![caption](pic.png)

{{ deep/leaf.crv }}
`
  expectPlaces(await places({
    'note.crv': 'x[^x]\n\n[^x]: ![own](pic.png)\n\n    {{ other/alone.crv }}\n\n{{ sub/child.crv }}\n',
    'other/alone.crv': '![alone](pic.png)\n',
    'sub/child.crv': child,
    'sub/deep/leaf.crv': 'x[^x]\n\n[^x]: ![nested](pic.png) [nestedlink](Doc.crv)\n',
  }), { root: 'own', other: 'alone', sub: 'body foot ref link wiki quote cell tablecaption figure caption inline inlink', deep: 'nested nestedlink' })
})

test('images and links in a snippet resolve from the folder of its definition', async () => {
  const use = '{{ $own }} {{ $child }} x[^a]\n\n{{ $own }}\n\n{{ $child }}\n\n[^a]: {{ $own }} {{ $child }}\n'
  const files = {
    'note.crv': `{$own}: ![a](pic.png) [b](Doc.crv)\n\n${use}\n{{ sub/child.crv }}\n\n{{ other/two.crv }}\n`,
    'sub/child.crv': `{$child}: ![c](pic.png) ![d][r] [e](Doc.crv) [[Doc|f]]\n\n[r]: pic.png\n\n${use}`,
    'other/two.crv': use,
  }
  const each = (texts) => Array(9).fill(texts).join(' ')
  expectPlaces(await places(files), { root: each('a b'), sub: each('c d e f') })
})
