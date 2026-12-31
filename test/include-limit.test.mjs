import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin, notices } from './plugin-host.mjs'

const LIMIT = /^Carve: nothing was (?:copied|exported)\. This note has more than the 1,000 includes allowed per document, nested ones counted\. Split it into smaller notes\.$/

/** A note with `count` includes, the last one naming a file that includes another. */
async function run(command, count, missing = 0) {
  const lines = [...Array(missing).fill('{{ missing.crv }}'), ...Array(count - missing - 2).fill('{{ part.crv }}'), '{{ sub/file.crv }}']
  const host = await loadPlugin({ 'root.crv': `${lines.join('\n\n')}\n`, 'part.crv': 'Part\n', 'sub/file.crv': '{{ last.crv }}\n', 'sub/last.crv': 'Last\n' })
  const before = [...host.texts.keys()]
  const folders = []
  const copied = []
  host.vault.createFolder = async (path) => { folders.push(path) }
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { write: async () => { copied.push('rich') }, writeText: async (text) => { copied.push(text) } } })
  notices.length = 0
  const view = await host.open('root.crv')
  await view[command]()
  return { written: [...host.texts.keys()].filter((path) => !before.includes(path)), texts: host.texts, folders, copied, notices: [...notices] }
}

test('a flattened export of 1,000 includes is written whole, one of 1,001 is refused', async () => {
  const whole = await run('exportFlattened', 1000)
  assert.deepEqual(whole.written, ['root.flat.crv'])
  assert.match(whole.texts.get('root.flat.crv'), /Last\n$/)
  assert.doesNotMatch(whole.texts.get('root.flat.crv'), /\{\{/)
  assert.match(whole.notices[0], /^Exported root\.flat\.crv\./)

  const refused = await run('exportFlattened', 1001)
  assert.deepEqual(refused.written, [])
  assert.equal(refused.notices.length, 1)
  assert.match(refused.notices[0], LIMIT)
})

test('a flattened copy of 1,001 includes leaves the clipboard alone', async () => {
  assert.equal((await run('copyFlattened', 1000)).copied.length, 1)
  const refused = await run('copyFlattened', 1001)
  assert.deepEqual(refused.copied, [])
  assert.match(refused.notices[0], LIMIT)
})

test('a bundle of 1,000 includes holds every file, one of 1,001 is refused', async () => {
  const whole = await run('exportBundle', 1000)
  assert.deepEqual(whole.written.sort(), ['carve-bundle.json', 'part.crv', 'root.crv', 'sub/file.crv', 'sub/last.crv'].map((path) => `root.bundle/${path}`))

  const refused = await run('exportBundle', 1001)
  assert.deepEqual(refused.written, [])
  assert.deepEqual(refused.folders, [])
  assert.equal(refused.notices.length, 1)
  assert.match(refused.notices[0], LIMIT)
})

test('the limit is noticed behind more warnings than the engine keeps', async () => {
  for (const command of ['exportFlattened', 'exportBundle']) {
    assert.notDeepEqual((await run(command, 1000, 200)).written, [], command)
    const refused = await run(command, 1001, 200)
    assert.deepEqual(refused.written, [], command)
    assert.match(refused.notices[0], LIMIT, command)
  }
})
