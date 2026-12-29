/**
 * Several cursors in any CodeMirror field or window: Ctrl click (Cmd click on
 * macOS) adds a cursor, or a selection when dragged; Alt drag selects a
 * rectangle. Typing goes in at each. Esc first goes back to one cursor, then
 * does what it does in that editor (leave the block, close the list).
 */
import { EditorSelection, EditorState, Prec, type Extension } from "@codemirror/state";
import { EditorView, crosshairCursor, drawSelection, keymap, rectangularSelection } from "@codemirror/view";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The click that adds a cursor: Ctrl, or Cmd on a Mac. */
export const addsCursor = (e: MouseEvent) => (isMac ? e.metaKey : e.ctrlKey);

/** Esc with several cursors or selections: back to the main one. */
export function oneCursor(view: EditorView): boolean {
  const sel = view.state.selection;
  if (sel.ranges.length < 2) return false;
  view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(sel.main.head)]), scrollIntoView: true });
  return true;
}

export function multiCursor(): Extension {
  return [
    EditorState.allowMultipleSelections.of(true),
    drawSelection(),
    EditorView.clickAddsSelectionRange.of(addsCursor),
    rectangularSelection(),
    crosshairCursor(),
    Prec.highest(keymap.of([{ key: "Escape", run: oneCursor }])),
  ];
}
