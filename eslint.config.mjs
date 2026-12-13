import { defineConfig, globalIgnores } from 'eslint/config'
import obsidianmd from 'eslint-plugin-obsidianmd'

export default defineConfig([
  // Build output, generated test bundles and Node build scripts are not plugin code.
  globalIgnores(['node_modules', 'dist', 'dist-test', 'main.js', 'esbuild.config.mjs', 'scripts', 'test']),
  ...obsidianmd.configs.recommended,
  {
    rules: { 'obsidianmd/prefer-create-el': 'error' },
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.*'] },
      },
    },
  },
])
