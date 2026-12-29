/**
 * A code editor for a block's `source` (by ymprint convention, always code):
 * Tab indents and Shift Tab outdents instead of moving focus (in Python, Shift
 * Tab after text inside a call shows its signature, as in Jupyter), Enter keeps the
 * indentation (and indents after a Python `:`), brackets close themselves.
 * Esc leaves the field: the block UI decides where to (see onEscape).
 * Ctrl S and Ctrl Enter are left to the app.
 */
import { useEffect, useRef, useState } from "react";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, drawSelection, highlightActiveLine, placeholder as cmPlaceholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, insertNewlineAndIndent } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { acceptCompletion, autocompletion, closeCompletion, startCompletion, type Completion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { complete } from "../../core/yamlComplete";
import { python } from "@codemirror/lang-python";
import { multiCursor } from "./multiCursor";
import { yaml as yamlLang } from "@codemirror/lang-yaml";
import { parse, stringify } from "yaml";
import type { CodeLanguage, FieldSpec } from "../../core/schema";
import { getEnv } from "../store";
import { closeSignature, showSignature, signatureHelp, signatureOnShiftTab } from "./signatureHelp";

/** The app's own shortcuts, which CodeMirror's default keymap would otherwise take. */
const APP_KEYS = new Set(["Mod-Enter", "Mod-s", "Mod-."]);

function asText(value: unknown, language: CodeLanguage): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  return language === "yaml" ? stringify(value).trimEnd() : String(value);
}

/** Keys and values the field's schema allows where the cursor is (YAML fields). */
function schemaSource(schema: NonNullable<FieldSpec["codeSchema"]>) {
  return (ctx: CompletionContext) => {
    const r = complete(ctx.state.doc.toString(), ctx.pos, schema.root, schema.defs);
    if (!r) return null;
    // While typing, only offer once a word is started or a line begins; Ctrl Space always.
    if (!ctx.explicit && r.from === ctx.pos && !/(^|\n)[ \t-]*$|: $/.test(ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos))) return null;
    return {
      from: r.from,
      validFor: /^[\w$]*$/,
      options: r.options.map((o) => ({
        label: o.label,
        // After a key, offer what goes next (its choices, or the keys of its mapping).
        apply: (view: EditorView, _c: Completion, from: number, to: number) => {
          view.dispatch({ changes: { from, to, insert: o.apply }, selection: { anchor: from + o.apply.length }, userEvent: "input.complete" });
          if (o.kind === "key") setTimeout(() => startCompletion(view), 0);
        },
        detail: o.detail,
        info: o.description || undefined,
        type: o.kind === "key" ? "property" : "enum",
      })),
    };
  };
}

const PY_TYPES: Record<string, string> = { module: "namespace", class: "class", function: "function", instance: "variable", statement: "variable", keyword: "keyword", param: "variable", property: "property", path: "text" };

/**
 * Python completions from ymprint's Python (py_complete.py: Jedi's, when it is
 * installed there), with the code that runs before this block as context, and
 * the document's own names (`_vars`, data, earlier blocks) from the last run.
 */
