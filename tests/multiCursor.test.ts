import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { addsCursor, multiCursor } from "../src/editor/code/multiCursor";

describe("multiCursor", () => {
  it("keeps several cursors in a field", () => {
    const sel = EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(4)]);
    const on = EditorState.create({ doc: "abc\ndef", selection: sel, extensions: multiCursor() });
    const off = EditorState.create({ doc: "abc\ndef", selection: sel });
    expect(on.selection.ranges.length).toBe(2);
    expect(off.selection.ranges.length).toBe(1);
  });

  it("adds a cursor on Ctrl click (Cmd on a Mac), not on a plain click", () => {
    const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");
    const click = (m: Partial<MouseEvent>) => ({ ctrlKey: false, metaKey: false, ...m }) as MouseEvent;
    expect(addsCursor(click({}))).toBe(false);
    expect(addsCursor(click(mac ? { metaKey: true } : { ctrlKey: true }))).toBe(true);
  });
});
