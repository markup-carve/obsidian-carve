import esbuild from 'esbuild'
import { builtinModules } from 'node:module'
import { resolve } from 'node:path'

const revealSource = resolve('node_modules/reveal.js/js/reveal.js')
const revealPlugins = resolve('node_modules/reveal.js/js/controllers/plugins.js')
const noScriptLoader = {
  name: 'no-reveal-script-loader',
  setup(build) {
    build.onResolve({ filter: /^reveal\.js$/ }, () => ({ path: revealSource }))
    build.onResolve({ filter: /^\.\.\/utils\/loader$/ }, (args) =>
      args.importer === revealPlugins ? { path: 'reveal-script-loader', namespace: 'disabled' } : undefined)
    build.onLoad({ filter: /^reveal-script-loader$/, namespace: 'disabled' }, () => ({
      contents: 'export function loadScript() { throw new Error("Reveal script dependencies are disabled") }',
      loader: 'js',
    }))
  },
}

const production = process.argv[2] === 'production'
const context = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: ['obsidian', 'electron', ...builtinModules, ...builtinModules.map((name) => `node:${name}`)],
  format: 'cjs',
  target: 'es2022',
  logLevel: 'info',
  sourcemap: production ? false : 'inline',
  minify: production,
  metafile: production,
  treeShaking: true,
  loader: { '.css': 'text' },
  plugins: [noScriptLoader],
  outfile: 'main.js',
})

if (production) {
  const result = await context.rebuild()
  await context.dispose()
  const { checkBundle } = await import('./scripts/check-bundle-safety.mjs')
  checkBundle('main.js')
  const inputs = result.metafile.outputs['main.js'].inputs
  console.log('Largest main.js inputs (bytes in output):')
  for (const [path, { bytesInOutput }] of Object.entries(inputs)
    .sort((a, b) => b[1].bytesInOutput - a[1].bytesInOutput).slice(0, 10)) {
    console.log(`${bytesInOutput.toLocaleString().padStart(10)}  ${path}`)
  }
} else {
  await context.watch()
}
