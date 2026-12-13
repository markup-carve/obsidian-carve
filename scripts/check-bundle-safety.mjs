import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const forbidden = [
  ['script element creation', /\bcreateElement\s*\(\s*(['"])script\1\s*\)/],
  ['eval', /\beval\s*\(/],
  ['Function constructor', /\bnew\s+Function\s*\(/],
  ['remote dynamic import', /\bimport\s*\(\s*(['"`])(?:https?:)?\/\//],
]

export function checkBundle(path) {
  const bundle = readFileSync(path, 'utf8')
  const matches = forbidden.filter(([, pattern]) => pattern.test(bundle)).map(([name]) => name)
  if (matches.length) throw new Error(`${path} contains forbidden runtime code loading: ${matches.join(', ')}`)
  return `${path}: no runtime code loading found`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(checkBundle(process.argv[2] ?? 'main.js'))
}
