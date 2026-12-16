/**
 * Signature help for Python code fields: the parameters of the call the cursor
 * is in, above the code, with the one being written in bold. Jedi's signatures
 * when ymprint's Python has Jedi; else the host's fallback (functions the code
 * defines, builtins, and modules it imports).
 *
 * It opens on `(` and `,`, on Ctrl Shift Space (as VS Code), and on Shift Tab
 * after text inside a call (as Jupyter); it follows the cursor while it is
 * inside the call, and Esc closes it.
 */
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, showTooltip, ViewPlugin, type Command, type Tooltip, type ViewUpdate } from "@codemirror/view";
import { openCallAt } from "../../core/pyCall";
import { getEnv } from "../store";

export interface Signature { name: string; params: string[]; active: number | null; doc: string }
interface Open { pos: number; sigs: Signature[] }

const setOpen = StateEffect.define<Open | null>();
const ask = StateEffect.define<null>();

const field = StateField.define<Open | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setOpen)) value = e.value;
    if (value && tr.docChanged) value = { ...value, pos: tr.changes.mapPos(value.pos) };
    return value;
  },
  provide: (f) => showTooltip.compute([f], (state) => {
    const open = state.field(f);
    return open ? tooltip(open) : null;
  }),
});

function tooltip({ pos, sigs }: Open): Tooltip {
  return {
    pos,
    above: true,
    create: () => {
      const dom = document.createElement("div");
      dom.className = "cm-sig-help";
      dom.setAttribute("role", "tooltip");
      for (const s of sigs) {
        const line = dom.appendChild(document.createElement("div"));
        line.className = "cm-sig-line";
        line.append(Object.assign(document.createElement("span"), { className: "cm-sig-name", textContent: s.name }), "(");
        s.params.forEach((p, i) => {
          if (i) line.append(", ");
          const part = document.createElement(i === s.active ? "b" : "span");
          if (i === s.active) part.className = "cm-sig-active";
          part.textContent = p;
          line.append(part);
        });
        line.append(")");
      }
      const doc = sigs.find((s) => s.doc)?.doc;
      if (doc) dom.appendChild(Object.assign(document.createElement("div"), { className: "cm-sig-doc", textContent: doc }));
      return { dom };
    },
  };
}

/** Ctrl Shift Space: the signature of the call the cursor is in. */
export const showSignature: Command = (view) => {
  view.dispatch({ effects: ask.of(null) });
  return true;
};

/** Esc: closes the signature, if one is open. */
export const closeSignature: Command = (view) => {
  if (!view.state.field(field, false)) return false;
  view.dispatch({ effects: setOpen.of(null) });
  return true;
};

/** Shift Tab after text inside a call shows its signature, as in Jupyter; elsewhere it outdents. */
export const signatureOnShiftTab: Command = (view) => {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  if (!line.text.slice(0, sel.head - line.from).trim()) return false;
  if (openCallAt(view.state.doc.toString(), sel.head) == null) return false;
  return showSignature(view);
};

export function signatureHelp(blockId?: string): Extension {
  const fetcher = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      constructor(readonly view: EditorView) {}

      update(u: ViewUpdate) {
        const asked = u.transactions.some((tr) => tr.effects.some((e) => e.is(ask)));
        const head = u.state.selection.main.head;
        const typed = u.docChanged && u.transactions.some((tr) => tr.isUserEvent("input.type")) && /[(,]/.test(u.state.sliceDoc(head - 1, head));
        const open = u.state.field(field) != null;
        if (open && u.focusChanged && !u.view.hasFocus) {
          queueMicrotask(() => u.view.dispatch({ effects: setOpen.of(null) }));
          return;
        }
        if (asked || typed) this.schedule(0);
        else if (open && (u.docChanged || u.selectionSet)) this.schedule(80);
      }

      schedule(delay: number) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.fetch(), delay);
      }

      async fetch() {
        const view = this.view;
        const env = getEnv();
        if (!env.host || !env.docPath) return;
        const state = view.state;
        const head = state.selection.main.head;
        const line = state.doc.lineAt(head);
        const prelude = blockId ? env.pythonBefore?.(blockId) ?? "" : "";
        const preLines = (prelude.match(/\n/g) ?? []).length;
        let sigs: Signature[] = [];
        try {
          sigs = (await env.host.signaturePython(env.docPath, prelude + state.doc.toString(), preLines + line.number, head - line.from)).items;
        } catch {
          sigs = [];
        }
        // Typed on since: the newer request answers.
        if (view.state.doc !== state.doc || view.state.selection.main.head !== head) return;
        const call = openCallAt(state.doc.toString(), head);
        if (!sigs.length || call == null) {
          if (view.state.field(field)) view.dispatch({ effects: setOpen.of(null) });
          return;
        }
        view.dispatch({ effects: setOpen.of({ pos: call, sigs }) });
      }

      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
  return [field, fetcher];
}
