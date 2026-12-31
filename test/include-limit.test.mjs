import assert from 'node:assert/strict'
import test from 'node:test'
import { expandForPreview } from '../dist-test/includes.js'
import { loadPlugin, notices } from './plugin-host.mjs'

const LIMIT = /^Carve: nothing was (?:copied|exported)\. This note has more than the 1,000 includes allowed per document, nested ones counted\. Split it into smaller notes\.$/

const UNCLEAR = /^Carve: nothing was (?:copied|exported)\. Some includes may not have been read, and there are too many include warnings to tell\. Fix the includes the warnings name, then try again\.$/
const SIZE = /^Carve: nothing was (?:copied|exported)\. The files this note includes hold more than the 8 MiB of text allowed per document, a file counted each time it is included\. Split it into smaller notes\.$/

/** A note with `count` includes, the last one naming a file that includes another. */
function run(command, count, missing = 0) {
  const lines = [...Array(missing).fill('{{ missing.crv }}'), ...Array(count - missing - 2).fill('{{ part.crv }}'), '{{ sub/file.crv }}']
  return runFiles(command, { 'root.crv': `${lines.join('\n\n')}\n`, 'part.crv': 'Part\n', 'sub/file.crv': '{{ last.crv }}\n', 'sub/last.crv': 'Last\n' })
}

async function runFiles(command, files) {
  const host = await loadPlugin(files)
  const before = [...host.texts.keys()]
  const folders = []
  const copied = []
  host.vault.createFolder = async (path) => { folders.push(path) }
  globalThis.navigator ??= {} // Node 20 has none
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

test('includes below a refused depth count', async () => {
  // 984 parts and a chain of 17 make 1,001; the engine reports only the depth.
  const chain = Object.fromEntries(Array.from({ length: 17 }, (_, index) => [`c${index + 1}.crv`, index === 16 ? 'End\n' : `{{ c${index + 2}.crv }}\n`]))
  const files = (parts) => ({ ...chain, 'part.crv': 'Part\n', 'root.crv': `${[...Array(parts).fill('{{ part.crv }}'), '{{ c1.crv }}'].join('\n\n')}\n` })
  for (const command of ['exportFlattened', 'exportBundle']) {
    assert.notDeepEqual((await runFiles(command, files(983))).written, [], command)
    const refused = await runFiles(command, files(984))
    assert.deepEqual(refused.written, [], command)
    assert.match(refused.notices[0], LIMIT, command)
  }
})

test('includes above the size limit are refused with a message of their own', async () => {
  const half = `${'é'.repeat(2 ** 21 - 1)}x\n`
  const files = (lines) => ({ 'half.crv': half, 'part.crv': 'Part\n', 'root.crv': `${lines.join('\n\n')}\n` })
  const missing = Array(150).fill('{{ missing.crv }}'), full = ['{{ half.crv }}', '{{ half.crv }}']
  for (const command of ['copyFlattened', 'exportFlattened', 'exportBundle']) {
    const expect = async (lines, message) => {
      const { written, folders, copied, notices: [notice] } = await runFiles(command, files(lines))
      if (message) assert.deepEqual([written, folders, copied], [[], [], []], command)
      else assert.ok(written.length + copied.length > 0, command)
      if (message) assert.match(notice, message, command)
    }
    await expect(full)
    await expect([...full, '{{ part.crv }}'], SIZE)
    // More warnings than the engine keeps hide the reason once the files could fill the limit.
    await expect([...missing, '{{ half.crv }}', '{{ part.crv }}'])
    await expect([...missing, ...full, '{{ part.crv }}'], UNCLEAR)
    await expect(['{{ half.crv @bogus }}', ...missing, ...full], UNCLEAR)
  }
})

test('a file read many times is measured once, and only up to the limit', async () => {
  const encode = TextEncoder.prototype.encode, measured = []
  const text = `${'x'.repeat(2 ** 20)}\n`
  const files = new Map([['self.crv', `${'{{ self.crv }}\n\n'.repeat(500)}${text}`], ...Array.from({ length: 12 }, (_, index) => [`f${index}.crv`, `${index}${text}`])])
  const gateway = { mtime: (path) => files.has(path) ? 1 : null, read: async (path) => files.get(path) }
  const expand = async (source) => {
    await expandForPreview(source, { sourcePath: 'root.crv', gateway })
    measured.length = 0
    TextEncoder.prototype.encode = function (value) { if (value?.length > 2 ** 20) measured.push(value.length); return encode.call(this, value) }
    try { return (await expandForPreview(source, { sourcePath: 'root.crv', gateway })).overLimit } finally { TextEncoder.prototype.encode = encode }
  }
  await expand('{{ self.crv }}\n')
  // The engine encodes the file a few times itself.
  assert.ok(measured.length < 10, `${measured.length}`)
  assert.equal(await expand(`${'{{ missing.crv }}\n\n'.repeat(150)}${Array.from({ length: 12 }, (_, index) => `{{ f${index}.crv }}`).join('\n\n')}\n`), 'unclear')
  // 19 by the engine and 8 here.
  assert.ok(measured.length < 30, `${measured.length}`)
})
