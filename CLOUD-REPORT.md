# obsidian-carve: points for the next patch release

Base: `origin/main` at 94e77a7. Branch: `cloud/b14-obsidian`.

## Result per point

| # | Point | Reproduced | Result |
|---|---|---|---|
| 1 | Percent column widths, table copied from Chrome | yes | fixed |
| 2 | Paragraph of only inline code, copied from Chrome | yes | fixed |
| 3 | `separateEmbedIds` slow with many embeds | yes, quadratic | fixed, same output |
| 4 | Box of an included task changes the main note | yes, only for a task in a footnote of the included file | that box is read-only |
| 5 | `:wiki[Note#id]{embed}` shows the section | no, it works | nothing changed |
| 6 | Timing test "review round 11" | yes, with a clock that runs 30 times faster | uses its own baseline |
| 7 | Links to headings by their text in exported HTML | yes, dead links | fixed |

### 1. Percent widths
Checked with real copies from the installed Chromium. It writes `<col style="width: 70%">` as `width: 415.797px`, and the importer drops pixel widths. The paste now turns the pixels into shares in tenths of a percent, where every column has a pixel width. `<col width="70%">`, which Chromium copies unchanged and the importer also ignores, is read too. Before: `| A | B |` without widths. After: `{widths=70,30}`. C2-B-212 and C2-B-220 allow such entries.

### 2. Inline code
Chromium copies `<p><code>x = 1</code></p>` as one `<span>` with `font-family: monospace` and no `<code>`. Before: `x = 1`. After: the same text with a code mark. Text with the white space of a code block (`white-space: pre`) stays as it was.

### 3. separateEmbedIds
The search for a free number started at 2 for every embed. It now goes on from the last number. Chromium, best of three; the output hashes are equal for all cases:

| Case | Base | New |
|---|---|---|
| 500 embeds | 18.5 ms | 5.0 ms |
| 1000 embeds | 65.6 ms | 8.4 ms |
| 2000 embeds | 268.4 ms | 14.8 ms |
| 4000 embeds | 1146.9 ms | 33.4 ms |
| ordinary 128 KB | 0.8 ms | 0.8 ms |

### 4. Included tasks
Main note `- [ ] task` plus `{{ child.crv }}`, where the child has `[^1]: - [ ] task`: a click on the child's box ticked the line of the main note. Footnotes render at the end of the page, outside the region that is marked with the included file, so the click took the task for one of the main note.

Only these boxes are read-only now. Every other included task (20 layouts tried: lists, quotes, tabs, details, sections, nested includes and more) changed its own file and never the main note. That is a documented feature (`docs/reference.md`) with tests, so it stays. The docs name the exception. Embedded tasks were read-only already.

### 5. Section embeds
15 fragments (ids, heading texts, a block id, an unknown id, umlauts, punctuation) in both spellings. 12 gave identical HTML. The other three differ by syntax, not by section lookup:
- `x | y`: `|` starts the label in both spellings; only a space in the error text differs.
- `Foo *bar*`: the `:wiki` form finds the heading; `![[...]]` takes the stars literally and reports a missing embed.
- `50% [x]`: brackets end either spelling early.

### 6. Timing test
The test now compares 40000 lines with 5000 lines, best of three in turn, and allows a factor of 18. Measured: 9 to 10 with the current code, 28 to 29 with a scan of all links for each tag. That scan took 0.5 s for the old 20000 lines, so the old limit of five seconds would not have found it. With the clock 30 times faster, the old test fails and the new one passes.

### 7. Heading links in exports
`[a](#Two%20words)` and `:wiki[#Two words]` were written as they are, but the id is `Two-words`. The preview looks the text up; a browser does not. Exported, copied and printed HTML now points to the id, with the rules of the preview, inside the note or embed that wrote the link. A link that names no heading stays as written. This point has two commits: the second makes the lookup linear and reads the note's headings only when such a link exists.

## Tests

- `node --test`: 1051 tests, 1051 pass, 0 fail, 0 skipped (base: 1044). 7 tests are new; "review round 11" changed as the task asks.
- `tsc --noEmit`, `eslint .`, `check-styles.mjs`, `syntax-palette:check`, production build, `check-bundle-safety.mjs main.js`: all exit 0.
- Node 22.24.0 only. CI also runs Node 20, which the container does not have: not run.

## Repro

The new tests against the base source and against this branch:

```
npm run build:test
node --test test/clipboard.test.mjs test/embed-ids.test.mjs test/task-preview.test.mjs test/export-links.test.mjs
```

Base source:

```
not ok 24 - a table copied from Chrome keeps the percent widths of its columns
not ok 25 - a paragraph of only inline code copied from Chrome keeps its code mark
not ok 34 - ids that many embeds share are separated in linear time
not ok 36 - exported links that name a heading by its text lead to that heading
not ok 37 - the lookup of many heading texts finds what the single one finds
not ok 51 - a task of an included file never changes the main note
# tests 52
# pass 46
# fail 6
```

This branch:

```
# tests 52
# pass 52
# fail 0
```

## Comparison on the spec repository

All 1322 `.crv` and `.md` files of `markup-carve/carve` main, base against new: pasted source of the rendered file, formatted source, HTML and warnings of the file as an include, exported HTML. **0 differences**, no exceptions. The corpus holds no browser copies, so it shows that nothing else changed, not that points 1 and 2 work.

## Time on 128 KB

Chromium, best of four, in milliseconds. "-" means that the base has no such step.

```
case                                 base ms    new ms
paste ordinary                         221.4     220.4
paste px tables                         56.5      62.8
paste code spans                        32.3       4.7
paste span=1000                         73.5      83.9
include ordinary                       186.2     176.7
include tasks                          174.2     173.8
include footnotes                      192.5     184.5
links ordinary                             -       1.5
links ordinary: metadata read              -      35.9
links ordinary: whole render               -      14.6
links by text                              -       7.7
links by text: metadata read               -      14.5
links by text: whole render                -       8.8
links dead                                 -       6.2
links dead: metadata read                  -      15.0
links dead: whole render                   -       8.4
```

"links" is the new export step. It reads the metadata only where a note has a link by text. Pasting many small tables with pixel widths costs about 10% more; all else is within the noise.

## Changelog lines

- Keep the percent widths of table columns when a table is pasted from Chrome.
- Keep the code mark when a pasted paragraph is only inline code.
- Export notes with many embeds faster.
- Ticking a task in a footnote of an included file no longer changes the main note; its box is read-only.
- Links that name a heading by its text work in exported, copied and printed HTML.

## What did not match the task

- Point 4 holds for footnotes only, so only those boxes are read-only, not every included one.
- Point 5 does not reproduce.

## Limits of the fixes

- Chrome copies the width on the page, not the written one. Two columns of 40% that fill the table come back as `50,50`, and widths written in pixels become percentages.
- In Chrome's copy, a paragraph of only `<kbd>`, or a plain paragraph on a page in a monospace font, looks the same as inline code. It gets a code mark as well.

## Still open

- A table where only some columns have a width still loses it: the copy does not hold the width of the rest.
- A paragraph of only code with a line break inside (`<code>a<br>b</code>`) still loses its mark.
- Found on the way: a relative image in a footnote of an included file in another folder is looked up beside the main note and is not found in the export. It has the same origin as point 4 (the footnote's file is not on the page). Not fixed, since it is not in the list.
- A link to a heading of the same note by file name (`[[note#Two words]]` in `note.crv`) still leads to `note.crv` in the export, as links to other notes do.
- "review round 3" and "review round 10" in the same test file have the same fixed limit of five seconds.

DONE
