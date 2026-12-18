/**
 * Moving the keyboard between the document and a block's fields, so a block
 * can be added, filled in and left without the mouse:
 *   /hc Enter      → the new block's main field (its source)
 *   Esc            → command mode, on the block (see blockModes.ts)
 *   Enter on a block selected in the document → its main field
 */
const FOCUSABLE = ".cm-content, input, textarea, select, button.chip";

export function blockElement(blockId: string): HTMLElement | null {
  return document.querySelector(`.bn-block[data-id="${CSS.escape(blockId)}"]`);
}

/** Focus a block's first main field; true when there was one. */
export function focusMain(blockId: string): boolean {
  const block = blockElement(blockId);
  return focusFirst(block?.querySelector<HTMLElement>(".ym-main-fields") ?? block);
}

/** Focus the first field inside 'root' (a drawer, the inspector). */
export function focusFirst(root: HTMLElement | null): boolean {
  const el = root?.querySelector<HTMLElement>(FOCUSABLE);
  if (!el) return false;
  el.focus();
  return true;
}

/** Try for a few frames: a field may render a moment after the block does. */
export function focusMainSoon(blockId: string, tries = 20) {
  const attempt = (n: number) => {
    if (focusMain(blockId) || n <= 0) return;
    requestAnimationFrame(() => attempt(n - 1));
  };
  requestAnimationFrame(() => attempt(tries));
}

// The editor, for leaving a block; set by App (blocks render in portals).
type LeaveEditor = {
  getNextBlock(id: string): { id: string; type: string } | undefined;
  insertBlocks(blocks: { type: string }[], ref: string, placement: "after"): { id: string }[];
  setTextCursorPosition(id: string, placement?: "start" | "end"): void;
  focus(): void;
};
let editorRef: LeaveEditor | null = null;
export function setLeaveEditor(e: LeaveEditor) {
  editorRef = e;
}

/** Out of a block's fields: command mode, with the block highlighted (blockModes.ts). */
export function leaveBlock(blockId: string) {
  window.dispatchEvent(new CustomEvent("ym:command", { detail: blockId }));
}

/** Out of a block to the text after it, adding an empty line if there's none. */
export function toLineAfter(blockId: string) {
  const ed = editorRef;
  if (!ed) return;
  (document.activeElement as HTMLElement | null)?.blur();
  const next = ed.getNextBlock(blockId);
  const target = next && next.type !== "ym" ? next.id : ed.insertBlocks([{ type: "paragraph" }], blockId, "after")[0].id;
  ed.setTextCursorPosition(target, "start");
  ed.focus();
}
