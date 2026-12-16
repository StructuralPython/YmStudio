# Saving the file as written (and three bugs found on the way)

2026-12-16. Found in a full UI audit (Playwright, every control, in `demos/out/`).

## Saving rewrote whole files

`keepFormatting` (merge the new document with the old one's nodes) gave up on
**any** file with an anchor (`&margins`), so the Slides example and the Carousels
deck were rewritten by the yaml library on every save. Four causes, each enough:

1. **Aliases.** `fingerprint` used `node.toJSON()` with no document, so an alias
   read as `{source}` and never matched. Now `plain(node, doc)` resolves aliases
   through their own document. The new body is built with
   `aliasDuplicateObjects: false`: otherwise the yaml library invents `&a1`/`*a1`
   for the object an alias expanded to, and merging leaves `*a1` dangling.
2. **The yaml library's own layout.** Even a perfect node merge reprints
   `[1920, 1080]` as `[ 1920, 1080 ]` and moves comment columns. So after
   `toString`, `keepSections` *splices text*: every top-level part (and, inside a
   changed one, every pair or item, recursively) whose value **and comments** are
   unchanged is copied from the original by its source range; the gaps between two
   such parts come from the original when their comments match. New text is
   re-indented to the file's column (`shift`). The result must read the same
   (`docValue`) or the unspliced text is used.
   Gotcha: a block mapping item's range ends *after* its newline, so the next gap
   starts at a line start with no `\n`; `shift` takes `after` to know that.
3. **The editor's own forms.** Paragraphs in a row are saved as one `>` string;
   a sub-list as `- Item: [subs]`; a sub-heading's value as a list. Files often
   say `- a` / `- b`, `- Item` then `- - sub`, `Heading: text`, `Heading:` over a
   single block, or blocks beside a heading in one item. These read the same in
   ymprint, but differ in value, so nothing matched. `regroup` reshapes the new
   body to the file's form first, only where the lines are the same (or, for an
   edited run of one-line items, mostly the same).
4. **Line ends.** ymprint ignores whitespace at line ends; `normalized` now does too.

Now an unedited save of every ymprint example and the Slides deck is byte for
byte the file (`tests/core.test.ts`, `tests/keepComments.test.ts`), and one edit
changes only its own lines. Three examples put content after a sub-section at the
parent's level; the editor holds that inside the sub-section, so those parts are
written its way (they read back the same). That is the "under or beside a
heading" question, left open on purpose.

## Ctrl Z after opening wiped the document

The load (`replaceBlocks`) was on the undo stack: Ctrl Z emptied the editor and
autosave wrote that. The load is now `addToHistory: false`, and `freshHistory`
recreates the ProseMirror state (same doc, plugins, selection) so history starts
empty.

## Typing into the document from a dialog

Closing an overlay focused the editor on the next frame; if another overlay
opened in that frame (Esc then Ctrl P), its typing went into the document.
`backToEditor` focuses only if no `[role=dialog]` is open.

## A YAML-tab edit replaced every block

`blockDiff` compared blocks with `JSON.stringify`, and editor blocks carry an
`id` that parsed ones don't: every block "changed", got a new id, and a code
field still holding the old id threw "Block with ID … not found". Ids are now
left out of the comparison.
