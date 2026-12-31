/**
 * A YAML editor for configuration: a document's front matter, or a whole project
 * config file. Keys and values are offered from the schema as you type (Ctrl Space
 * opens the list), and what doesn't fit the schema is underlined, with a list of
 * problems below that jumps to the line.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, drawSelection, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, insertNewlineAndIndent } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { acceptCompletion, autocompletion, startCompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { linter, type Diagnostic } from "@codemirror/lint";
import { yaml as yamlLang } from "@codemirror/lang-yaml";
import { multiCursor } from "./code/multiCursor";
import { complete } from "../core/yamlComplete";
import { checkYaml, type ConfigProblem } from "../core/yamlCheck";
import type { ConfigSchema } from "../core/frontSchema";

const APP_KEYS = new Set(["Mod-Enter", "Mod-s", "Mod-."]);

/** Read-only or not: reconfigured in place, so the view (and its undo) stays */
const lockable = new Compartment();
const lockedExt = (on: boolean) => [EditorState.readOnly.of(on), EditorView.editable.of(!on)];

export function ConfigEditor({ value, schema, onChange, label, cursorAt, readOnly = false }: {
  value: string;
  schema: ConfigSchema;
  onChange: (text: string) => void;
  label: string;
  /** Put the cursor here and focus (a new `n` asks again), as /export does */
  cursorAt?: { pos: number; n: number };
  /** Shown, not edited (a shared file outside the project until it's unlocked) */
  readOnly?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ onChange, schema });
  latest.current = { onChange, schema };
  const [problems, setProblems] = useState<ConfigProblem[]>(() => checkYaml(value, schema));

  useEffect(() => {
    const source = (ctx: CompletionContext) => {
      const { schema: s } = latest.current;
      const r = complete(ctx.state.doc.toString(), ctx.pos, s.root, s.defs, "  ", true);
      if (!r) return null;
      if (!ctx.explicit && r.from === ctx.pos && !/(^|\n)[ \t-]*$|: $/.test(ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos))) return null;
      return {
        from: r.from,
        validFor: /^[\w$-]*$/,
        options: r.options.map((o) => ({
          label: o.label,
          apply: (v: EditorView, _c: Completion, from: number, to: number) => {
            v.dispatch({ changes: { from, to, insert: o.apply }, selection: { anchor: from + o.apply.length }, userEvent: "input.complete" });
            if (o.kind === "key") setTimeout(() => startCompletion(v), 0);
          },
          detail: o.detail,
          info: o.description || undefined,
          type: o.kind === "key" ? "property" : "enum",
        })),
      };
    };
    const lint = linter((v) => {
      const text = v.state.doc.toString();
      const found = checkYaml(text, latest.current.schema);
      setProblems(found);
      return found.map((p): Diagnostic => {
        const line = v.state.doc.line(Math.min(Math.max(1, p.line), v.state.doc.lines));
        const start = line.from + (line.text.length - line.text.trimStart().length);
        return { from: start, to: Math.max(start + 1, line.to), severity: p.message.startsWith("YAML") ? "error" : "warning", message: p.message };
      });
    }, { delay: 300 });
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          lockable.of(lockedExt(readOnly)),
          multiCursor(),
          highlightActiveLine(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          indentUnit.of("  "),
          EditorState.tabSize.of(2),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          yamlLang(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label }),
          autocompletion({ override: [source], defaultKeymap: false, icons: false, activateOnTypingDelay: 50 }),
          lint,
          Prec.highest(keymap.of([
            ...completionKeymap,
            { key: "Tab", run: acceptCompletion },
            { key: "Tab", run: indentMore, shift: indentLess },
            { key: "Enter", run: insertNewlineAndIndent },
          ])),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap.filter((b) => !APP_KEYS.has(b.key ?? "")), ...historyKeymap]),
          EditorView.updateListener.of((u) => { if (u.docChanged) latest.current.onChange(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { view.current?.dispatch({ effects: lockable.reconfigure(lockedExt(readOnly)) }); }, [readOnly]);

  // A change from elsewhere (the Variables tab, the YAML tab) while not typing here.
  useEffect(() => {
    const v = view.current;
    if (!v || v.hasFocus || value === v.state.doc.toString()) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    const v = view.current;
    if (!v || !cursorAt) return;
    v.dispatch({ selection: { anchor: Math.min(cursorAt.pos, v.state.doc.length) }, scrollIntoView: true });
    v.focus();
  }, [cursorAt?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // The schema arrives after the document (or changes with the document): recheck.
  useEffect(() => { setProblems(checkYaml(view.current?.state.doc.toString() ?? value, schema)); }, [schema]); // eslint-disable-line react-hooks/exhaustive-deps

  const goTo = (line: number) => {
    const v = view.current;
    if (!v) return;
    const l = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
    v.dispatch({ selection: { anchor: l.from + (l.text.length - l.text.trimStart().length) }, scrollIntoView: true });
    v.focus();
  };

  const keys = useMemo(() => Object.keys(schema.root.properties ?? {}), [schema]);
  return (
    <div className="config-editor">
      <div className="ym-code lang-yaml cfg-code" ref={host}
        onKeyDown={(e) => { if (!e.ctrlKey && !e.metaKey && e.key !== "Escape") e.stopPropagation(); }}
        onPaste={(e) => e.stopPropagation()} />
      {problems.length ? (
        <ul className="cfg-problems" aria-label="Problems">
          {problems.map((p, i) => (
            <li key={i}><button onClick={() => goTo(p.line)}><span className="cfg-line">line {p.line}</span> {p.message}</button></li>
          ))}
        </ul>
      ) : (
        keys.length > 0 && <p className="cfg-ok">Ctrl Space lists what fits where the cursor is. Top-level keys: {keys.map((k) => <code key={k}>{k}</code>).reduce<React.ReactNode[]>((a, c, i) => (i ? [...a, " ", c] : [c]), [])}.</p>
      )}
    </div>
  );
}
