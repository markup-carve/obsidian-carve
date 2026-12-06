import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from '@markup-carve/carve'
import { imageSourceForPath, pastedImageExtension, pastedImageName } from '../dist-test/source-images.js'
import { resolveVaultPath } from '../dist-test/includes.js'

test('pasted image name uses local wall-clock fields', () => {
  assert.equal(pastedImageName(new Date(2026, 0, 2, 3, 4, 5)), 'Pasted image 20260102030405.png')
})

test('image source keeps the saved vault path and parses spaces', () => {
  for (const path of ['Assets/My photo (1).png', 'Assets/odd(name.png', 'Assets/odd)name.png', 'Assets/#draft%.png', 'Assets/über café.png']) {
    const source = imageSourceForPath(path)
    const image = parse(source).children[0].children[0]
    assert.equal(image.type, 'image', source)
    assert.equal(resolveVaultPath(decodeURIComponent(image.src), 'Notes/Entry.crv'), path)
  }
  assert.match(imageSourceForPath('Assets/odd(name).png'), /odd%28name%29\.png/)
  assert.equal(imageSourceForPath('a/[sketch].svg'), '![\\[sketch\\]](/a/%5Bsketch%5D.svg)')
  assert.equal(imageSourceForPath('/Assets/photo.png'), '![photo](/Assets/photo.png)')
})

test('pasted image name uses MIME extension and unknown image fallback', () => {
  const date = new Date(2026, 0, 2, 3, 4, 5)
  for (const [type, extension] of [
    ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp'],
    ['image/svg+xml', 'svg'], ['image/bmp', 'bmp'], ['image/avif', 'avif'],
  ]) {
    assert.equal(pastedImageExtension({ type, name: 'clipboard.bin' }), extension)
    assert.equal(pastedImageName(date, extension), `Pasted image 20260102030405.${extension}`)
  }
  assert.equal(pastedImageExtension({ type: 'image/heic', name: 'photo.heic' }), 'heic')
  assert.equal(pastedImageExtension({ type: 'image/heic', name: 'clipboard' }), 'png')
})
