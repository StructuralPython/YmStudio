/**
 * Command mode and edit mode, as in Jupyter (and vim): in command mode one
 * block is highlighted and keys act on blocks; in edit mode the caret is in a
 * block and keys type.
 *
 *   Edit mode    Esc            → command mode, on the block being edited
 *                Shift Enter    → the next block, in edit mode (a new empty
 *                                 paragraph at the end of the document)
 *   Command mode ↑ ↓ (k j)      → the block above, below
 *                Shift ↑ ↓      → a range: the blocks from the one highlighted
 *                                 first, among its siblings (x c d d act on all)
 *                Home End       → the first, the last block
 *                Enter          → edit mode, the caret at the end of the block's
 *                                 first field
 *                a  b           → a new paragraph above, below, in edit mode
 *                d d            → delete the block
 *                x  c  v (V)    → cut, copy, paste below (above); what is cut or
 *                                 copied stays to paste in another document
 *                z              → put back the block deleted (or cut) last
 *                Ctrl Z, Ctrl Y → undo, redo
 *   A click in a block is edit mode.
 *
 * In command mode the keyboard focus is on a sink outside the editor, so
 * nothing has a caret and no key types.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { EditorView } from "@codemirror/view";
import { blockOrder, placeOf, rangeOf, siblingFrom, stepFrom, withoutIds, type OrderBlock, type Place } from "../core/blockOrder";
import { blockElement, focusMain } from "./blockui/focus";

type Ed = {
  document: OrderBlock[];
  getBlock(id: string): any;
  getParentBlock(id: string): any;
  insertBlocks(blocks: any[], ref: string, placement: "before" | "after"): { id: string }[];
  removeBlocks(ids: string[]): unknown;
  updateBlock(id: string, update: any): unknown;
  replaceBlocks(remove: string[], insert: any[]): { insertedBlocks: { id: string }[] };
  setTextCursorPosition(id: string, placement?: "start" | "end"): void;
  getTextCursorPosition(): { block: { id: string } };
  focus(): void;
  undo(): boolean;
  redo(): boolean;
};

/** Put the caret at the end of the focused field. */
function caretToEnd() {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    try {
      el.setSelectionRange(el.value.length, el.value.length);
    } catch {
      /* a type without a selection (number) */
    }
    return;
  }
  if (el.classList.contains("cm-content")) {
    const view = EditorView.findFromDOM(el);
    if (view) view.dispatch({ selection: { anchor: view.state.doc.length } });
  }
}

/** The block the keyboard is in (edit mode): a card's, or the text cursor's. */
function blockOfFocus(ed: Ed): string | null {
  const el = document.activeElement as HTMLElement | null;
  if (!el?.closest?.(".bn-editor")) return null;
  const card = el.closest<HTMLElement>(".ym-card");
  const outer = card?.closest<HTMLElement>(".bn-block[data-id]");
  if (outer) return outer.dataset.id ?? null;
  try {
    return ed.getTextCursorPosition().block.id;
  } catch {
    return null;
  }
}

/** A menu or popover of BlockNote's is open (its own Esc closes it). */
const menuOpen = () => Boolean(document.querySelector(".bn-suggestion-menu, .bn-grid-suggestion-menu, [data-floating-ui-portal] .bn-toolbar"));

/** Blocks cut or copied in command mode: module-wide, so they paste in the next document opened too. */
let clipboard: any[] | null = null;

