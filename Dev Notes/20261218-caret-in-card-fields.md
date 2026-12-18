# The missing caret in a card's fields

2026-12-18. Reported on Windows: no caret in a block's fields after Ctrl . (the
drawer).

## Cause

Clicking into a card (the `_hc` code field, say) makes ProseMirror select the
whole block: a node selection. With a node selection, ProseMirror puts
`.ProseMirror-hideselection` on the editor, and its stylesheet has

```css
.ProseMirror-hideselection *::selection { background: transparent; }
.ProseMirror-hideselection { caret-color: transparent; }
```

`caret-color` is inherited, so every `<input>` and `<textarea>` inside the card
had a transparent caret, and a transparent text selection, for as long as the
block stayed node-selected. Ctrl . from the code field opens the drawer and
focuses its first input, still inside that node selection: no caret.

A field clicked straight from outside often didn't show it: the click put a text
selection somewhere else first, so the class wasn't there. That is why it was
"often", not always.

CodeMirror fields weren't affected: CodeMirror hides the native caret itself
and draws its own (`.cm-cursorLayer`).

## Fix

`styles.css`: inside `.ProseMirror-hideselection .ym-card`, inputs, textareas
and selects get `caret-color: auto` and a visible `::selection` background.

## How it was found

`demos/out/ys-caret.mjs` (Playwright) logs, at each step, the focused
element's computed `caret-color` and whether `.ProseMirror-hideselection` is on
the page. The drawer's input read `rgba(0, 0, 0, 0)` with the class present.
