# Changelog

## 0.2.9 (2026-12-31)

Text pasted from a web page or Google Docs arrives as clean Carve, without the styles that the browser adds to a copy.

### Fixes

- Pasting from Chrome no longer writes the computed `style` of every element into the note. Classes, ids, links, tables and cell alignment stay. (#267)
- A footnote copied from a page together with its reference stays a footnote. A reference copied without its note becomes a link to the page. (#270, #272)
- A paste from Google Docs is no longer bold as a whole. (#267)
- Bold, italic, strikethrough and underline that a page sets through a style become Carve formatting. (#267)
- Lines in pasted code that are separated by `<br>` stay separate lines. (#267)

## 0.2.8 (2026-12-30)

Edit note properties, rename tags, query your vault and find open tasks and review marks inside Obsidian. Many fixes make formatting, tables and links safer.

### Breaking

- A saved link to a heading that contains a tag, mention or wiki link now needs the full heading text. Choose the heading again in link completion to update it. (#255)
- A note reads at most 1,000 includes, nested and unresolved ones counted. Later ones stay as written and show a warning. Split a larger note. (#263)
- **Copy as a single document**, **Export as a self-contained Carve file** and **Export a bundle with every included file** stop above that limit, or above 8 MiB of included text, and write nothing. The message names the limit. (#265)

### Fixes

- **Format document** changes nothing when it would delete text that Carve does not read after a block opener. The notice names the line and the text. Before, that text was deleted. (#254)
- **Format document** applies a missing or surplus final newline, leaves unchanged lines alone more often, and handles large tables faster. (#258)
- Table commands follow the parsed table, so pipes in code, escaped pipes and comments no longer damage it. A row or column command that would break a merged cell is refused. (#257)
- Wrapping a selection in a code fence uses a fence longer than any backtick run inside it. (#257)
- Wrapping a selection in a code fence works inside lists and quotes. The code stays in the item or quote. (#259)
- Links to notes with apostrophes, dashes, dots, parentheses or markup characters in their name open the right note after completion, drag and drop, conversion or a rename. (#262)
- Converting or renaming a labeled wiki link inside a table keeps the cell in one piece. (#262)
- Tables and callouts inserted inside a line get their own lines, and the **Embed note** picker offers only `.crv` notes. (#262)
- Tag search and `carve-query` find tags written in frontmatter as plain text or under `tag`. (#262)
- The review panel updates itself and changes nothing when the note was edited after the panel was drawn. Clicking a task behind another list marker toggles that task. (#253)
- Backlinks belong to the note that a link opens. A deleted or renamed note no longer returns to the index. (#255)
- The outline and heading search include tags, mentions and wiki labels. (#255)
- Headings such as `Don't` keep their quotes, dashes and ellipses in the outline, the heading search and link completion. Links and embeds that name a heading find it with straight or curly quotes. (#259)
- In Reading view, the outline, links to a heading and the hover preview go to the heading of the note itself, not to one in an embedded note.
- Task boxes in details, spoilers, tabs and list tables toggle in Reading view, and open blocks and chosen tabs stay as they are. Links and images there resolve from the folder of the included file that wrote them.
- In Reading view, going to a heading opens the tab, details or spoiler that hides it.
- In slides, exported and copied HTML and print, links and footnotes stay in the note or embed that wrote them when both use the same id.
- Converting a Markdown note keeps escaped punctuation. An unclosed `[[` no longer swallows a later wiki link. (#256)
- A document that includes more than 128 files expands fully, and the HTML export keeps link queries and SVG fragments. (#256)
- The new-note template, new-note folder and review author settings are back on Obsidian 1.13 and newer. (#251)
- Footnotes, extensions, spans, symbols, smart typography and other constructs that looked like plain text are now colored in Source mode, Live Preview and the HTML export. (#261)

### Improvements

- Built on carve-js 0.2.5, carve-lsp 0.2.5 and carve-grammars 0.2.11. (#263)
- Edit frontmatter properties in the inspector, with a control for each type. (#250)
- Rename a tag across the vault, see the tasks of all notes in one list, and list the notes with open review marks. (#250)
- Embed one section of a note, and list notes with a `carve-query` block. (#249, #266)
- Cite sources from a CSL-JSON library that you choose in the settings. (#249)

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.2.7...0.2.8

## 0.2.7 (2026-12-15)

You can now link directly to a block, browse outgoing links in the inspector, and customize syntax colors in Obsidian.

### Improvements

- Run **Carve: Copy link to this block** in Source or Live split to copy a link. The command adds an ID if needed. Link completion also suggests existing block IDs. (#246)
- See outgoing wiki links, embeds, includes, and local links in the Carve inspector. (#244)
- Customize light and dark syntax colors with the Style Settings plugin. (#245)
- Built on Carve 0.2.2, with carve-lsp 0.2.2 for list editing and carve-grammars 0.2.5 for syntax highlighting. (#247)

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.2.6...0.2.7

## 0.2.6 (2026-12-13)

The plugin bundle now fits within Obsidian Sync Standard's file size limit.

### Fixes

- Minify `main.js` for production, reducing it from about 6 MB to about 3.1 MB. The build rejects bundles above 4,500,000 bytes so future releases retain headroom below the 5 MB limit. (#239)
- Use Obsidian's DOM creation helpers for slides and footnote hover, preserving the owner document in popout windows. (#241)
- Clear Obsidian's CSS scan warnings while keeping ordered task numbers, full-width slide diagrams, and shaded editor table headers. (#240)

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.2.5...0.2.6

## 0.2.5 (2026-12-13)

Slide presentation no longer brings a runtime script loader into the plugin bundle, so Obsidian's plugin review scan accepts it.

### Fixes

- Remove Reveal's unused dependency script loader from `main.js` while keeping slide navigation, live updates and phone controls. The build now rejects runtime script creation and code-loading patterns. (#236)

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.2.4...0.2.5

## 0.2.4 (2026-12-12)

Carve notes gain slide presentation, link audits, footnote previews, better phone controls and steadier Source editing. The plugin also runs against the published carve-js 0.2.1 engine.

### Added

- **Carve: Present as slides** shows the note as reveal.js slides in a new tab, rendered as in Reading view; a `***` break or a level-one heading starts a slide. Saving the note redraws the slides on the current slide. (#168)
- **Carve: Find broken links** lists wiki links whose target does not exist and opens the note at the link; **Carve: Find orphaned notes** lists Carve notes no other note links to, embeds or includes. (#163)
- Hovering a footnote reference in the Reading view or Live split shows the footnote in a popover. (#160)
- Drag a note or image from the file explorer into Source or Live split to insert a wiki link or a Carve image, instead of an `obsidian://` link. (#165)
- In Live split the preview scrolls to the block holding the cursor, and clicking a preview block moves the cursor to its source line. (#133)
- Source and Live split follow Obsidian's Spellcheck, Vim key bindings and Readable line length settings; Readable line length also applies to the Reading view. (#155)
- The status bar counts words and characters for the active Carve note, or for the Source selection, from the parse tree, so comments, code blocks and markup stay out. Obsidian's own count, which read raw source and did not update while typing, is hidden for Carve notes. (#159)

### Fixes

- The bundled language server is the published carve-lsp 0.2.1 on the same Carve 0.2.1 engine as the renderer (#234).
- On a phone the view header shows one icon that switches between Reading and the last editing mode, instead of four mode icons that left the note title a few letters wide; the ⋮ menu lists every mode. (#222)
- Opening a Carve note that is already open with another view mode, for example from a workspace layout or another plugin, now switches the view. Before, the mode changed but the old view stayed on screen. (#215)
- A callout in the Reading view no longer ends with extra space under its last paragraph. (#225)
- A Mermaid diagram wider than the Reading view column scales down to fit, instead of running into the outline beside it. (#219)
- Task lists in the Reading view: in a loose list (blank lines between items) the checkbox sits beside its text instead of on a line above it, task items in an ordered list keep their number, and a done item's strike starts at its text. (#218)
- Source mode keeps a code fence's opening and closing lines as the top and bottom of the block, highlights the fence language, and lines up table columns. Before, cells drifted, most of all next to wiki links. (#223, #230)
- Source and fenced Carve code highlight all twelve exact arrows with carve-grammars 0.2.3, including arrows next to operators, while refused operator runs stay plain. (#233)
- Presentation controls stay clear of desktop status bars and phone navigation, slides center vertically and fit above the phone navigation bar. (#220, #226, #227)
- The plugin now loads with the published carve-js 0.2.1 API. Its renderer uses the new extension bundles and parse result, while Source Enter and Tab keep the published language server's compatible engine. (#231)
- When a folder conversion fails partway, the notes it already created go where Obsidian's "Deleted files" setting says, instead of always to the system trash. (#208)
- The Markdown conversion commands are now **Carve: Convert Markdown note** and **Carve: Convert and replace Markdown note**, without the plugin name repeated. (#208)

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.2.3...0.2.4

## 0.2.3 (2026-12-06)

Markdown notes convert to Carve, the Source toolbar writes Carve 0.2 syntax and covers every inline mark, and images paste in as attachments.

### Added

- Clicking a missing Carve wiki link creates a Carve note with the configured template. (#166, #200)
- Carve notes restore their cursor and scroll positions when reopened or reached through history. (#167, #200)
- Paste or drop images into Source and Live split as Obsidian attachments with Carve image links. (#134, #201)
- Fold heading sections, code blocks, containers, and nested lists in Source and Live split. (#136, #201)
- The Source toolbar adds superscript, subscript, comments, footnotes, image and note pickers, and includes, with matching commands. Source highlighting colors marks and auto-numbered list markers. (#204)
- Convert Markdown notes to Carve one at a time or by folder, with a preview of what the conversion cannot keep. (#149, #205)

### Fixes

- In a narrow pane, such as beside an open sidebar or in a split, the inspector moves below the note instead of overlapping it. The layout switched only by window width. (#199)
- The Source toolbar writes Carve 0.2 syntax: `= Heading`, `{~strike~}`, `{=highlight=}`, `. ` numbered items and a `|=` header row in new tables. It wrote Markdown's `#`, `~`, `=`, `1. ` and a `|---|` row, which Carve renders as text or as a row of dashes. The heading, list and quote buttons keep the caret where it was, the list and quote buttons toggle every line of a selection, and the horizontal rule goes below the current line instead of replacing it. Visual mode also turns a typed `= ` into a heading and `*** ` into a rule. (#203)
- A table of contents appears only where a note has a `::: toc` block. Since 0.2.1 every rendered note got one at the top, repeating the outline beside it. (#202)
- Visual mode keeps a `::: toc` block as a protected island. With lossy editing enabled, the first edit dropped it from the note. (#206)
- Notices and the Visual mode status line say "document" again. Since 0.2.2 they read "activeDocument", as in "Copied as a single activeDocument". (#206)

## 0.2.2 (2026-12-06)

Carve notes can be formatted and exported as Obsidian Markdown, and the plugin now needs Obsidian 1.7.2.

### Breaking

- The plugin needs Obsidian 1.7.2 or later. It already used an API that version added, so on older Obsidian versions opening the review panel failed. (#196)

### Added

- Format the open Carve note from Source or Live split, keeping frontmatter and showing writer diagnostics when formatting is refused. (#150, #194)
- Copy or export the active Carve note as Obsidian Markdown, with expanded includes and visible conversion losses. (#149, #197)

### Fixes

- Exporting or copying a note as a single Carve file rewrites relative links and images from included files in other folders, so they still point at their files. They kept paths relative to the included file and broke. (#197)
- Parse issue underlines and the phone toolbar row use styles every supported Obsidian version renders. (#195)

## 0.2.1 (2026-12-06)

Wiki links follow Carve 0.2, new notes can start from a template, and Visual mode, Source mode and review get a round of fixes.

### Breaking

- Hotkeys bound to Carve commands need to be bound again because their command IDs changed. (#172)
- Carve notes read and write Carve 0.2's `:wiki[Note]` link form instead of `[[Note]]`, and an embed on its own line becomes an include (`{{ Note.crv }}`). Old `[[Note]]` links still work; **Convert wiki links to :wiki** rewrites a note or the whole vault. (#173)

### Fixes

- Visual mode shows the quick table tools under the selected cell. They appeared offset by the sidebar width and the view header. Their position is now set through CSS properties instead of inline styles, as Obsidian's plugin guidelines ask. (#186)
- Review panel: quote an author name with a pipe, write multi-line replies on one line, and refuse a reply that Carve would read as attributes. (#182)
- Enter at the end of a list item in Source mode inserts the new item on that line. The edit started inside the next item's hidden markers: on a document with tasks the caret jumped into the next task, and a hidden marker spanning the new line made CodeMirror throw, after which typed text showed on screen but was neither kept nor saved. Live Preview also drops any hidden range an edit stretches across a line break. (#128)
- Visual mode loads MathJax before it typesets math. It threw `MathJax is not defined` when no Markdown note had loaded MathJax in the session. (#141)
- An embed or link whose name two Carve files share is reported as missing instead of opening whichever file the vault listed first. (#143)
- Visual mode no longer duplicates block constructs on save. A Mermaid diagram, callout or other block shown as an editable island was written back twice on every save, so each edit added another copy. (#171)
- On phones, Obsidian's floating navigation bar no longer covers the bottom of a Carve note, such as the status line of Visual mode. (#174)
- Images with a vault path show in the Reading view, Live split, embeds and hover previews. A relative path such as `diagram.png` was resolved against Obsidian's app URL, so the image showed as broken; it now resolves against the folder of the note that wrote it, and `/path` from the vault root. (#179)
- Clicking an unresolved `[[Note.crv]]` link in a Markdown note creates `Note.crv` and opens it in the Carve view. Obsidian created `Note.crv.md` and opened it as Markdown. (#180)
- Renaming a file also updates ordinary links, reference definitions and images that point at it. They kept the old path and broke. (#190)

### Added

- Render Carve's standard extensions in the Reading view, Live split, included notes and Visual mode previews: details, spoilers, tabs, code groups, glossary terms, citations, list tables and more. Settings turn groups off, number headings and pick quote marks. (#189)
- Start new notes from a template file with `:tpl[title]`, `:tpl[date]` and `:tpl[cursor]` placeholders, and choose the folder for new notes. (#185)
- Underline parse issues in Source and Live split; tap an underline on mobile to read its message. (#175)
- Add **Show parse issues** to open the Source editor's lint panel. (#175)
- Copy rendered notes as HTML, export standalone HTML files, and print or save as PDF on desktop. (#177)
- Review CriticMarkup changes and comments in a sidebar panel, with accept, reject, resolve, reply, and suggestion commands. (#178)
- Render math and Mermaid diagrams in Reading view and Live split preview. (#141)
- Show Carve callouts with Obsidian titles, icons, and styling. (#141)
- Show list properties as separate pills in the inspector, including `#tag` pills for tags. (#141)
- Create a Carve note from the command palette or a folder menu. (#143)
- Update links and include paths in Carve notes when a file is renamed, with a setting to turn this off. (#143)
- A wikilink that starts with `/`, such as `[[/folder/Note]]`, names a path from the vault root. (#143)
- Restore each Carve tab in its previous view mode. (#143)
- Renumber following ordered list items when Enter inserts an item in Source mode. (#143)
- Show Markdown links to a Carve note in its Backlinks inspector. (#144)
- Preview linked Carve notes on Ctrl/Cmd hover and pass other links to Obsidian's Page preview. (#144)
- Complete vault wikilinks and target headings in Source mode. (#144)
- Write standalone wiki embeds as Carve includes, with heading ids when resolved. (#173, #188)
- Show parse issue counts for the active Carve note in the status bar. (#144)
- Style missing wikilinks as unresolved in Reading, Live split, and Source Live Preview. (#144)
- Rename a Carve note from its tab title or its inline title, as in Markdown. (#145)
- Copy buttons on code blocks in the Reading view, Live split, embeds and hover previews. (#145)
- On phones the Source and Visual toolbars are one scrollable row instead of several wrapped rows. (#145)
- On mobile, a warning icon in the view header shows a note's parse issues, since Obsidian mobile has no status bar. (#174)
- Carve notes open in Source mode, ready to type in like Markdown notes, instead of the Reading view. The new **Default view** setting picks another mode; a restored tab keeps its own. (#183)
- Convert rich HTML pasted into Source and Live split to Carve, with a setting to paste plain text instead. (#191)
- Toggle tasks in Reading view and Live split preview, including tasks in included files. (#192)
- Completing a standalone embed writes the selected file path, and flattening keeps child links on their files. (#188)

## 0.2.0 (2026-12-04)

The plugin reads, previews and edits vault documents as Carve 0.2.

### Breaking

- The plugin runs on Carve 0.2 through carve-js, carve-grammars and carve-lsp 0.2. Vault documents are read as Carve 0.2 reads them; `spec/0.2/UPGRADING.md` in the Carve repository lists the changes (#105, #106, #107).
- An include directive inside a sentence is text in Carve 0.2, so the reading view no longer expands it and the editor no longer offers to open it (#105).
- Flattening keeps an id that two files define in both places, since Carve 0.2 renames no colliding ids (#105).
- Visual mode saves canonical Carve 0.2: a `#` heading is written as an `=` heading (#105).
- Live Preview styles `=` headings, 0.2 table rows, image captions and attribute lines above blocks, as Carve 0.2 reads it (#105, #115).
- `{~old~>new~}` is strikethrough text in Carve 0.2, and Live Preview shows it so. Write `{-old-}{+new+}` for a change (#105, #115).

### Fixes

- The TOML parser is updated: the old version took quadratic time on metadata with many keys (#126).
- Source highlighting reads the body of a typed metadata block as data, so `[[servers]]` in a TOML block is not colored as a wiki link (#119).

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.1.7...0.2.0

## 0.1.7

The plugin follows the Carve 0.1.14 wave through carve-js 0.1.17, carve-grammars 0.1.23 and carve-lsp 0.1.16, and the visual editor keeps every frontmatter opener the engine accepts.

### Fixes

- Visual mode takes the frontmatter split from the engine, so openers such as `--- toml` or `---json5` and an unclosed opener stay out of the body, and a lone CR after the closer survives the round trip (#99).
- ArrowLeft into a loose task item lands in its paragraph instead of between the paragraph and a nested list (#100).
- Captioned `{.diff}` fences render as diffs in the reading view, and captions take their colors (#97).
- The ordered-list toolbar action no longer removes the first word of a paragraph such as `a. x` or `ii. x`: a letter or roman dot marker needs two spaces, as in the engine (#103).

### Improvements

- Carve syntax colors match across themes (#96).
- The engine, grammar and language server follow the Carve 0.1.14 readings: two spaces after a letter or roman dot marker, frontmatter without a closer, and braced cell alignment (`|={>}`). The engine moves to carve-js 0.1.17, the grammars to carve-grammars 0.1.23 and the language server to carve-lsp 0.1.16 (#101, #103, #104).

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.1.6...0.1.7

## 0.1.6

Progress and blocked tasks keep their state while editing, and source highlighting follows the current grammar scopes.

### Fixes

- Typed task markers, Live Preview, and visual editing preserve progress `[/]`, blocked `[!]`, and open alias `[_]` states (#91).

### Improvements

- Source highlighting distinguishes progress and blocked task markers and table roles (#93).

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.1.5...0.1.6

## 0.1.5

Visual list editing keeps semantic blocks intact, and source highlighting follows the current grammar scopes.

### Fixes

- Leaving a visual list preserves its semantic blocks instead of flattening their content (#86).

### Improvements

- Source highlighting follows carve-grammars 0.1.19 scopes (#81).
- Reading, Live Preview, and syntax highlighting follow Carve 0.1.14 and carve-grammars 0.1.20 (#88).

**Full Changelog**: https://github.com/markup-carve/obsidian-carve/compare/0.1.4...0.1.5

## 0.1.4

- Typing `+ ` in the visual editor no longer turns the line into a bullet:
  `+` is Carve's continuation marker, not a list marker (#77).
- One Carve engine, 0.1.13, serves the reading view, Live Preview and the
  editor helpers, with Carve 0.1.11 syntax: a lone `+` at a nested item's own
  marker column, `>+` read as text, code-block includes with `@region` and
  `@code`, and `{table}` above a `csv` or `tsv` include. Before, the preview
  ran 0.1.11 while the bundled carve-lsp and carve-grammars ran 0.1.12.
- Bundle carve-grammars 0.1.18 and carve-lsp 0.1.14 (#75, #76, #79, #80). The
  source editor colors a `+` as the continuation marker only where Carve 0.1.11
  attaches it, and Tab and Shift+Tab keep a continuation marker on the moved
  item's marker column.

## 0.1.3

- Enter and Tab in the source editor follow carve-lsp's on-type rules. Enter
  at the start of `- a` no longer writes `- - a`; Enter continues lists in
  quotes, after attributed markers, in footnotes and in description lists,
  continues plain quote lines, and writes code and colon fence closers. Tab
  nests a list item inside a quote. Enter on an empty item now leaves the
  caret on a new line below the cleared marker, as carve-lsp does, and a lone
  `- ` with no list to end is left alone (#73).
- Live Preview stays responsive on long notes: above 40,000 characters it
  parses a window around the viewport instead of the whole note, and a caret
  move redraws only the visible lines. Enter on a line nothing can continue
  no longer parses the note (#73).
- Highlight the source editor with carve-grammars' Prism grammar, the one the
  reading view already uses for `carve` fences, instead of a hand-written
  tokenizer. A thematic break mid-note no longer paints the rest of the note
  as front matter, a line of `[` or `[a](` no longer freezes the editor, and
  fences, quotes, list items, escapes, intraword delimiters, comments, mark,
  braced super- and subscript, definition lists, attribute lines and
  CriticMarkup highlight the way the engine reads them. Colors follow the
  theme, and only the visible part of a large note is tokenized (#71).
- Render a wikilink whose target holds spaces or parentheses as a link:
  `[[My Note]]` and `[[Note (draft)]]` rendered as literal text in the reading
  view. The destination is percent-encoded and decoded again on click (#69).
- Leave wiki syntax alone inside code spans, fences, comments, math and after
  a backslash escape: `` `[[Note]]` `` and `\[[Note]]` were turned into links.
  The same rule now decides which wikilinks and tags the vault index records,
  so a tag or wikilink in code, a comment or front matter no longer shows up
  in the inspector or in backlinks. Tags follow the engine's tag syntax (#69).
- A link destination with a malformed percent sequence such as `50%off` no
  longer throws on click or aborts the reading view while resolving an
  embed (#69).
- Tab and Shift+Tab nest list items at the parent's content column (#63).
- Split preview holds its last render while the cursor sits on an unfinished list marker (#65).
- Visual task checkboxes are clickable, Backspace removes task markers cleanly, and headings keep their size under the cursor (#67). Obsidian 1.14 uses one CodeMirror state, restoring arrow and Home/End behavior (#68).
- Live Preview styles continued table cells and keeps block marker line breaks intact. The browser engine moves to carve 0.1.11, preserving empty table rows, recognizing compact include selectors, and reporting include id renames under the current warning code (#70).
- Source highlighting moves to carve-grammars 0.1.15: escaped punctuation
  stays literal, and an unclosed code fence ends at its container's closer
  (#72, #74).

## 0.1.2

- Read a quote at document text contrast in the previews. A quote body used
  muted text and a faint border, and a quote caption sat outside the text
  inset; the body now takes normal text color with a stronger border, and a
  caption aligns with the quote body. Paragraph gaps inside a quote are kept
  and the trailing gap is trimmed (#56).
- Highlight code blocks in the reading view through Obsidian's own bundled
  Prism, so a fence takes the active theme's token colors. `carve` and `crv`
  fences use the Prism grammar from carve-grammars, and a `{.diff}` fence keeps
  its language tokens beside the added and removed markers (#41, #42).
- Highlight an include directive as one token in Live Preview, so a section
  selector is no longer painted as an Obsidian tag: `{{ frag.crv #Alpha }}`
  showed `#Alpha` in tag colors. Every spelling of the selector and option
  slots is covered, because the rule takes the whole `{{ ... }}` span rather
  than reaching inside it (#53).
- Requires `@markup-carve/carve` 0.1.10. Cross-references now compare case
  exactly: `</#plan>` against a heading `{#Plan}` rendered a working link to
  `#Plan` before and renders as literal text now, as does a collapsed
  `[plan][]` against a heading `Plan`. A note that relied on case-insensitive
  cross-references loses those links rather than following them to the
  differently-cased heading, so fix the case when upgrading (#53).

## 0.1.1

- Expand `{{ path }}` include directives in the reading view, on by default.
  The expanded document renders through the same extension pipeline as any
  other, and a relative link in an included file resolves against that file's
  folder (#20, #22, #30).
- Open the file an include directive names with ctrl/cmd-click or
  `Carve: Open the included file`, and open the file that expanded content came
  from with the same gesture in the reading view (#23).
- Export or copy a document with every include expanded, or export a bundle
  folder holding the document and every file it includes. Wikilinks from an
  included file are rebased where the rewrite is unambiguous (#27, #28, #32).
- Copying a single document also puts the author's own document on the
  clipboard as `web text/x-carve`, and pasting it back into a Carve editor
  inserts that version (#33).
- Show `{.diff}` language fences with added and removed lines in reading and
  split previews (#34).
- Split a substitution at the arrow the engine splits it at, instead of the
  last arrow anywhere in the pair. The plugin now runs on the released Carve
  engine 0.1.7, which drops an all-empty table row on import with a
  diagnostic (#36).

## 0.1.0

First release. The plugin registers `.crv` as its own Obsidian view with four
modes: Reading, Source, Live split, and an experimental Visual mode.

- Add `.crv` source and reading views for Obsidian.
- Replace the source textarea with a highlighted CodeMirror 6 editor, and add
  live split editing, toolbar actions, and command-palette mode switching (#1).
- Add vault integration: wikilinks, recursive embeds, YAML/TOML/JSON
  properties, tags, outline, backlinks, and indexed Carve search (#1).
- Style the reading, split, inspector, callout, and embed surfaces with
  Obsidian theme variables and responsive layouts (#1).
- Add an experimental Visual mode backed by Carve's safe HTML importer, with
  frontmatter preservation, conversion warnings, and a source-revert escape
  hatch (#2).
- Lock visual editing when an HTML import would change document semantics
  instead of silently normalizing advanced constructs (#2).
- Keep index refreshes from destroying active editor selections and undo
  state (#2).
- Expand visual formatting beyond default Markdown and add contextual table
  creation, row and column insertion and deletion, header toggles, captions,
  structural undo, Tab navigation, dimension bounds, and merged-cell
  guards (#3).
- Keep newly inserted empty table cells tall, clickable, and caret-visible,
  with editor-only placeholders stripped before the Carve source is saved (#4).
- Treat browser-generated empty visual rows as ordinary block spacing instead
  of semantic hard breaks; intentional breaks inside non-empty paragraphs
  remain intact (#5).
- Add source-authoritative Live Preview for headings and inline emphasis, so
  syntax markers hide away from the cursor and reveal where they can be
  edited (#6).
- Extend Live Preview to images, footnotes, inline and block math, fenced
  containers, figure captions, wikilinks, embeds, tags, mentions, raw inline,
  comments, CriticMarkup, list and task markers, links, simple table cells,
  code blocks, and attribute badges (#7).
- Keep typing responsive by mapping decorations through transactions;
  documents above 250,000 UTF-16 units keep ordinary source highlighting rather
  than blocking on a full parse (#7).
- Add source-native formatting commands and a toolbar for strong, emphasis,
  strikethrough, inline code, links, paragraphs, headings, highlight, lists,
  quotes, fenced code, and horizontal rules, editing only delimiter and
  line-prefix ranges so they stay in CodeMirror's undo history (#7).
- Add source-native table row and column commands, including protected
  deletion; ambiguous escaped or ragged grids are refused rather than
  mangled (#7).
- Render lazy image previews for resolved local, remote, and wiki-embed
  destinations; unresolved destinations keep an accessible badge (#7).
- Sort visual table body rows by the active column and align complete columns
  left, center, or right while preserving headers and caret focus (#7).
- Keep advanced Carve constructs as visible, byte-exact islands so surrounding
  content stays editable in Visual mode (#8).
- Make Visual mode the rich editing surface: Markdown-style block input rules,
  explicit Range and DOM formatting, editor-owned undo and redo, and in-place
  Obsidian math and Mermaid rendering (#9).
- Simplify Live split to conventional highlighted source beside its rendered
  preview; in-place semantic decoration stays exclusive to Source mode (#9).
- Make Tab, Shift+Tab, and Enter list-aware in Visual, Source, and Live split
  modes, covering nesting, outdenting, numbered and task continuation,
  multi-row indentation, and empty-item exit (#10).
- Harden Visual mode as a structured editor: sibling-preserving list
  conversion, caret-aware list splitting, joining, and outdenting, clickable
  tasks, selection-restoring undo and redo, collapsed-caret formatting, active
  toolbar state, sanitized rich paste, and IME-aware input (#11).
- Unify table changes with document history, add boundary feedback and
  Ctrl/Cmd+Arrow cell navigation, and replace double-click prompt chains for
  advanced constructs with a multiline editor and live preview (#11).
- Add no-syntax task creation and toggling, direct math, Mermaid, callout, and
  footnote insertion, horizontal-rule and code-block input rules, heading and
  list shortcuts, cell-adjacent table insertion controls, and Shift-click
  rectangular cell selection with batch clearing (#12).
- Preserve multi-block selections and nested-list children, add Source and
  Split task toggling, keep consecutive styled typing in one semantic run,
  validate link schemes while retaining vault-relative links, copy rectangular
  cells as TSV, open inserted constructs directly in their live editor, and
  strengthen focus, ARIA, and history states (#13).