export function useBlockModes(editor: Ed, enabled: boolean) {
  const [command, setCommand] = useState<string | null>(null);
  const commandRef = useRef<string | null>(null);
  const sink = useRef<HTMLDivElement>(null);
  // The other end of a Shift ↑ ↓ range (null: the highlighted block alone).
  const anchor = useRef<string | null>(null);
  const [range, setRange] = useState<string[]>([]);
  const deleted = useRef<{ block: any; place: Place }[]>([]);
  const lastD = useRef(0);

  const toCommand = useCallback((id: string | null, keepAnchor = false) => {
    if (!keepAnchor) anchor.current = null;
    commandRef.current = id;
    setCommand(id);
    if (id === null) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    sink.current?.focus({ preventScroll: true });
  }, []);

  /** Edit mode in a block, the caret at the end of its first field. False when it has nowhere to type. */
  const edit = useCallback(
    (id: string): boolean => {
      const block = editor.getBlock(id);
      if (!block) return false;
      // A conditional's clause: unfold it, or go to its first block.
      if (block.type === "ymClause") {
        if (block.props.collapsed) {
          editor.updateBlock(id, { props: { collapsed: false } });
          return false;
        }
        const first = block.children?.[0];
        return first ? edit(first.id) : false;
      }
      if (block.type === "ym") {
        if (!focusMain(id)) return false;
        commandRef.current = null;
        setCommand(null);
        caretToEnd();
        return true;
      }
      try {
        editor.setTextCursorPosition(id, "end");
        editor.focus();
      } catch {
        return false;
      }
      commandRef.current = null;
      setCommand(null);
      return true;
    },
    [editor],
  );

  // The range: the highlighted block and, after Shift ↑ ↓, its siblings back to the anchor.
  useEffect(() => {
    if (!command) return setRange([]);
    const parent = editor.getParentBlock(command);
    const siblings = (parent ? parent.children : editor.document) as OrderBlock[];
    setRange(rangeOf(siblings, anchor.current, command));
  }, [command, editor]);

  // The highlight, kept in view.
  useEffect(() => {
    if (!command) return;
    const els = (range.length ? range : [command]).map(blockElement).filter((e): e is HTMLElement => Boolean(e));
    for (const el of els) el.classList.add("ym-cmd");
    blockElement(command)?.scrollIntoView({ block: "nearest" });
    return () => els.forEach((el) => el.classList.remove("ym-cmd"));
  }, [command, range]);

  // Leaving command mode: anything else takes the focus (a click, a dialog).
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      if (commandRef.current && e.target !== sink.current) {
        commandRef.current = null;
        setCommand(null);
      }
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);

  // A card's Esc (its main field) asks for command mode on its block.
  useEffect(() => {
    const onCmd = (e: Event) => enabled && toCommand((e as CustomEvent<string>).detail);
    window.addEventListener("ym:command", onCmd);
    return () => window.removeEventListener("ym:command", onCmd);
  }, [enabled, toCommand]);

  useEffect(() => {
    if (!enabled) return;
    const order = () => blockOrder(editor.document, true);
    const isClause = (id: string) => editor.getBlock(id)?.type === "ymClause";
    /** New blocks at a clause go first in it (beside it, they'd be outside the branch). */
    const intoClause = (blocks: any[], clause: string): string | null => {
      const c = editor.getBlock(clause);
      if (c.children?.[0]) return editor.insertBlocks(blocks, c.children[0].id, "before")[0]?.id ?? null;
      editor.updateBlock(clause, { children: blocks });
      return editor.getBlock(clause)?.children?.[0]?.id ?? null;
    };
    const siblingsOf = (id: string) => {
      const parent = editor.getParentBlock(id);
      return { siblings: (parent ? parent.children : editor.document) as OrderBlock[], parent: parent?.id ?? null };
    };
    const putAt = (block: any, place: Place): string | null => {
      if ("after" in place && editor.getBlock(place.after)) return editor.insertBlocks([block], place.after, "after")[0]?.id ?? null;
      if ("before" in place && editor.getBlock(place.before)) return editor.insertBlocks([block], place.before, "before")[0]?.id ?? null;
      if ("parent" in place && editor.getBlock(place.parent)) {
        const p = editor.getBlock(place.parent);
        editor.updateBlock(place.parent, { children: [...p.children, block] });
        return editor.getBlock(place.parent)?.children.at(-1)?.id ?? null;
      }
      const first = editor.document[0];
      return first ? editor.insertBlocks([block], first.id, "before")[0]?.id ?? null : null;
    };
    // A clause is part of its conditional: it isn't deleted, cut or copied on its own.
    const selected = (cmd: string): string[] => {
      const { siblings } = siblingsOf(cmd);
      return rangeOf(siblings, anchor.current, cmd).filter((id) => !isClause(id));
    };
    const removeAll = (ids: string[], keep: boolean) => {
      if (!ids.length) return;
      if (ids.length === 1) return remove(ids[0], keep);
      const o = order();
      const { siblings, parent } = siblingsOf(ids[0]);
      const gone = new Set(ids.flatMap((id) => blockOrder([editor.getBlock(id)])));
      // Kept last first, so z puts them back in order.
      if (keep) for (const id of [...ids].reverse()) deleted.current.push({ block: withoutIds(editor.getBlock(id)), place: placeOf(id, siblings, parent) });
      const last = o.indexOf(ids[ids.length - 1]);
      const next = o.slice(last + 1).find((x) => !gone.has(x)) ?? o.slice(0, o.indexOf(ids[0])).reverse().find((x) => !gone.has(x)) ?? null;
      if (!next) {
        const r = editor.replaceBlocks(ids, [{ type: "paragraph" }]);
        return toCommand(r.insertedBlocks[0]?.id ?? null);
      }
      editor.removeBlocks(ids);
      toCommand(next);
    };
    const remove = (id: string, keep: boolean) => {
      const o = order();
      const block = editor.getBlock(id);
      if (!block) return;
      const { siblings, parent } = siblingsOf(id);
      if (keep) deleted.current.push({ block: withoutIds(block), place: placeOf(id, siblings, parent) });
      const sub = new Set(blockOrder([block]));
      const next = o.slice(o.indexOf(id) + 1).find((x) => !sub.has(x)) ?? o.slice(0, o.indexOf(id)).reverse()[0] ?? null;
      if (o.length === 1) {
        // The last block: an empty paragraph stays, so the document has one.
        const r = editor.replaceBlocks([id], [{ type: "paragraph" }]);
        toCommand(r.insertedBlocks[0]?.id ?? null);
        return;
      }
      editor.removeBlocks([id]);
      toCommand(next);
    };

    const onKey = (e: KeyboardEvent) => {
      const cmd = commandRef.current;
      // Command mode: keys act on the highlighted block.
      if (cmd && document.activeElement === sink.current) {
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key;
        let handled = true;
        if (mod && (k === "z" || k === "Z")) {
          if (e.shiftKey) editor.redo();
          else editor.undo();
          if (!editor.getBlock(cmd)) toCommand(stepFrom(order(), null, 1));
        } else if (mod && (k === "y" || k === "Y")) {
          editor.redo();
          if (!editor.getBlock(cmd)) toCommand(stepFrom(order(), null, 1));
        } else if (mod || e.altKey) handled = false; // the app's shortcuts (Ctrl S, Ctrl Enter, ...)
        else if ((k === "ArrowDown" || k === "ArrowUp") && e.shiftKey) {
          anchor.current ??= cmd;
          toCommand(siblingFrom(siblingsOf(cmd).siblings, cmd, k === "ArrowDown" ? 1 : -1), true);
        } else if (k === "ArrowDown" || k === "j") toCommand(stepFrom(order(), cmd, 1));
        else if (k === "ArrowUp" || k === "k") toCommand(stepFrom(order(), cmd, -1));
        else if (k === "Home") toCommand(order()[0] ?? null);
        else if (k === "End") toCommand(order().at(-1) ?? null);
        else if (k === "Enter") edit(cmd);
        else if (k === "a" || k === "b") {
          const id = isClause(cmd) ? intoClause([{ type: "paragraph" }], cmd) : editor.insertBlocks([{ type: "paragraph" }], cmd, k === "a" ? "before" : "after")[0]?.id;
          if (id) requestAnimationFrame(() => edit(id));
        } else if (k === "d") {
          const now = Date.now();
          if (now - lastD.current < 800) {
            lastD.current = 0;
            removeAll(selected(cmd), true);
          } else lastD.current = now;
        } else if (k === "x") {
          const ids = selected(cmd);
          if (ids.length) clipboard = ids.map((id) => withoutIds(editor.getBlock(id)));
          removeAll(ids, true);
        } else if (k === "c") {
          const ids = selected(cmd);
          if (ids.length) clipboard = ids.map((id) => withoutIds(editor.getBlock(id)));
        } else if (k === "v" || k === "V") {
          if (clipboard) {
            const first = isClause(cmd) ? intoClause(structuredClone(clipboard), cmd) : editor.insertBlocks(structuredClone(clipboard), cmd, k === "V" ? "before" : "after")[0]?.id;
            if (first) toCommand(first);
          }
        } else if (k === "z") {
          const last = deleted.current.pop();
          if (last) {
            const id = putAt(last.block, last.place);
            if (id) toCommand(id);
          }
        } else if (k === "Escape") {
          /* already in command mode */
        } else handled = k.length === 1; // other letters do nothing (no typing in command mode)
        if (k !== "d") lastD.current = 0;
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      // Edit mode, in the document (not the side panels or a dialog).
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.(".bn-editor")) return;
      // Esc in the text (no menu open) → command mode. A card's fields have their own Esc.
      // Before BlockNote, which would only blur the editor.
      if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (target.closest(".ym-card") || menuOpen()) return;
        const id = blockOfFocus(editor);
        if (id) {
          e.preventDefault();
          e.stopPropagation();
          toCommand(id);
        }
        return;
      }
      if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (menuOpen()) return;
        const id = blockOfFocus(editor);
        if (!id) return;
        e.preventDefault();
        e.stopPropagation();
        const o = order();
        // The next block in reading order (a list item's first sub-item, if it has one).
        let next: string | null = o[o.indexOf(id) + 1] ?? null;
        if (!next) {
          // At the end: a new empty paragraph after the outermost block.
          let top = id;
          for (let p = editor.getParentBlock(top); p; p = editor.getParentBlock(top)) top = p.id;
          next = editor.insertBlocks([{ type: "paragraph" }], top, "after")[0]?.id ?? null;
        }
        if (next) {
          const go = next;
          (document.activeElement as HTMLElement | null)?.blur?.();
          requestAnimationFrame(() => {
            if (!edit(go)) toCommand(go);
          });
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor, enabled, edit, toCommand]);

  return { command, sink, toCommand, edit };
}
