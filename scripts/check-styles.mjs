import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
for (const forbidden of ['!important', ':has(']) {
  if (css.includes(forbidden)) {
    console.error(`styles.css contains forbidden CSS: ${forbidden}`)
    process.exitCode = 1
  }
}
