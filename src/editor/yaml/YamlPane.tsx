/**
 * The document's YAML, editable. Typing here is parsed after a pause and the
 * blocks are updated from it; edits in the blocks rewrite this text, except
 * while it has focus (so nothing is reformatted under the cursor). Leaving the
 * pane shows the YAML as it will be saved.
 */
import { multiCursor } from "../code/multiCursor";
import { yaml as yamlLang } from "@codemirror/lang-yaml";
import { indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { Problem } from "../../core/sync";

interface Props {
  value: string;
  onEdit: (text: string) => void;
  problems: Problem[];
  onBlur?: () => void;
}

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "#fbfbfc" },
  ".cm-scroller": { fontFamily: '"JetBrains Mono", ui-monospace, monospace', lineHeight: "1.55" },
  ".cm-gutters": { backgroundColor: "#f4f5f7", border: "none", color: "#9aa1ab" },
  ".cm-activeLine": { backgroundColor: "#eef6f1" },
  ".cm-activeLineGutter": { backgroundColor: "#e3efe8" },
  "&.cm-focused": { outline: "none" },
});

export function YamlPane({ value, onEdit, problems, onBlur }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const programmatic = useRef(false);
  const handlers = useRef({ onEdit, onBlur });
  handlers.current = { onEdit, onBlur };
  const latest = useRef(value);
  latest.current = value;

  /** Shows 'latest' unless the person is typing here. */
  const sync = () => {
    const v = view.current;
    const next = latest.current;
    if (!v || v.hasFocus) return;
    const old = v.state.doc.toString();
    if (old === next) return;
    // Replace only the changed middle, so the scroll position and the gutter hold still.
    let a = 0;
    while (a < old.length && a < next.length && old[a] === next[a]) a++;
    let b = 0;
    while (b < old.length - a && b < next.length - a && old[old.length - 1 - b] === next[next.length - 1 - b]) b++;
    programmatic.current = true;
    v.dispatch({ changes: { from: a, to: old.length - b, insert: next.slice(a, next.length - b) } });
    programmatic.current = false;
  };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          multiCursor(),
          yamlLang(),
          lintGutter(),
          theme,
          // Wrapped, so a long line doesn't scroll the indentation out of view.
          EditorView.lineWrapping,
          EditorState.tabSize.of(2),
          indentUnit.of("  "),
          // Ctrl+S and Ctrl+Enter belong to the app. Tab indents and Shift Tab outdents
          // (Esc, then Tab, still moves focus on, as in any CodeMirror editor).
          keymap.of([{ key: "Mod-s", run: () => false }, { key: "Mod-Enter", run: () => false }, indentWithTab]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !programmatic.current) handlers.current.onEdit(u.state.doc.toString());
          }),
          EditorView.domEventHandlers({ blur: () => { handlers.current.onBlur?.(); setTimeout(sync, 20); return false; } }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Text from the blocks: applied unless the person is typing here.
  useEffect(sync, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const len = v.state.doc.length;
    v.dispatch(setDiagnostics(v.state, problems.map((p) => ({
      from: Math.min(p.from, len), to: Math.min(p.to, len), severity: "error" as const, message: p.message,
    }))));
  }, [problems]);

  return <div className="yaml-pane" ref={host} data-testid="yaml-editor" />;
}
