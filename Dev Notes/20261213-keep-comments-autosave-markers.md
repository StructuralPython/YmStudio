# Keep comments, autosave, visible Markdown (v0.1.12)

The TODO list's larger items, and the order they had to go in.

## Keep comments came first

Autosave was the request ("what is typed should reflect what is being saved"), but
YmStudio rewrote the whole file from its blocks and dropped every comment. With a
manual Save that was a choice the author made; with autosave, opening a hand-written
note and typing one letter would have dropped its comments without asking. So the
comment-keeping went in first.

**How it works** (`keepFormatting` in `src/core/yamlDoc.ts`). Saving still builds the
YAML from the blocks, then merges it with the file's last known text (`baseText`: as
read, as saved, or as typed in the YAML tab):

- a node whose value is unchanged (strings compared without trailing whitespace) is
  the original node, cloned: its comments, quotes, flow style and block scalars stay;
- a changed mapping keeps each key's comments and blank line, and recurses by key;
- a changed sequence is aligned with the old one (longest common subsequence of
  equal items); changed items between equal ones are paired by position and merged,
  so an edited paragraph keeps its trailing `# comment`;
- the old file's last comment goes on the top-level collection, not the document
  (the document form adds a blank line), and the first key's comment is skipped,
  because that's the modeline preamble, written separately.

**Safety.** Two guards, because a save must never change a value:

- a file with anchors or aliases isn't merged (an alias resolved in another tree
  changed values in ymprint's `Slides/slides.yml` example);
- after merging, the result's value is compared with the unmerged one; if they
  differ, the unmerged output is written.

The examples test now also saves every ymprint example over its original and checks
the values.

## Autosave

- The save happens 0.7 s after a change (the old Live delay), and with Live on it
  also renders. That made the "render unsaved text to a temp copy" path of v0.1.11
  unnecessary in the app (the host keeps it).
- **Opening a file fires BlockNote's onChange** (`replaceBlocks`), which would have
  saved, and reformatted, every file on open. A `loading` flag skips it, and a save
  is skipped when the YAML equals what's on disk.
- Switching documents awaits the pending save; closing the window cancels the first
  `beforeunload`, saves, and closes again.

## Inline Markdown shown as written

The options were showing markers only around the cursor (Obsidian) or always. The
user chose always, which is also simpler: paragraphs now hold their Markdown as plain
text (`literal()`), and a ProseMirror plugin (`markdownMarks.ts`) adds decorations
for the markers and the styled text, from `markdownRanges()`, which follows the same
rules as the old parser. Nothing is converted, so the YAML is exactly what's typed.

What had to go so that markers can't disappear again:

- **BlockNote styles** (bold, italic, code). With them, TipTap's input rules turn a
  typed `**x**` into a bold mark and hide the stars. The schema now has no styles.
- **Link objects.** BlockNote requires the link inline type in its schema, so links
  are refused instead (`links.isValidLink: () => false`): a typed URL stays text.
- **Escaping.** `toMarkdown` escaped `*` in plain text; plain text is now the
  Markdown itself, so it's written unescaped.

Formatted paste (Word, web pages) is converted to Markdown text (`htmlToMarkdown`).
Ctrl I wraps the selection in `*`. Ctrl B was BlockNote's bold; it's now the project
pane, captured on `window` before ProseMirror sees it.

## Smaller items

- **Tab on a bullet with sub-bullets.** BlockNote's `nestBlock` takes the children
  along, one level deeper. Now the children are removed, the line nested, and the
  children reinserted after it, in one `editor.transact` (one undo step). Shift Tab
  is unchanged: ProseMirror's lift keeps every other line at its depth (the lines
  after it become its children), which is the only way to keep the reading order.
- **Blocks under a bullet** were saved as list text. On change, a `ym` block found
  inside a top-level list item moves to just after that item, so the list splits
  around it (`_ul`, the block, `_ul_2`).
- **Ctrl 0** was Electron's Reset Zoom (View menu); the menu is rebuilt without it.
  In the browser dev version Chrome keeps Ctrl 8 and Ctrl 9 for its tabs.
- **The window scrolled** because `.split` had no row template, so its single
  implicit row grew with the content. `grid-template-rows: minmax(0, 1fr)` and
  `overflow: hidden` on the page fix it.