function pythonSource(blockId?: string) {
  return async (ctx: CompletionContext) => {
    const word = ctx.matchBefore(/[A-Za-z_]\w*$/);
    const afterDot = /\.\s*$/.test(ctx.state.sliceDoc(Math.max(0, (word?.from ?? ctx.pos) - 1), word?.from ?? ctx.pos));
    if (!ctx.explicit && !word && !afterDot) return null;
    // Not inside a comment.
    const line = ctx.state.doc.lineAt(ctx.pos);
    if (/#/.test(line.text.slice(0, ctx.pos - line.from).replace(/(["'])(?:\\.|(?!\1).)*\1/g, ""))) return null;
    const env = getEnv();
    if (!env.host || !env.docPath) return null;
    const prelude = blockId ? env.pythonBefore?.(blockId) ?? "" : "";
    const preLines = (prelude.match(/\n/g) ?? []).length;
    let r: Awaited<ReturnType<NonNullable<typeof env.host>["completePython"]>>;
    try {
      r = await env.host.completePython(env.docPath, prelude + ctx.state.doc.toString(), preLines + line.number, ctx.pos - line.from);
    } catch {
      return null;
    }
    if (ctx.aborted) return null;
    const typed = word?.text ?? "";
    const options: Completion[] = r.items.map((i, n) => ({
      label: i.name,
      type: PY_TYPES[i.type] ?? "variable",
      // The kind shows as the icon; Jedi's description ("def sqrt") as the info.
      info: i.description && i.description !== i.name ? i.description : undefined,
      boost: -n / 1000,
    }));
    if (!afterDot) {
      // The document's own names: Jedi doesn't know `_vars` or data.
      const have = new Set(options.map((o) => o.label));
      const own = blockId ? env.availableByBlock.get(blockId) : undefined;
      for (const name of own ?? []) {
        if (!have.has(name) && name.startsWith(typed) && /^[A-Za-z_]\w*$/.test(name)) options.push({ label: name, type: "variable", detail: "document", boost: 1 });
      }
    }
    if (!options.length) return null;
    return { from: ctx.pos - typed.length, options, validFor: /^\w*$/ };
  };
}

export function CodeField({ value, language, onChange, onEscape, placeholder, label, schema, blockId }: {
  value: unknown;
  language: CodeLanguage;
  onChange: (v: unknown) => void;
  /** Esc pressed in the editor. */
  onEscape?: () => void;
  placeholder?: string;
  label?: string;
  /** For YAML: complete keys and values from this schema. */
  schema?: FieldSpec["codeSchema"];
  /** For Python: the block, so completions see the document's Python before it */
  blockId?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ onChange, onEscape, language });
  latest.current = { onChange, onEscape, language };
  const [error, setError] = useState("");

  useEffect(() => {
    const commit = (text: string) => {
      const { language: lang, onChange: change } = latest.current;
      if (lang !== "yaml") return change(text);
      try {
        change(text.trim() ? parse(text) : null);
        setError("");
      } catch (e: any) {
        setError(String(e.message).split("\n")[0]);
      }
    };
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: asText(value, language),
        extensions: [
          history(),
          multiCursor(),
          highlightActiveLine(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          // Python indents by four spaces; YAML (_code, beam) by two.
          indentUnit.of(language === "python" ? "    " : "  "),
          EditorState.tabSize.of(language === "python" ? 4 : 2),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          language === "python" ? python() : yamlLang(),
          EditorView.lineWrapping,
          cmPlaceholder(placeholder ?? ""),
          EditorView.contentAttributes.of({ "aria-label": label ?? "Source", "data-ym-main": "code" }),
          ...(language === "yaml" && schema
            ? [
                autocompletion({ override: [schemaSource(schema)], defaultKeymap: false, icons: false, activateOnTypingDelay: 50 }),
                // An empty field shows what it takes as soon as it's entered.
                EditorView.domEventHandlers({
                  focus: (_e, v) => { if (!v.state.doc.length) setTimeout(() => startCompletion(v), 0); },
                }),
              ]
            : []),
          ...(language === "python"
            ? [autocompletion({ override: [pythonSource(blockId)], defaultKeymap: false, icons: true, activateOnTypingDelay: 120, maxRenderedOptions: 80 }), signatureHelp(blockId)]
            : []),
          Prec.highest(
            keymap.of([
              // Ctrl Enter runs the document: close the completion list and the
              // signature first, so they don't cover the block's new output. Returning
              // false lets the key go on to the editor's run shortcut.
              { key: "Mod-Enter", run: (v) => { closeCompletion(v); if (language === "python") closeSignature(v); return false; } },
              // An open completion list takes Enter, Tab, arrows and Esc first.
              ...completionKeymap,
              { key: "Tab", run: acceptCompletion },
              ...(language === "python"
                ? [
                    { key: "Escape", run: closeSignature },
                    { key: "Mod-Shift-Space", run: showSignature },
                    { key: "Shift-Tab", run: signatureOnShiftTab },
                  ]
                : []),
              { key: "Tab", run: indentMore, shift: indentLess },
              { key: "Enter", run: insertNewlineAndIndent },
              {
                key: "Escape",
                run: () => {
                  latest.current.onEscape?.();
                  return Boolean(latest.current.onEscape);
                },
              },
            ]),
          ),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap.filter((b) => !APP_KEYS.has(b.key ?? "")), ...historyKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) commit(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  // A change from elsewhere (the YAML pane, undo in the document) while not typing here.
  useEffect(() => {
    const v = view.current;
    if (!v || v.hasFocus) return;
    const text = asText(value, language);
    if (text !== v.state.doc.toString()) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [value, language]);

  return (
    <div className="ym-code-wrap">
      <div
        className={`ym-code lang-${language}`}
        ref={host}
        // Keys typed here are the editor's, not the document's; Ctrl shortcuts pass. Esc passes
        // only when the editor didn't use it (to close a completion list, or to leave by onEscape).
        onKeyDown={(e) => { if ((!e.ctrlKey && !e.metaKey && e.key !== "Escape") || (e.key === "Escape" && e.defaultPrevented)) e.stopPropagation(); }}
        onPaste={(e) => e.stopPropagation()}
      />
      {error && <p className="ym-error">{error}</p>}
    </div>
  );
}
