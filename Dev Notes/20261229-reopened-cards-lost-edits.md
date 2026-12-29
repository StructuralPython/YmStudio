# Reopened documents: card edits went nowhere (2026-12-29)

## Symptom
Open a document, open something else (project config, a data file, a .py file, or
the same document again from the project pane), come back, edit a card's field:
the text shows, but nothing is saved and Ctrl Enter renders the old file. The
status bar never says "Saved". Paragraph edits were fine.

## Cause
`load()` replaced the blocks in one transaction. ProseMirror keeps a node view
when the new node matches the old one, and a `ym` card's node holds only
`key` and `value`: the block id is on the surrounding `blockContainer`. So a
card whose key and value were unchanged kept its React view, and that view's
`render({ block })` closure still had the old block. `editor.updateBlock(block, …)`
then threw `Block with ID … not found`, inside CodeField's update listener, where
nobody saw it.

## Fix
`load()` empties the editor in a transaction of its own first, then inserts
the document's blocks. Every card view is built new, with the current block.
Both steps stay out of undo, and `loading` keeps them from scheduling a save.

## How it was found
Recording a demo (clip 7: edit a .py file, come back, edit the `_py` card,
render) showed the old PDF. `~/ympm-demo/rec/save-probe.mjs` narrowed it down:
rendering wasn't the cause; any reopen was. A `console.log` in YmBlock's `set`
showed the stale id.

## If it comes back
Anything that captures `block` from a BlockNote `render` (YmBlock's `set`,
Conditional's toggle) depends on the view being rebuilt when the block
changes. Look up the block by id at call time (`editor.getBlock`), or read
the id from the DOM (`.bn-block[data-id]`), if a node view can outlive its block.
