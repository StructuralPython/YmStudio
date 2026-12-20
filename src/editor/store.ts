import { useSyncExternalStore } from "react";
import type { SchemaInfo } from "../core/schema";
import type { Host, OutputItem, VarReport } from "../host/host";
import type { Layouts } from "../core/slides";

/** A slide deck's layouts, and the layout of the slide each block is in. */
export interface DeckEnv {
  layouts: Layouts;
  layoutOf: Map<string, string>;
  /** The cursor's slide's `_slide` line and the frame the cursor is in, for its picture */
  current?: { line: string; frame: string | null } | null;
}

/** A `_py` block's outputs from the last render, and the block's value when it ran. */
export interface BlockOutputs {
  outputs: OutputItem[];
  ms?: number | null;
  /** The block's value (JSON) when it ran: a different value now means the outputs are stale */
  ran?: string;
  /** The render stopped at an error before this block ran */
  notRun?: boolean;
}

/**
 * What every ymprint block needs to draw itself: the schema, the host and the
 * open document. Block views render in portals, so they read it from here.
 */
export interface EditorEnv {
  schema: SchemaInfo | null;
  host: Host | null;
  docPath: string | null;
  /** Bumped when a file under the document changes, so images reload. */
  assetsVersion: number;
  /** The variables from the last inspection (a render of the unsaved text) */
  vars: VarReport | null;
  /** Names available at each ym block, by block id */
  availableByBlock: Map<string, Set<string>>;
  /** Which block UI concept is on (being compared; see BlockUi) */
  blockUi: BlockUi;
  /** The ym block last focused or under the caret: the inspector shows it */
  activeBlock: string | null;
  /** The block the last render failed in, and ymprint's account of it */
  blockError: { id: string; message: string } | null;
  /** The document's Python (its `_py` and `_hc` sources) before a block, for completions */
  pythonBefore: ((blockId: string) => string) | null;
  /** The open document's deck, when it is one: `_slide` and `_frame` lines offer its layouts and frames */
  deck: DeckEnv | null;
  /** Opens the drawing editor on the drawing an _img block shows (set by the app). */
  editDrawing: ((blockId: string, source: string) => void) | null;
  /** Each `_py` block's outputs from the last render, by block id */
  outputsByBlock: Map<string, BlockOutputs>;
  /** A render is running: outputs are about to be replaced */
  running: boolean;
  /** Output areas are hidden (a setting) */
  hideOutputs: boolean;
}

/**
 * Three ways to keep a block's less-used fields out of the way:
 *  drawer    — main fields in the card, the rest in a drawer below it (Ctrl .)
 *  palette   — main fields in the card, the rest set from a field palette (Ctrl .), shown as chips
 *  inspector — main fields in the card, the rest in a Block panel beside the document (Ctrl .)
 */
export type BlockUi = "drawer" | "palette" | "inspector";
export const BLOCK_UIS: { id: BlockUi; name: string }[] = [
  { id: "drawer", name: "A · Drawer" },
  { id: "palette", name: "B · Field palette" },
  { id: "inspector", name: "C · Inspector" },
];

function initialBlockUi(): BlockUi {
  try {
    const q = new URLSearchParams(location.search).get("ui");
    const stored = q ?? localStorage.getItem("ym.blockUi");
    if (stored === "drawer" || stored === "palette" || stored === "inspector") return stored;
  } catch {
    /* no storage */
  }
  return "drawer";
}

export function setBlockUi(ui: BlockUi) {
  try { localStorage.setItem("ym.blockUi", ui); } catch { /* not kept */ }
  setEnv({ blockUi: ui });
}

let env: EditorEnv = {
  schema: null, host: null, docPath: null, assetsVersion: 0, vars: null, availableByBlock: new Map(), pythonBefore: null,
  blockUi: initialBlockUi(), activeBlock: null, blockError: null, deck: null, editDrawing: null,
  outputsByBlock: new Map(), running: false, hideOutputs: initialHideOutputs(),
};

function initialHideOutputs(): boolean {
  try { return localStorage.getItem("ym.hideOutputs") === "1"; } catch { return false; }
}

export function setHideOutputs(hide: boolean) {
  try { localStorage.setItem("ym.hideOutputs", hide ? "1" : "0"); } catch { /* not kept */ }
  setEnv({ hideOutputs: hide });
}
const listeners = new Set<() => void>();

export function setEnv(patch: Partial<EditorEnv>) {
  env = { ...env, ...patch };
  listeners.forEach((l) => l());
}

export function getEnv() {
  return env;
}

export function useEnv(): EditorEnv {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => env,
  );
}
