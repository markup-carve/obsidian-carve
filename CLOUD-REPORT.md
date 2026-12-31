# Cloud report: obsidian-carve on carve 0.2.5

- Target: release PR #263, `release/0.2.8`, still at `3e64f66f7403bce6ab76c9f45f91a95dc66b5529` (the expected head).
- Work branch: `prep025/obsidian-carve`, not merged. Code head before this report: `d5c711f`.
- CI: no result. No PR was opened and no workflow was started.
- Start gate: `npm view @markup-carve/carve@0.2.5 version --prefer-online` printed `0.2.5`.

## What changed

- `package.json`: `@markup-carve/carve` and `@markup-carve/carve-lsp` 0.2.2 -> 0.2.5, plus `"overrides": { "@markup-carve/carve": "0.2.5" }`.
- `package-lock.json`: regenerated with `npm install --prefer-online`.
- `test/editor-commands.test.mjs:240`: `'a. x\nb. '`, one space (C2-W-025), as named in the task. Line 241 (`v)` and two spaces) is unchanged and passes.
- `test/clipboard.test.mjs`: new test for the table repro, through `importHtmlSource` and `pasteHtmlSource`. It failed on engine 0.2.2 and passes on 0.2.5.
- `docs/reference.md`: names the limit of 1,000 includes per document.
- `test/includes.test.mjs`: new test for that limit (not asked for, added so the docs line is checked).

No file in `src/` changed. `carve-grammars` stays at 0.2.5. No spec ref, package version or CHANGELOG line changed.

## One engine

```
obsidian-carve@0.2.8
+-- @markup-carve/carve-lsp@0.2.5
| `-- @markup-carve/carve@0.2.5 deduped
`-- @markup-carve/carve@0.2.5 overridden
```

Bundle: `main.js` is 3,744,445 bytes, the figure in the task, below the unchanged limit of 4,500,000. It was 3,215,034 bytes with the old pins.

## Tests

| Command | Before (0.2.2) | After (0.2.5) |
| --- | --- | --- |
| The 11 targeted test files | 331 of 331 | 333 of 333 |
| `node --test` (all) | 961 of 961 | 963 of 963 |
| `npx tsc --noEmit` | not run | passes |
| `npm run lint` | not run | passes |
| `npm run build` (runs the bundle gate) | passes | passes |
| `npm audit` | 9 (4 moderate, 5 high) | 6 (4 moderate, 2 high) |

GHSA-wp8c-jm64-5g84 is gone: parse5 is now 8.1.1. The 6 left are in development tools: `@microsoft/eslint-plugin-sdl`, `eslint-plugin-n`, `eslint-plugin-obsidianmd`, `happy-dom`, `js-yaml`, `minimatch`.

Not run: the plugin inside a real Obsidian, and the paste in the visual editor (`src/wysiwyg.ts`).

## Repro

After `npm run build:test`:

```
node -e 'import("./dist-test/html-import.js").then(m=>console.log(JSON.stringify(m.importHtmlSource(process.argv[1]).source)))' '<table><colgroup><col><col style="width:30%"></colgroup><tr><td>a</td><td>b</td></tr></table>'
```

- Before: `"{widths=,30}\n| a | b |\n"`
- After: `"| a | b |\n"`

The column loss is still reported once: `field-unspellable` at `/children/0/columns`.

## Include limit, as measured

- 1,000 includes expand. Directive 1,001 is not expanded and gives an `include-budget` warning.
- Includes inside included files count. Unresolved includes count too.
- Flatten keeps the directives above the limit as `{{ ... }}` in its output and reports them.
- The published 0.2.2 package has no such count limit, so this is new for users.

## Points that did not match the task

- Test totals are 333, not 331: two tests were added. The two `file:` pin failures of the trial run do not occur with the npm version.
- `npm run build` prints the largest inputs, not the total size. The total above comes from `wc -c main.js`.
- The task names the lock lines for carve and carve-lsp only. The lock also moves parse5 7.3.0 -> 8.1.1 and its `entities` 6.0.1 -> 9.0.0, as carve 0.2.5 requires.
- The body of #263 also plans a newer `carve-grammars`. Left alone, as told.

## For the coordinator

- PR body of #263: "the Carve 0.2.4 packages ... are pinned here" and the note about `v) ` no longer hold. Its planned changelog line "Built on Carve 0.2.4" is outdated too. Correct them through the API.
- The CHANGELOG section 0.2.8 has no engine line. Proposed under Improvements: "Built on Carve 0.2.5 and carve-lsp 0.2.5 (#263)." The draft release notes were not looked at.
- Breaking candidate for the notes: at most 1,000 includes per document.
- The parse5 advisory GHSA-wp8c-jm64-5g84 goes away with this pin.
- No Fixes line for carve-js#7077: the released version carries engine 0.2.2, where the line has no visible effect (reason taken from the task, not checked here).
- #264 is superseded: this branch contains its pin and its test edit. It is still open and was not touched.

## Still open

- Push to the release branch, CI, the PR text and the changelog line.
- The next `carve-grammars` version, once it is published.

DONE
