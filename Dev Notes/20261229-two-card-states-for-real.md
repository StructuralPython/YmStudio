# Two card states, for real

The conditional card's fix (20261229-conditional-card.md) turned ProseMirror's
selected block into edit or command mode. Three ways into a third state stayed:

- **Esc in a field did nothing.** The document's Esc handler skips anything in a
  `.ym-card`, trusting each field to handle Esc; only some did (the main field of
  text and object cards, the condition). Now a bubbling window listener takes any
  Esc that no field used (`defaultPrevented`) as command mode on its card. A field
  that uses Esc (to close a list) still prevents it.
- **A click on a card's head or edge.** The press reached ProseMirror, which
  selected the block and focused its root; when the block was already selected no
  selection change fired, so nothing settled it. Now a press on a card outside its
  typing fields is taken before ProseMirror (capture, `preventDefault` +
  `stopPropagation`) and is command mode. Buttons act on their click; their press
  selects the card. Trap: the editor's root is `contenteditable="true"`, so
  `el.closest("[contenteditable='true']")` matches every element in the document.
  Controls are looked for only inside the card (`inCard`).
- **Focus leaving a field for nowhere** (`document.body`): command mode, checked a
  frame later (the window losing focus keeps its active element; a field re-made
  as you type takes the focus back at once).

`settleNodeSelection` tells a click from the keyboard by `fromPointer()` (the last
mouse press within 600 ms, cleared by any key): arrowing onto a card is still edit
mode in its first field.

Command mode scrolls the block into view. From a click that moved a tall,
partly hidden card under the pointer between press and release, so the click
missed its button. Command mode from a click doesn't scroll (`quietly`).
