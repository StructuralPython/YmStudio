# The conditional card, and two card states

## A card with children

`_conditional` is a `ym` block whose children are two `ymClause` blocks (Then,
Else); each clause's children are its branch. The card's own value holds only
`{condition}`. A value the card can't show (an unknown key, a condition that
isn't text or true/false) stays a YAML card with no children.

- A heading in a branch keeps the level it has in place (`nodeToBlocks` at the
  conditional's depth); saving nests the branch on its own (`nestBlocks`).
- A clause records its branch's shape (`text`, `list`, `map`) and saving keeps
  it while it fits, so an unedited file saves byte for byte. Without that, a
  mapping branch came back as a list and `merge()` saw a change.
- `fixConditionals()` (App, on every change) puts the structure back after a
  drag, paste or undo: exactly [Then, Else], a block in each, strays moved after
  the card, a clause outside a card unwrapped. Tab and Shift Tab stop at a
  clause's edge rather than relying on it.
- A clause's lone empty paragraph is only somewhere to type: `fromEditor` drops
  it, or every YAML-pane edit would see a change and rebuild the card.

## Block occurrences

ymprint reports "the Nth block with key K", counted as it builds. The skipped
branch wasn't built, so it wasn't counted, and errors after a conditional went
to the wrong card. ymprint 0.43.1 counts the skipped branch's blocks without
building them (and `_conditional`'s own errors carry its count); YmStudio's
`blockKeyOrder` walks both branches, Then first.

## Two card states

ProseMirror's NodeSelection (a click on a card's frame, an arrow onto it) drew
BlockNote's blue frame: a third state where keys did neither. The selected node
is the block's *content*, whose attrs have no id: take the block from
`getTextCursorPosition()`. `settleNodeSelection` turns it into edit mode
(`focusMain`) or command mode, and the frame's CSS is off.
