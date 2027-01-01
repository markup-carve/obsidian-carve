# Carve for Obsidian reference

An Obsidian plugin for reading and editing `.crv` files with the
[Carve](https://markup-carve.github.io/carve/) markup language.

## Install

Install Carve from Settings, Community plugins, Browse. The
[README](../README.md#install) also describes the manual install and mobile.

## Features

Use **Carve: Convert Markdown note** on an open Markdown file to create a `.crv` copy beside it and open the copy. **Carve: Convert and replace Markdown note** asks for confirmation, renames the file through Obsidian, and updates its content. Copies take the next free numbered name when needed. The folder menu offers **Convert Markdown notes to Carve** with a preview of losses; it converts Markdown files directly in that folder, without visiting subfolders, and skips files whose `.crv` target exists. Conversion notices report content that the importer could not preserve.

The plugin registers `.crv` as its own Obsidian view and provides four modes. A note opens in Source mode by default; **Default view** in the plugin settings picks Reading, Live split or Visual instead. A tab restored from the last session keeps the mode it had.

- **Reading** renders the document with `@markup-carve/carve` and highlights
  code blocks with Obsidian's bundled Prism, including `carve`/`crv` fences
  (carve-grammars' Prism grammar) and the lines of a `{.diff}` fence. It
  typesets math, renders Mermaid diagrams and Obsidian callouts, and shows list
  properties as pills in the inspector. The Live split preview renders the same
  content.
- **Standard extensions** work in Reading and Live split, including details,
  inline and block spoilers, tabs, code groups, a table of contents where a
  `::: toc` block asks for one, glossary terms, citations, and list tables. Math fences use Obsidian's
  MathJax and Mermaid fences use its bundled Mermaid renderer. The same
  registration applies inside included notes and Visual mode's protected
  previews. Details and spoilers, tabs and code groups, the table of contents, glossary
  and citations, and list tables each have a toggle in plugin settings.
  Heading numbers are available there but off by default. **Quote locale**
  selects the locale glyphs for smart quotation marks; `en` is the default.
  Graphviz, chart, and Vega Lite fences remain visible as code because the
  plugin does not ship a local renderer for them or load one from a network.
  HTML exports show every tab and code group panel as a labeled section.
- **Citations**: `:cite[key]` and `:cite[a; b]` resolve against the note's own
  `::: references` or `::: bibliography` directive, whose definition-list terms
  are the keys (C2-X-058). Set **Citation library** to the vault path of a
  CSL-JSON file, such as a Better BibTeX export, and keys the note does not
  define resolve against it; they are listed after the directive's own entries.
  The file is read again when it changes. **Citation style** picks `numbered`
  (`[1]`, the default) or `author-date` (`(Doe 2020)`); a key the note defines
  itself has no author data and keeps its number, as in `(1)`. A key that
  neither the note nor the library defines stays as written. In Source, typing after
  `:cite[` or after a `;` inside it completes keys, the note's own first.

  ```crv
  As shown :cite[smith2020] and :cite[doe2019]{locator="p. 4"}.

  ::: references
  :: smith2020
  : Smith, J. 2020. A Book.
  :::
  ```
- **Source** uses a full CodeMirror 6 editor with Carve highlighting, line
  numbers, search, history, selections, standard editing keys, and semantic
  Live Preview. Highlighting uses the same carve-grammars Prism grammar as the
  reading view, with wikilinks added. Lists, tasks, tables, definitions,
  captions and code fence markers use the Carve palette; other tokens use the
  theme's code, link and tag variables. It covers the visible part of a note plus a margin
  and refreshes shortly after typing stops, so a large note stays responsive. Authored markers hide away from the cursor and reappear exactly
  where they can be edited.
  Wikilink completion starts after legacy `[[` or canonical `:wiki[` and offers
  vault files. Accepting a legacy completion writes `:wiki[...]`. After a
  target and `#`, it offers headings from Carve or Markdown targets and authored
  block ids from Carve targets. After `Note.crv#` in an ordinary Carve link,
  it offers the same Carve targets. Headings appear before blocks with the same id.
  **Copy link to this block** in Source or Live split adds an authored id to the
  block under the cursor if needed, then copies a vault-root link such as
  `[Label](/Note.crv#id)`.
  Paste an image, or drop an image file on desktop, to save it using Obsidian's
  attachment settings and insert a Carve image at the caret or drop position.
  Drag a file from Obsidian's file explorer to insert `:wiki[Note]` for a Carve
  note, `:wiki[Note.md]` for a Markdown note, or a Carve image for an image, at
  the drop position.
  The fold gutter collapses heading sections, code blocks, colon containers,
  and list items with children. The command palette offers **Fold all**,
  **Unfold all**, **Fold all headings**, and **Toggle fold** without preset hotkeys.
- **Live split** keeps the CodeMirror source and rendered document side by side
  and refreshes the preview as you type. The preview scrolls to the block that
  holds the cursor, and clicking a block in the preview puts the cursor at the
  start of its source line; content from included files is not mapped. Its source pane deliberately remains a
  conventional highlighted editor because the adjacent pane supplies the
  visual feedback. While the cursor line holds only a list marker (`- `, `1.`,
  `- [ ]`, also inside a quote, never in a code block), the preview keeps its
  last render: a bare marker is paragraph text and would briefly fold into the
  item above. It catches up once the line gets content, the cursor leaves the
  line, or focus moves elsewhere. Saved source and exports are unaffected.
- **Visual (experimental)** edits rendered prose directly and imports each
  change through Carve's safe HTML importer.

Carve tabs reopen in their last view mode. In Source mode, Enter continues Arabic
numbered lists and renumbers following items at the same indent.

Use the book, pencil, columns, and paintbrush icons in the view header, or the
commands **Open reading view**, **Open source view**, **Open live split view**,
and **Open experimental visual editor**. On a phone the header has one icon that switches
between Reading and the last editing mode, so the note title has room; the
view's ⋮ menu lists all four modes.

Source and Live split follow three of Obsidian's editor settings: **Spellcheck**,
**Vim key bindings** and **Readable line length**. Readable line length also
sets the width of the Reading view. A change applies the next time the note
redraws, for example after switching modes or reopening it. Obsidian's mobile
editing toolbar acts on Markdown editors only; in a Carve note, use the Source
toolbar at the top of the note.

Visual mode tests WYSIWYG behavior in detail: headings, paragraphs, emphasis,
links, quotes, lists, paste, selection, and undo work directly in the rendered
surface. Typing `### `, a list marker, or `> ` at the start of a paragraph
immediately creates the corresponding rendered block. Saving writes canonical
Carve 0.2, so a `#` heading comes back as an `=` heading. Frontmatter bytes remain outside the editable DOM, conversion
warnings are visible, and **Revert source** discards the whole visual session.
Advanced constructs remain lossless through protected rendered nodes.
Plain-text vault links inserted in Visual mode save as `:wiki[...]`. A link
around formatted text stays an ordinary Carve link so its formatting survives.

### Visual-mode boundary

| Behavior | Current result |
| --- | --- |
| Plain text, headings, emphasis, quotes, lists, and ordinary links | Editable and saved as Carve |
| Selection, typing, paste, formatting, and undo | Use explicit Range/DOM operations and editor-owned history; no deprecated browser editing commands |
| YAML, TOML, or JSON frontmatter | Kept byte-for-byte outside the editable surface |
| Tables | Editable, then written in Carve's canonical table spelling |
| Code blocks | Editable and round-tripped losslessly, including their trailing lines |
| Wikilinks, embeds, tags, admonitions, footnotes, comments, CriticMarkup, raw inline, abbreviations, and custom attributes, attribute lines above blocks included | Rendered in place and preserved byte-for-byte while surrounding content remains editable; double-click or press Enter for structured/exact editing |
| Math and Mermaid | Rendered in the visual surface by Obsidian while their Carve source remains byte-exact |
| Raw HTML | Remains disabled on the vault rendering path |

The Source toolbar has strong, emphasis, strikethrough, superscript, subscript,
highlight, code, comment, link, embed, image, footnote, paragraph, six heading
levels, table editing, lists, quote, code fence, callout, include, and rule buttons.
Its file buttons open a fuzzy picker. **Toggle superscript**, **Toggle
subscript**, **Toggle comment**, **Insert footnote**, **Insert image**,
**Include Carve note** and **Embed note** are also commands, so they can have
hotkeys. The editor has fixed shortcuts for strong (Ctrl/Cmd+B), emphasis
(Ctrl/Cmd+I), a wiki link (Ctrl/Cmd+K), a task (Ctrl/Cmd+Enter), strikethrough
(Ctrl/Cmd+Shift+X), highlight (Ctrl/Cmd+Shift+H) and code (Ctrl/Cmd+Shift+C).

The visual toolbar goes beyond default Markdown prose controls with underline,
strikethrough, highlight, superscript, subscript, all six heading levels,
inline and block code, link removal, horizontal rules, and formatting reset.
Tables have their own contextual toolbar: insert a chosen `rows × columns`
size, add a row or column before/after the selected cell, delete either axis,
toggle individual, row, or column headers, edit the caption, use document undo for structural operations, or press Tab
in the last cell to append a row. Rows and columns can also be moved in either
direction without copying cell contents, body rows can be sorted by the active
column in either direction, and whole columns can be aligned left, center, or
right. Ambiguous column edits are disabled for
merged-cell tables rather than guessing at span geometry. Empty rows and cells
retain a visible editing height and caret target before any content is entered;
their editor-only placeholders never enter the `.crv` file.

Visual mode is designed to require less syntax knowledge than a core Markdown
editor. A task can be created or toggled with the **Task** button or
Ctrl/Cmd+Enter; headings use Ctrl/Cmd+Alt+1–6; numbered and bulleted lists use
Ctrl/Cmd+Shift+7/8; and typing `--- ` or `` ``` `` followed by a space creates
the rendered horizontal rule or code block immediately. Math, Mermaid diagrams,
callouts, and footnotes have direct insertion buttons and open as rendered,
lossless constructs rather than exposed delimiter text.
Click a task box in Reading view or the Live split preview to update the task in its source file, including an included file. The box of a task in a footnote of an included file is read-only. A checked box becomes open; any other task state becomes checked.

Ctrl/Cmd+Enter provides the same task creation/toggle workflow in Source and
Live split modes, so switching to a lossless source surface does not sacrifice
the high-frequency keyboard action.

When a table cell is active, four compact insertion controls appear beside it
for rows and columns in either direction. Shift-click selects a rectangular cell
range, **Clear cells** applies to the complete selection, Ctrl/Cmd+Arrow moves
between cells, **Copy cells** exports the selection as spreadsheet-ready TSV,
Tab appends from the final cell, and structural actions remain in
the same selection-restoring document history. These operations do not require
editing pipe syntax or maintaining column delimiters manually.

Visual formatting is implemented with Selection, Range, and explicit DOM
transformations rather than deprecated `execCommand` behavior. The editor owns
its undo/redo snapshots, including toolbar actions and Markdown-style input
rules, and restores the authored selection with each snapshot. Inline formats
show their active state and can be enabled at a collapsed caret before typing.
HTML paste passes through a conservative semantic allowlist instead of letting
the browser inject arbitrary presentation markup.

List keyboard behavior is consistent across modes. In Visual mode, Tab and
Shift+Tab nest or unnest the active item, Enter creates the next item (including
an unchecked task box), Enter in the middle splits at the caret, Backspace at
the boundary joins or outdents, and Enter on an empty item exits or outdents the
list. Task boxes are directly clickable and save their checked state.
The caret never sits on or left of a task box: a click there, Home or an arrow
puts it where the task text starts, and ArrowLeft from there goes to the line
above. Backspace at the start of a task's text removes the box and the bullet
together and leaves the text as a paragraph in place; on an empty task it ends
the list like Enter. Source mode (live preview) behaves the same way: the hidden
`- [ ] ` is skipped as one unit and shows as raw text only when a selection
crosses it.
Source and Live split apply the equivalent operations to authored indentation
and continue bullet, numbered, and task markers, following carve-lsp's on-type
rules. Enter also continues a list inside a quote (`> - `), after an attributed
marker (`-{.c} a`), in a footnote body and in a description list (`:: term` and
`: def` continue with `: `), repeats the `> ` of a quote line and the `| ` of a
table row, and writes the closer of a code or colon fence opened on the line
below the caret. Enter on an empty item of a list or an empty quote line clears it, and
Enter in the middle of an item's text moves the rest behind the new marker.
Enter with the caret inside a marker or quote prefix is a plain line break.
Tab moves an item to the
content column of the item above it, so it nests as that item's child (three
columns under `1.`, four under `10.`); Shift+Tab moves it back to its parent's
marker column. The item's continuation lines and child items move with it, and a
numbered item renumbers to fit the list it joins. Tab on the first item of a
list, or Shift+Tab on a top-level item, keeps the editor's default. Each item in
a multi-line selection moves once.

Source mode exposes the same common writing operations without leaving the
lossless editor: all six heading levels; strong, emphasis, strike, highlight,
inline and fenced code; links; bullet, numbered, and task lists; quotes;
callouts; horizontal rules; table creation; and row/column insertion or deletion
on either side of the cursor. Invalid table operations give visible feedback;
an insertion or deletion after which a remaining cell would leave its merge or join another is one of them.
**Wrap selection in code fence** keeps the code inside the list item or quote that
holds the selection. A selection over several items wraps whole items, markers
included, in the list or quote around them.
Resolved local and remote images render lazily in place while their exact source
syntax remains available at the cursor.

**Format document** is available in Source and Live split. It runs Carve's
writer on the open buffer, including unsaved edits, and applies the canonical
source as one undoable edit. Frontmatter keeps its original bytes. An unchanged
note shows **Already formatted**; if the writer refuses the note, the notice
shows its diagnostic messages. It also refuses a note where text after a code or
colon fence opener is not read by Carve, since the writer would delete it; the
notice names the line and the text. Visual mode formats its own edits.

The plugin uses positioned editor ranges to isolate constructs that HTML cannot
round-trip. Those constructs remain visible as atomic protected islands while
surrounding content stays editable, and their exact authored bytes are restored
before saving. Double-clicking one opens a multiline exact-source editor with a
live rendered preview; Enter retains the concise construct-aware field editor.
It then compares position-free ASTs before enabling the editor.
When the remaining round-trip changes semantics, the surface stays read-only unless the user
explicitly chooses **Enable lossy editing**; **Revert source** remains available
for that session. A fully lossless WYSIWYG editor would patch positioned Carve
AST nodes back into their original source ranges instead of round-tripping the
whole body through HTML.

## Vault features

**Carve: Create new note** creates a `.crv` file and opens Source mode. It
goes to **Folder for new notes** when that setting names a folder, otherwise to
Obsidian's new-note folder. Use **New Carve note** in a folder's context menu
to create one in that folder. Names start at `Untitled.crv` and increment when
needed.

With **Template for new notes** set to a Carve file, its content is copied into
each new note and three placeholders are filled in:

| Placeholder | Becomes |
|---|---|
| `:tpl[title]` | the new note's name |
| `:tpl[date]{format="YYYY-MM-DD"}` | the creation date, in Obsidian's date format syntax; `YYYY-MM-DD` when `format` is left out |
| `:tpl[cursor]` | nothing; the caret is placed there |

Template `templates/meeting.crv`:

```crv
= :tpl[title]

Date: :tpl[date]{format="YYYY-MM-DD"}

== Agenda

- :tpl[cursor]
```

A new note `Kickoff.crv` created on 6 December 2026:

```crv
= Kickoff

Date: 2026-12-06

== Agenda

-
```

Placeholders are Carve inline extensions, so a template is an ordinary Carve
document and a placeholder inside code is left as written. Punctuation in a
note name that could start markup is escaped, so `Q4_plan` is written as
`Q4\_plan`. An unknown name such as `:tpl[foo]` stays in the note and a notice
names it. Snippets (`{$name}: value`, `{{ $name }}`) and includes in a template
are copied unchanged.

Renaming a file updates links and embeds to it in Carve notes,
open notes with unsaved edits included. A rewritten link keeps its form
(extension, path, `#Heading`, `|label`); when the short name would open another
file it is written as a path, from the vault root if needed, and a link no form
can reach is left as it was. Disable this under **Update Carve links when a
file is renamed**. Parsed `{{ path }}` includes also keep pointing to the renamed
file, with their `#id`, relative or vault-root path style, and brace spacing intact.
Ordinary links, reference definitions, and images also update their destinations,
keeping link text, titles, attributes, queries, and fragments intact.

- `:wiki[Note]` and `:wiki[Note|label]` become navigable vault links through
  carve-js's standard `wiki` extension (C2-X-057). A target
  resolves next to the linking note, then from the vault root, then by a
  basename only one Carve file has. `:wiki[/folder/Note]` names a path from the
  vault root only.
- Clicking an unresolved `:wiki[Note]` or legacy `[[Note]]` in Reading, Live split, or Source Live Preview creates `Note.crv` in Obsidian's new-note folder and opens Source mode. A target containing a folder creates the note relative to the linking file; a leading `/` starts at the vault root. Missing folders are created, the configured Carve template applies, and Ctrl/Cmd-click opens a new tab. Links with another extension keep Obsidian's behavior.
- Rename a note from its tab title or from the inline title above the
  document in the Reading view and Live split, as in Markdown. Obsidian's
  "Show inline title" setting hides the inline title.
- Code blocks in the Reading view, Live split, embeds and hover previews have
  Obsidian's copy button.
- Hold Ctrl/Cmd and hover over a wikilink to preview it: Markdown targets open
  in Obsidian's Page preview (its "Carve" source setting can drop the
  modifier), Carve targets in the plugin's own preview. The same behavior applies to
  Reading, Live split, embed titles, and Source Live Preview links.
- Hovering a footnote reference in Reading or Live split shows the footnote's
  text in a popover, without the modifier key.
- Missing wikilink targets have Obsidian's unresolved link class in Reading,
  Live split, and Source Live Preview.
- Source and Live split remember the main cursor and editor scroll position. Reading and Live split remember preview scroll position. Both kinds of position return when the tab reopens or navigation history restores the note; heading links still go to their heading.
- A standalone `![[Note]]` is written as `{{ Note.crv }}` when the target resolves there; a target elsewhere uses its vault-root path. A heading embed is
  written as `{{ Note.crv#id }}` when the target heading or authored block id
  resolves. An embed inside a sentence or with an unresolved target uses `:wiki[Note]{embed}`. An include
  cycle is refused, and includes nest at most 16 levels deep, embedded notes at
  most 3.
- `:wiki[Note#id]{embed}` inside a sentence shows one section, selected by the
  include rule (C2-N-027): the heading or block whose id matches exactly, case
  included, and the blocks under it. A fragment naming a heading's text, as
  Obsidian writes it, maps to that heading's id; straight and curly quotes match
  alike, here and in links to a heading. An unknown section shows
  `Missing embed: Note#id`, as an include of an unknown section is not expanded.
- Old `[[Note]]`, `[[Note|label]]`, and `![[Note]]` still render. The commands
  **Convert wiki links to :wiki (current note)** and **(whole vault)** apply
  U-423 and U-424 and report separate counts for includes, inline embeds, and
  unresolved embeds, and labeled embeds.
- YAML, TOML, and JSON frontmatter appears in a Properties inspector.
- Carve tags and headings feed the Tags and Outline inspectors.
- A public-API-only Carve index updates on create, edit, rename, and delete;
  linked Carve notes appear under Backlinks alongside Markdown notes whose
  links Obsidian resolved to the open file.
- Outgoing links lists the open note's wiki links, embeds, includes, and local
  links. Missing targets are marked. Select an existing target to open it.
- The status bar shows the active Carve note's parse issue count. Click the
  item to read the messages; it disappears when there are no issues.
  Source and Live split underline issues at their source location. Hover over
  an underline to read its message, or run **Show parse issues** to open the
  lint panel.
  Obsidian mobile has no status bar, so on phones and tablets a warning icon
  in the view header shows instead when the note has parse issues; tap it for
  the messages. Tap an underline to read the issue at that spot.
- The status bar counts the words and characters a reader sees in the active
  Carve note, or in the Source selection when there is one. Comments, code
  blocks, math, frontmatter, link targets and markup stay out of the count, and
  so does text that includes pull in from other notes.
  Obsidian's own word count reads raw source, so it is hidden while a Carve
  note is active.
- `Carve: Search files, headings, and tags` searches that index, frontmatter
  tags included.
- `Carve: Find broken links` lists every wiki link and embed in a Carve note
  whose target the plugin cannot find, with the note and line. Choosing one
  opens the note in Source view (or keeps Live split) with the cursor on the
  link. A missing heading in an existing note does not count, and neither do
  ordinary `[text](url)` links.
- `Carve: Find orphaned notes` lists Carve notes that no other note links to,
  embeds or includes. Wiki links, ordinary links to a note and `{{ include }}`
  lines count, and so do links from Markdown notes that Obsidian resolves. A
  note that links only to itself is still an orphan.
- Both commands read open Carve notes as they are in the editor, saved or not.
- The Properties inspector edits the note's frontmatter. Text, number,
  checkbox, date, date-and-time and list values each get their own control;
  a key Obsidian has a type for in `.obsidian/types.json` gets that type's
  control, as in Markdown notes. Rename a key in place, remove it with `×`, or
  use **Add property**. A note without frontmatter gets a YAML block. Each edit
  rewrites only the key it changes, in the note's own format (YAML, TOML or
  JSON); TOML keys are added before the first table. Nested tables and objects
  stay read-only, and frontmatter with errors, a flow-style YAML mapping or
  dotted TOML keys is shown read-only with the reason.
- `Carve: Rename tag` picks a tag used in any Carve note and renames it.
  Right-clicking a tag in the Tags inspector does the same. Tag nodes in the
  text and entries of the `tags` (or `tag`) frontmatter key change, also nested
  `old/child` entries there; code, comments and other keys do not. Tags in
  headings stay, because links and includes may name a heading by its generated
  id, and so do tags in the label of a reference link that is also its key. The
  notice lists those notes. Renaming to
  an existing tag merges the two. Open notes are rewritten in the editor, the
  rest on disk, and a notice reports how many notes changed.
- `Carve: Open task list` opens a side panel with the tasks of every Carve
  note, grouped by note. It shows open tasks by default; filter by any task
  state (todo `[ ]` `[_]`, done `[x]`, in progress `[/]`, blocked `[!]`,
  canceled `[-]`, partial `[>]`, other `[?]`) or by a tag on the task's line.
  Select a task to open its line. A task can carry dates as span attributes,
  `- [ ] Ship it [due]{due=2026-12-10}`; the panel reads the keys `due`,
  `scheduled` and `done` and shows them next to the task.
- `Carve: List notes with open review marks` opens a side panel with every
  Carve note that holds CriticMarkup changes or comments, sorted by count.
  The status bar shows the active note's count and hides at zero; click it to
  open the review panel.
- Admonitions, embedded notes, tables, and the inspector use Obsidian theme
  variables and remain responsive on narrow/mobile layouts.

### Query blocks

A `carve-query` fence lists indexed Carve notes in the Reading view and Live
split. Each line is `key: value`, and filters combine with AND:

| Key | Meaning |
|---|---|
| `tag: work` | the note has the tag, inline `#work` or in the `tags` (or `tag`) frontmatter key; `work` also matches `work/client` (repeatable) |
| `folder: Projects` | the note is in that folder or below it (repeatable) |
| `where: status` | the frontmatter key is set |
| `where: status = active` / `where: status != active` | a frontmatter value is, or is not, equal; a list matches when any entry does; `!=` also lists notes without the key |
| `sort: due desc` | order by `name`, `path`, `folder`, `tags` or a frontmatter key, `asc` by default; notes without the key come last; without `sort`, notes are in path order |
| `limit: 10` | show at most that many notes |
| `fields: status, due` | show a table with these columns after the note link |
| `format: list` or `table` | without `fields`, a list is the default |

````crv
``` carve-query
folder: Projects
where: status = active
sort: due
fields: status, due
```
````

The result updates when the index changes. Lines starting with `%` are
comments. A line the query cannot read is shown as an error with its line
number, and nothing is listed. A `where` key cannot contain spaces. The query
reads only the plugin's own index: it never changes a note. Slides show the
result too, as it was when they were drawn. HTML export and print show the
fence as code.

## Review changes

Carve marks insertions with `{+text+}`, deletions with `{-text-}`, highlights with `{=text=}`, and editorial comments with `{#text#}`. A replacement is a deletion immediately followed by an insertion, such as `{-old-}{+new+}`. Each side can carry its own `{author=Ann datetime=2026-11-20T10:00Z}` block. The **Review author name** setting adds that metadata to new suggestions and replies.

Use **Open review panel** to show changes and comments for the active note in the right sidebar. The panel shows source text, metadata, and replies. A reply is an editorial comment glued directly after the change or comment it answers, so it stays readable in any Carve tool. Select a card to jump to its source range. Accept or reject a change, resolve a comment, or reply in the card. Resolving a comment also unwraps its highlighted anchor. These edits use the editor undo history in Source and Live split. Reading view saves edits through the note view. Visual mode shows cards without edit controls; switch to Source or Live split to review. If the note changed after the panel was drawn, a click updates the panel instead of editing the note, and a notice asks you to try again. The panel follows the most recent note in the main area and empties when that is not a Carve note.

Source and Live split offer **Accept change at cursor**, **Reject change at cursor**, **Next change**, **Previous change**, **Accept all changes**, **Reject all changes**, **Suggest deletion**, **Suggest replacement**, **Suggest insertion**, and **Add comment**. The all commands ask for confirmation with the change count and also resolve changes nested inside other changes. Suggestion commands select editable text inside the new mark; **Suggest deletion** puts the cursor after it. They refuse a selection that spans a blank line, contains the mark's own closer, such as `-}` for a deletion, or ends in a backslash, because escaping it would change the text once the mark is accepted or rejected.

## Includes

The reading view expands `{{ path }}` include directives (PART 9 section 19),
replacing each one with the file it names. A directive is a block of its own,
also inside a list item or a quote. Inside a sentence, or directly below a line
of a paragraph, `{{ path }}` stays text without a warning; use
`:wiki[Note]{embed}` there.

- **On by default.** Turn it off under Settings, Community plugins, Carve,
  *Expand includes in the reading view*; the directive then renders as the text
  it is.
- **The vault is the containment root.** A path is resolved relative to the
  including document, `/path` is vault-root-relative, and a path that climbs
  out of the vault is refused and reported. Targets are read through the vault,
  so the process working directory is unreachable rather than merely rejected.
- **The path is used as written.** No extension is guessed, so a document
  previewed here and one rendered by `carve render` agree.
- **A change to an included file re-renders the preview.** Targets that failed
  to resolve are watched too, so creating a missing file lands immediately.
- **Warnings are shown, not swallowed.** An unresolved target, a cycle, a
  containment refusal, an exceeded depth or size budget appears above the
  document instead of leaving a real error looking like ordinary prose.
- **At most 1,000 includes per document.** Includes inside included files count,
  and so do includes that fail to resolve. Every further directive is left
  unexpanded and reported.
- Included content is rendered under the same rules as the document itself:
  raw HTML stays disabled.
- **A link resolves against the file that wrote it.** A child saying
  `[rel](foo.crv)` or `:wiki[Sibling]` opens the note beside the child, not beside
  the root document it was inlined into, and a link inside an embedded note
  resolves against that note. A destination that names its target without a
  folder - an absolute URL, `/vault-root`, a bare `#fragment` - is untouched.
- **Go to the file a directive names.** Ctrl/cmd-click an include directive in
  the source or split view, or run `Carve: Open the included file`, and the
  target opens. A target outside the vault or one that is not there says so in
  the same words the diagnostics above the document use, rather than doing
  nothing. A directive inside a code span or a fence is text, and the gesture
  agrees with the preview about that.
- **Go back to the file inlined content came from.** In the reading view,
  ctrl/cmd-click inside expanded content - or click it and run the same
  command - to open the file that wrote it.

  - The directive marks the whole region it produced, so a click anywhere
    inside it jumps, a run of plain text included.
  - A link that names its target without a folder - an absolute URL,
    `/vault-root`, a bare `#fragment` - is never marked, on any path, because
    the file it was written in cannot change where it points. A child's
    legacy `[[Sibling]]` is rebased while it is read; a canonical wiki link
    carries the child's origin so it resolves against that folder.

  **Which of the two gestures reaches a mark depends on whether it sits on a
  link.** Ctrl/cmd-click is the link's own gesture wherever there is one: on a
  marked link it opens that link's destination, resolved against the child
  that wrote it. `Carve: Open the included file` is the one that always means
  "go to the file this came from", so on a link or a footnote reference, click
  it first and then run the command.

### Flatten: export and copy one self-contained document

Two commands write the open document back out as Carve with every include
inlined, which is what `carve flatten` does at the command line.

- `Carve: Copy as a single document` puts the flattened text on the clipboard.
  On desktop the author's document goes alongside it, as described below.
- `Carve: Export as a self-contained Carve file` writes it into the vault
  beside the original, as `name.flat.crv`, stepping to `name.flat-2.crv` rather
  than overwriting a file already there.

Both read their targets through the vault and derive the destination from the
open file's own vault path, so the export is contained by construction.

A note that reaches more than 1,000 includes, or whose included files hold more
than 8 MiB of text, is refused with a message and nothing is copied or written:
a directive left behind would sit in another folder and could name another file.
With more than 100 include warnings it can be unclear whether the size was the
reason; the message then says so.

Four consequences are not visible in the result. The notice names the first and
the last when the command finishes:

- **The output is canonical Carve.** Parent and children both go through the
  writer, so formatting is normalized rather than preserved. Legacy wiki links
  are written in the canonical `:wiki[...]` form, so the flattened document
  stays readable in Carve hosts with the standard wiki extension.
- **Colliding ids are kept.** Carve 0.2 renames no ids, so an explicit heading
  id or footnote label a child shares with the parent stays in both places,
  as it does in the expanded original.
- **Frontmatter of included files is left out.** The note keeps its own.
- **A child's wikilinks are respelled from the vault root.** `:wiki[Sibling]`
  written in `book/sub/child.crv` names `book/sub/Sibling`; sitting in
  `book/root.flat.crv` the same text reads as `book/Sibling`. It becomes
  `:wiki[/book/sub/Sibling|Sibling]`, which is the file the child meant and the
  label the child showed. It stays wiki syntax, so Obsidian's own renaming and
  backlinks keep working on it.

  The respelling is conditional, and the summary says how often it did not
  happen. A target with no file beside the child that wrote it never resolved
  folder-relative in the first place - the plugin found it by basename, vault
  wide - so naming it from the child's folder would point it at a file that is
  not there. Those are left exactly as written and counted, because those are
  the links whose meaning the flattening quietly changes.

  Only links are touched, never text that looks like one: the respelling walks
  the expanded tree, where a code span and a fenced block are different nodes
  from a run of text.

Exporting a plain `.crv` from the file menu does **not** expand: writing a
document back as Carve has to return the author's document (spec I15), which is
why flattening is a separate, named action.

### Bundle: the document plus every file it includes

`Carve: Export a bundle with every included file` writes the open document and
every file it pulls in into a folder beside it, as `name.bundle/`, stepping to
`name.bundle-2/` rather than writing into one already there.

This is the right shape for handing a document to someone who will keep
editing it, which is where flattening is the wrong one: the bundle keeps the
directives and the file boundaries, so the recipient gets a document rather
than one long file.

- **Files are copied exactly as written.** Nothing runs through the writer, so
  there is no canonical-Carve reformatting, no renamed ids and no rebased
  wikilinks. The directives that made those necessary when flattening are
  still in place.
- **Inside the bundle every file keeps its vault path.** The bundle is a small
  vault rather than a flat pile, which is what leaves every spelling of a
  directive working: a folder-relative path needs the folder structure, a
  `/vault-root` path needs a root to be relative to, and `..` needs whatever
  it climbs to.
- **A target with no bytes is named, not dropped.** One that could not be read
  and one refused for sitting outside the vault are both part of the
  dependency set and neither has anything to copy, so both are listed in
  `carve-bundle.json` at the root of the bundle and counted in the summary. A
  bundle that quietly left them out would look complete. The manifest steps to
  the next free name if a copied file already occupies that path, and the
  refused targets are collected as they are refused rather than read back out
  of the warnings, which the engine caps.
- **A note above the include limits is refused.** With more than 1,000 includes
  or more than 8 MiB of included text, the files behind the later directives
  would be missing, so nothing is written.
- The open document's own bytes come from the editor, so a bundle of a
  document with unsaved edits carries what you are looking at.

A folder rather than a zip: Obsidian ships no zip writer, so a zip would mean
bundling one for an artifact that is browsable either way, and inside a vault a
folder is already the thing you can open, search and hand over.

### Copy and paste between Carve editors

On desktop, `Carve: Copy as a single document` writes two things:

- `text/plain` gets the flattened document, so a paste into anything else is
  complete on its own.
- `web text/x-carve` gets the author's document with its include directives
  intact. Each relative directive is respelled from the vault root, so
  `{{ sub/child.crv }}` copied from `book/root.crv` becomes
  `{{ /book/sub/child.crv }}` and still names the same file after a paste into
  another folder. Across vaults it names whatever sits at that path.

Pasting into Source or Live split inserts the author's document when the
clipboard carries one. Otherwise, HTML from web pages and documents becomes
Carve source. Code-only HTML and Ctrl/Cmd+Shift+V paste plain text. Turn off
**Convert pasted HTML** in settings to paste plain text by default. The Visual
editor still accepts plain text and HTML.

On mobile the clipboard carries plain text only, so the copy writes the
flattened text and a paste inserts plain text. If the desktop clipboard refuses
the Carve type, the copy falls back the same way and the notice says it copied
plain text only.

### Export as HTML and print

These commands render the open note, including unsaved edits, in every view mode.
They use the reading view's include setting, warnings, wikilinks, math,
Mermaid diagrams, callouts, and code highlighting. Editor controls and plugin
attributes are removed from the exported copy.

- `Carve: Copy as HTML` puts the rendered fragment on the clipboard as
  `text/html` and its text as `text/plain`. If rich clipboard access is
  unavailable or refused, it copies plain text and says so in the notice.
- `Carve: Export as HTML file` writes a standalone `name.html` beside the
  note. Existing files are left alone; the next names are `name-2.html`,
  `name-3.html`, and so on. The notice gives the written path.
- `Carve: Copy as Markdown` copies the flattened note as plain text. The notice
  names any constructs whose meaning did not survive conversion.
- `Carve: Export as Markdown` writes `name.md` beside the note. It lists losses
  for confirmation before writing and asks again before replacing an existing
  file. Wiki links and embeds use Obsidian syntax, callouts use `> [!kind]`,
  and YAML frontmatter stays at the top. TOML and JSON metadata are converted
  to YAML when they parse successfully.
- `Carve: Print or save as PDF` opens the system print dialog, which offers
  PDF saving. This command appears on desktop only.
- `Carve: Present as slides` opens the note as reveal.js slides in a new tab.
  The note renders as in Reading view, with includes, embeds, math, diagrams
  and callouts, and is then cut into slides the way reveal-carve cuts a deck:
  a `***` thematic break ends a slide, and a level-one heading starts one.
  Breaks and headings inside a list, quote or div do not split. Arrow keys,
  Space and the on-screen arrows move between slides while the tab is active;
  `F` goes full screen and `Esc` shows the overview. The slides use the
  theme's colors and fonts. Saving the note redraws the slides and keeps the
  current one; a change to an included note shows after the next run of the
  command. Slides are 16:9, so on a phone they read best in
  landscape.

The standalone page embeds its light stylesheet and contains no scripts. Math
is written as MathML, which browsers render without MathJax or its fonts. Local
images up to 10 MB are embedded as data URIs, with the `#fragment` that picks a
view of an SVG. Larger or unreadable images keep
vault-relative paths, and the notice counts them. Remote image URLs stay
unchanged. Links to other notes and kept images are relative to the HTML file.
Links keep their `?query` and `#heading` parts, kept images their `#fragment`. Links point to the target's `.crv` file,
not to an HTML page, because the target usually has no HTML export. URLs with a
scheme, such as `obsidian://` or `mailto:`, stay as written. In the print view,
an image kept as a path is loaded from the vault so it still prints.

## Security and scope

Raw HTML is disabled when rendering vault documents. Standard Carve URL
hardening remains active. The plugin is mobile-compatible and does not use
Node or Electron APIs at runtime.

Obsidian's public API does not let a plugin inject custom `.crv` records into
its Markdown metadata cache. Consequently Carve links do not appear in the
native Graph, core Backlinks pane, or every core global-search/refactoring
surface. The plugin supplies honest Carve-owned outline, backlinks, properties,
and search features instead of mutating private APIs or generating shadow
Markdown files.

## Development

Contributor setup, testing, and maintenance notes are in the [development guide](development.md).
