import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from '@markup-carve/carve'
import { imageSourceForPath, pastedImageName } from '../dist-test/source-images.js'
import { resolveVaultPath } from '../dist-test/includes.js'

test('pasted image name uses local wall-clock fields', () => {
  assert.equal(pastedImageName(new Date(2026, 0, 2, 3, 4, 5)), 'Pasted image 20260102030405.png')
})

test('image source keeps the saved vault path and parses spaces', () => {
  const source = imageSourceForPath('Assets/My photo (1).png')
  const image = parse(source).children[0].children[0]
  assert.equal(image.type, 'image')
  assert.equal(image.alt, 'My photo (1)')
  assert.equal(resolveVaultPath(decodeURIComponent(image.src), 'Notes/Entry.crv'), 'Assets/My photo (1).png')
  assert.equal(imageSourceForPath('a/[sketch].svg'), '![\\[sketch\\]](/a/%5Bsketch%5D.svg)')
  assert.equal(imageSourceForPath('/Assets/photo.png'), '![photo](/Assets/photo.png)')
})
