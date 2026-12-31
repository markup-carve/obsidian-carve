# Carve for Obsidian

[![CI](https://img.shields.io/github/actions/workflow/status/markup-carve/obsidian-carve/ci.yml?branch=main&label=CI)](https://github.com/markup-carve/obsidian-carve/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/v/release/markup-carve/obsidian-carve?label=version)](https://community.obsidian.md/plugins/carve)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

An Obsidian plugin for reading and editing `.crv` files with the
[Carve](https://markup-carve.github.io/carve/) markup language.

## Install

1. In Obsidian, open Settings, Community plugins. If the page shows
   **Turn on community plugins**, click it.
2. Click **Browse**, search for **Carve**, and click **Install**.
3. Click **Enable**, or switch on **Carve** under Installed plugins.

This works the same on desktop and mobile. Obsidian checks Carve for updates
like any other community plugin; **Check for updates** on the Community
plugins page offers a new release as soon as it is out.

### By hand

To install a specific release, or without the catalog:

1. Download `main.js`, `manifest.json`, and `styles.css` from the
   [latest release](https://github.com/markup-carve/obsidian-carve/releases/latest).
2. Create the folder `<vault>/.obsidian/plugins/carve/` and put the three files
   in it. `.obsidian` is a hidden folder: show hidden files in your file
   manager (Ctrl+H on most Linux file managers, Cmd+Shift+. in the macOS
   Finder).
3. In Obsidian, open Settings, Community plugins, turn on community plugins if
   asked, click the reload button next to **Installed plugins**, and switch on
   **Carve**.

### Mobile

The plugin works on mobile and uses no Node or Electron APIs. Install it from
**Browse** on the phone, or let your vault sync carry the plugin folder over
from a desktop (Obsidian Sync with community plugins included in its settings,
or a sync tool that copies `.obsidian`).

## Permissions

Carve lists vault files to resolve links, complete wikilinks, find backlinks, update links after a rename, and build its Carve index. It uses the clipboard to copy and paste Carve with its own MIME type, copy a document as one file, copy table cells, and use copy buttons. It also reads the property types Obsidian keeps in `.obsidian/types.json`. Nothing leaves your device.

## Editing modes

The plugin registers `.crv` as its own view and provides four modes. A note opens in Source mode, ready to type in like a Markdown note; Settings, Carve, **Default view** picks another mode, and a tab that was open before keeps its own. Carve tabs remember the source cursor and scroll position, and the Reading or Live split preview scroll position, across reopenings and navigation history.

- **Reading** renders the document with `@markup-carve/carve` and highlights
  code blocks, `carve` fences included, with Obsidian's Prism.
- **Source** uses CodeMirror 6 with highlighting, search, history, and semantic
  Live Preview. After `[[` (legacy typing) or `:wiki[`, completion offers vault
  files and writes `:wiki[...]`; after a target and `#`, it offers headings.
- Carve syntax colors in Source and Reading follow the vault's light or dark
  theme. Their palette is copied from carve-grammars commit `99715786` into
  `assets/syntax-palette.json` and generated into `styles.css`. With the
  [Style Settings plugin](https://github.com/community-archive/obsidian-style-settings),
  open **Settings → Style Settings → Carve syntax colors** to change each color
  separately for light and dark themes. The palette applies to Reading and Source.
- **Live split** keeps source and rendered output side by side. The preview follows the cursor, and clicking a preview block moves the cursor to its source. Task boxes in Reading and Live split can be clicked to update the note or an included file.
- **Visual (experimental)** edits rendered prose and imports each change
  through Carve's safe HTML importer.

Source and Live split convert pasted rich HTML to Carve by default. The
**Convert pasted HTML** setting turns this off, and Ctrl/Cmd+Shift+V pastes
plain text. Pasting an image or dropping an image file into either source editor
saves it in Obsidian's attachment folder and inserts a Carve image. Dragging a
file from the file explorer inserts a wiki link to a note, or a Carve image. Source and
Live split also show fold markers for headings, code blocks, containers, and
parent list items. Use **Fold all**, **Unfold all**, **Fold all headings**, or
**Toggle fold** from the command palette; assign hotkeys in Obsidian if wanted.
Visual mode directly edits prose, headings, emphasis, links,
lists, quotes, tables, and code blocks. It inserts math, diagrams, callouts, and footnotes,
then edits them through protected nodes that retain their source bytes.

**Format document** rewrites the open Source or Live split buffer as canonical
Carve in one undoable edit, including unsaved changes. It keeps frontmatter
exactly as written. The command reports when the note is already formatted or
shows the writer's diagnostic messages if formatting is refused. Visual mode
formats its own edits.

Carve tabs reopen in their last view mode. In Source mode, Enter continues ordered
lists and renumbers following items.

Switch modes with the book, pencil, columns, and paintbrush icons, or with the
commands **Open reading view**, **Open source view**, **Open live split view**,
and **Open experimental visual editor**. On a phone one icon switches between Reading
and the last editing mode, and the ⋮ menu lists every mode.

See the [visual editing reference](docs/reference.md#features) for the complete
toolbar, keyboard, table, paste, undo, and protected-node behavior.

## Vault integration

Use the command palette to convert an open Markdown note to a Carve copy or replace it after confirmation. A folder menu can convert its Markdown notes in one batch; see [the reference](docs/reference.md#features).

Run **Carve: Create new note** to create a `.crv` note in Obsidian's new-note folder, or in the folder the **Folder for new notes** setting names. A folder's context menu also has **New Carve note**. Set **Template for new notes** to a Carve file to start each note from it, with `:tpl[title]`, `:tpl[date]` and `:tpl[cursor]` filled in; see [Vault features](docs/reference.md#vault-features).

- `:wiki[Note]` and `:wiki[Note|label]` navigate between vault notes. An embed
  on its own line is written as `{{ Note.crv }}` or `{{ Note.crv#id }}`. Inside
  a sentence it uses `:wiki[Note]{embed}`. Old `[[Note]]` and `![[Note]]` remain readable.
  `:wiki[Note#id]{embed}` shows only that section, chosen as an include chooses
  it: the heading or block with that exact id and the blocks under it. A heading
  text such as `![[Note#My Heading]]` also works, with straight or curly quotes.
  An unknown section shows as a missing embed.
- A `carve-query` fence lists Carve notes by tag, folder or frontmatter key, as
  a list or a table, sorted and limited; see [Query blocks](docs/reference.md#query-blocks).
- `:cite[key]` resolves against the note's `::: references` directive and, when
  **Citation library** names a CSL-JSON file (a Better BibTeX export, say),
  against that library. Source completes keys after `:cite[`; see
  [the reference](docs/reference.md#features).
- Clicking a missing `:wiki[Note]` or `[[Note]]` creates a `.crv` note in Obsidian's new-note folder and opens it in Source mode. A path target such as `:wiki[folder/Note]` creates the note beside the linking file; `:wiki[/folder/Note]` starts at the vault root. The Carve template applies, and Ctrl/Cmd-click opens a new tab.
- Source completion and drops write includes for standalone legacy embeds; other links use `:wiki[...]`.
- After `Note.crv#` in a Carve link or `#` in a wiki link, Source completion offers heading ids and authored block ids. In Source or Live split, run **Carve: Copy link to this block** with the cursor in a block. It adds an authored id when needed and copies a vault-root link such as `[Label](/Note.crv#id)`.
- Run **Carve: Convert wiki links to :wiki (current note)** or **(whole vault)**
  to migrate old links. The command reports U-423, U-424, include, inline embed,
  unresolved embed, and labeled embed counts for each file. Conversion skips code and other literal constructs.
- Renaming a file updates wiki links, ordinary links, reference definitions, images, and include paths to it in Carve notes. Turn this off under **Update Carve links when a file is renamed**.
- Rename a note from its tab title or from the inline title above the
  document in the Reading view and Live split, as in Markdown. Obsidian's
  "Show inline title" setting hides the inline title.
- Code blocks in the Reading view, Live split, embeds and hover previews have
  Obsidian's copy button.
- Hold Ctrl/Cmd and hover over a wikilink to preview it: Markdown targets
  through Obsidian's Page preview (its "Carve" source setting can drop the
  modifier), Carve targets in the plugin's own preview. Missing targets use the theme's
  unresolved link styling in Reading, Live split, and Source Live Preview.
- Hover a footnote reference in Reading or Live split to read the footnote.
- Frontmatter appears in the plugin's Properties inspector, where values,
  keys and whole properties can be edited, added and removed. The note keeps
  its YAML, TOML or JSON frontmatter, and keys you did not touch stay as written.
- Tags and headings feed the plugin's Tags and Outline inspectors.
- **Carve: Rename tag**, or right-click a tag in the Tags inspector, renames a
  tag in the text and `tags` frontmatter of every Carve note.
- **Carve: Open task list** shows the tasks of all Carve notes, grouped by note
  and filtered by state and tag. **Carve: List notes with open review marks**
  lists notes with CriticMarkup changes or comments, most first.
- The inspector lists outgoing wiki links, embeds, includes, and local links from
  the open Carve note. Missing targets are marked; select an existing target to
  open it. Backlinks include links from Carve and Markdown notes.
- A status bar item shows parse issues for the active Carve note. Click it to
  read the messages.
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
- A Carve index supports heading and tag search. Quick switcher lists `.crv`
  files by filename; it does not search their headings.
- **Carve: Find broken links** lists wiki links in Carve notes whose target
  does not exist; pick one to open the note at that line. **Carve: Find
  orphaned notes** lists Carve notes that no other note links to, embeds or
  includes.
- Source and visual views use Obsidian theme variables and responsive layouts.

Raw HTML stays disabled on the vault rendering path.

Obsidian's Graph, core Backlinks pane, and global search do not index `.crv`
metadata; the plugin supplies its own views.

## Review changes

Open the review panel from the command palette to inspect CriticMarkup changes and comments in a Carve note. Accept, reject, resolve, or reply to individual items in the sidebar. Source and Live split also provide suggestion and navigation commands. The status bar counts the active note's open review marks. See [Review changes](docs/reference.md#review-changes).

## Includes and export

The reading view expands contained `{{ path }}` includes by default, relative
to the current note. Disable this under **Expand includes in the reading view**.
Traversal outside the vault and include cycles are refused.

Nine commands prepare documents for use elsewhere:

- **Copy as a single document** copies flattened Carve.
- **Export as a self-contained Carve file** writes one flattened document.
- **Export a bundle with every included file** preserves include boundaries.
- **Copy as HTML** copies rendered HTML and plain text.
- **Export as HTML file** writes a standalone page beside the note.
- **Copy as Markdown** copies a flattened note as Obsidian Markdown.
- **Export as Markdown** writes `name.md` beside the note after confirming any losses or overwrite.
- **Print or save as PDF** opens the system print dialog on desktop.
- **Present as slides** shows the note as reveal.js slides in a new tab. A `***` break or a level-one heading starts the next slide. Saving the note redraws them.

The [includes reference](docs/reference.md#includes) documents path rewriting,
frontmatter handling, warnings, flattening, bundling, and copy/paste behavior.

## Security

The renderer applies Carve's URL and attribute hardening. Includes stay within
the vault, embedded notes have a depth limit, and visual paste passes through
a semantic allowlist. Review the [security and scope notes](docs/reference.md#security-and-scope)
before enabling the plugin for untrusted vault content.

## Development

Contributor setup and tests are in the
[development guide](docs/development.md). How to report bugs and open pull
requests is in [CONTRIBUTING.md](CONTRIBUTING.md).
