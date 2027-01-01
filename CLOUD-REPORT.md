# Cloud report: b38-obsidian

Base: `origin/main` at 165f189 (0.2.9). Branch: `cloud/b38-obsidian`. All four points reproduced on the base and are fixed.

## What changed

| Commit | Files | Cause and fix |
| --- | --- | --- |
| Render included files that use a snippet on its own line | `src/includes.ts` | Found while checking point 1. The origin of an included region was written on a snippet use, the one node without attributes (C2-A-221). The engine then refused the tree, so the whole note failed to export or show. |
| Look up images in footnotes and snippets beside the file that holds them | `src/includes.ts` | Point 1. An image took its file from the region around it. A footnote renders in the endnotes and a snippet at each use, both outside that region. Images in footnotes, inline footnotes, snippet definitions and citation definitions now carry their own file, as links did already. |
| Paste: read a line break inside code as a space and keep the code mark | `src/html-import.ts` | Point 3, see below. |
| Lead a link that names its own note to the heading on the page | `src/page-headings.ts`, `src/carve-view.ts` | Point 2. Such a link now counts as a `#fragment` link where the page has the heading. |
| Compare two sizes in two timing tests instead of a fixed limit | `test/vault-features.test.mjs` | Point 4. |

## Point 1: what was checked

Broken on the base, fixed now:

- images in a footnote: in its first paragraph, behind a reference, in a quote, a table, a table caption, a figure and a figure caption
- images in an inline footnote
- footnotes of a nested include, which took the folder of the main note as well
- a snippet of the main note used in an included file: its image was looked up beside the included file

Right on the base already, now covered by tests:

- links in all these places (`[l](Other.crv)`, `[l][r]`, `[[Other]]`) led to the file beside the one that holds them
- images in the text, tables, captions and behind references of an included file
- a snippet defined in an included file and used in the main note, in a third file or in a footnote

A reference cannot cross files: a reference in one file with its definition in another stays unresolved (C2-N-053, C2-N-054).

## Point 2: what it does now

- Covered: `[[note#Two words]]`, with an alias, as `:wiki[...]`, with `.crv`, with the heading id, from the vault root, as `[text](note.crv#Two%20words)`, with an umlaut, for nested headings, for a heading in a quote, and from a footnote.
- The export, Reading view, the footnote preview, the hover preview of another note and the slides all follow it. The slides were not named in the task; they share the cause.
- In an embedded note, its own name leads into the embed.
- A name with no such heading, `[[note]]` without a heading, and a link with a `?query` still lead to the file.
- Ctrl or Cmd with a click still opens a new tab.

## Point 3: which result

The result is a code span with a space. C2-M-045 and C2-M-022 decide it: each `<br>` in `<code>` is one space, because a code span has no line of its own. A code block comes only from `<pre>` (C2-M-030).

The point did not match in one detail. There are two forms of the input:

- The `<code>` element itself kept its mark on the base but joined the lines: `` `ab` ``.
- What Chrome puts on the clipboard for that paragraph has no `<code>`, only styled spans with a `<br>` between them. That form lost the mark: `a\` and `b`. I copied the paragraph in Chromium here and it has this form.

Both now give `` `a b` ``. A break that Chrome adds at the end of a copy is dropped.

## Point 4

Both tests now compare 2,500 with 20,000 lines, best of three in turn, and allow 18 times the time for 8 times the input, as "review round 11" does. Linear work takes about 8 times.

- With a scan per line put into a copy of the built code, the tests failed as they should: 43 ms and 2,556 ms for tasks, 13 ms and 389 ms for review marks. The old limit of five seconds would have passed both.
- Both passed 4 of 4 runs with 8 busy processes on 4 cores.

## Tests

| Check | Result |
| --- | --- |
| `node --test`, Node 22.24.0 | 1059 tests, 1059 pass (base: 1051 of 1051) |
| `node --test`, Node 20.20.2 | 1059 tests, 1059 pass, 0 fail |
| `npm run typecheck`, `npm run lint`, `npm run syntax-palette:check` | pass |
| `npm run build`, `node scripts/check-bundle-safety.mjs main.js` | pass |

Each new test was run against the code before its fix and failed there. Not run: Obsidian itself. The plugin ran on the in-memory host of the test suite.

## Repro

```
npm ci && npm run build:test
node --test test/include-origins.test.mjs test/own-name-links.test.mjs test/clipboard.test.mjs
```

On the base, with the three test files of this branch copied in:

```
not ok 26 - a line break inside code is a space and keeps the code mark
not ok 32 - images and links in a footnote of an included file resolve from its folder
not ok 33 - images and links in a snippet resolve from the folder of its definition
not ok 34 - an exported link that names its own note leads to the heading on the page
not ok 35 - an embedded note that names itself leads into the embed, another note to its file
not ok 36 - Reading view and the previews scroll to a heading of their own note
not ok 37 - a slide link that names its own note goes to the slide
# pass 30
# fail 7
```

On this branch:

```
# tests 37
# pass 37
# fail 0
```

The snippet crash on the base: `CarveTreeError: /children/1/children/0/attrs: not a field of snippet_use`. Its test is in `test/includes.test.mjs`.

## Output on the spec repository

All 1,322 `.crv` and `.md` files of `markup-carve/carve` (main), before and after: the exported HTML, and the source that pasting the rendered HTML gives. No difference and no error. The plugin's formatter and lint reports were not compared, since no code of theirs changed.

## Times

Input of 128 KB each, in ms. The ordinary document is the start of `spec/0.2/syntax-inline.md`. Ordinary documents and the two `<br>` rows are the best of two or three runs, the others one run.

| Input | Before | After |
| --- | --- | --- |
| Export, ordinary document | 698 | 601 |
| Export, ordinary document as an include | 631 | 587 |
| Export, footnotes with images in an include | 5946 | 5543 |
| Export, snippet uses in an include | 7794 | 7903 |
| Export, links with the note's own name | 5348 | 6053 |
| Paste, ordinary document | 222 | 227 |
| Paste, `<p><code>a<br>b</code></p>` repeated | 364 | 448 |
| Paste, one `<code>` with 32,768 `<br>` | 371 | 2627 |
| Paste, code spans with `<br>` between | 241 | 221 |
| Paste, code spans | 122 | 130 |

The one `<code>` with 32,768 breaks is slower only in the DOM of the tests, where replacing a child costs more the more siblings it has; `<br>` in `<pre>` has that cost on the base as well (2812 ms). In Chromium the same replacement takes 18 ms.

## Still open

- `[[part#In part]]` inside an included `part.crv` still leads to the file `part.crv`. The task names the main note only, and a heading of the same text in the main note would win on the page.
- The Visual editor still joins the lines of `<code>a<br>b</code>`. It uses the importer of the engine without the paste steps, and the engine pinned here (0.2.5) does not follow C2-M-045. The fix belongs in the engine.
- Several lines of monospace text copied without `white-space: pre` look like one code paragraph with breaks in the clipboard, so they become one code span too. The two cannot be told apart.
- Task boxes in a footnote of an included file stay read-only, as before.
- Four other tests have fixed limits of one to five seconds and were not part of this task: `preview-hold`, `properties`, `editor-commands` and `wiki-form`.

## Changelog lines

- Included files that use a snippet on a line of its own no longer stop the note from showing and exporting.
- Images in footnotes and snippets are looked up beside the file that holds them, also in included files.
- Pasted code with a line break inside keeps its code mark, with a space for the break.
- A link that names its own note, such as `[[note#Heading]]`, leads to the heading on the page in Reading view, slides and exports.

DONE
