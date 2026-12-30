# Development

## Install for development

```bash
npm install
npm run build
```

Copy `main.js`, `manifest.json`, and `styles.css` into
`.obsidian/plugins/carve/` in a test vault, then enable **Carve** under Community
plugins.

## Testing on a phone

Build the plugin with `npm run build`, then copy `main.js`, `manifest.json`,
and `styles.css` into `.obsidian/plugins/carve/` in a vault synced to the
phone. Let the vault finish syncing, then reload or re-enable Carve on the
phone.

For a manual pass, check:

- Reading, Source, Live split, and Visual modes.
- Horizontal scrolling in each toolbar row.
- Tapping a wikilink opens the note (hover previews are desktop only).
- Wikilink completion with the on-screen keyboard open.
- The mobile issue icon and a tap on a parse underline.
- Rename from the note title.
- Saving in Visual mode without duplicated blocks.
- Copy buttons in rendered code blocks.

Android can be inspected with Chrome's `chrome://inspect` over USB debugging.
On iOS, use Safari's Web Inspector on a Mac.

## Verification

`npm run test:all` checks the syntax palette, runs the renderer, metadata,
wikilink, and security tests, checks the plugin against the current Obsidian
TypeScript API, builds the bundled `main.js` artifact, and runs the linters. The
plugin is also tried by hand in a disposable Obsidian vault before release.

## Upstream drift

`node scripts/check-upstream-drift.mjs` installs the ranges declared in
`package.json` into a throwaway directory with no lockfile, then compares what
npm picked against what `package-lock.json` pins. It exits non-zero on a
disagreement and prints the `npm update --package-lock-only` line that closes
it. Point it at another lockfile with `DRIFT_LOCK` to reproduce a past state.
With `DRIFT_REPORT` set to a file it appends the drift there and exits zero.

The `Upstream drift` workflow runs it daily, not on pull requests, so an
upstream release cannot block a merge here; pull requests are gated by the
locked `test (20)` and `test (22)` from `ci.yml`. When nothing drifted, the
scheduled run also runs `npm run test:all` against the freshly resolved tree.
Drift opens or updates a lock-refresh pull request from
`automation/revendor-lockfile` instead of failing the run. That needs the
`BUMP_TOKEN` repository secret, a fine-grained token, because a pull request
opened with the default token does not trigger CI.
