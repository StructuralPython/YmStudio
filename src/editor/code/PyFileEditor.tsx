/**
 * A Python file of the project (a module a document imports, or a build script),
 * edited as a whole: highlighting, four-space indents, Tab and Shift Tab, several
 * cursors, and completions and call signatures from ymprint's Python (Jedi, when
 * it is installed there), with the file's own path, so its imports resolve.
 */
import { useEffect, useRef } from "react";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, highlightActiveLine, lineNumbers, highlightActiveLineGutter } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting, defaultHighlightStyle, foldGutter } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { python } from "@codemirror/lang-python";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { multiCursor } from "./multiCursor";
import { getEnv } from "../store";

const TYPES: Record<string, string> = { function: "function", class: "class", module: "namespace", keyword: "keyword", instance: "variable", statement: "variable", param: "variable", property: "property" };

function fileSource(path: string) {
  return async (ctx: CompletionContext) => {
    const word = ctx.matchBefore(/[A-Za-z_]\w*$/);
    const afterDot = /\.\s*$/.test(ctx.state.sliceDoc(Math.max(0, (word?.from ?? ctx.pos) - 1), word?.from ?? ctx.pos));
    if (!ctx.explicit && !word && !afterDot) return null;
    const line = ctx.state.doc.lineAt(ctx.pos);
    if (/#/.test(line.text.slice(0, ctx.pos - line.from).replace(/(["'])(?:\\.|(?!\1).)*\1/g, ""))) return null;
    const host = getEnv().host;
    if (!host) return null;
    let r;
    try {
      r = await host.completePython(path, ctx.state.doc.toString(), line.number, ctx.pos - line.from);
    } catch {
      return null;
    }
    if (ctx.aborted || !r.items.length) return null;
    const options: Completion[] = r.items.map((i, n) => ({
      label: i.name,
      type: TYPES[i.type] ?? "variable",
      info: i.description && i.description !== i.name ? i.description : undefined,
      boost: -n / 1000,
    }));
    return { from: ctx.pos - (word?.text.length ?? 0), options, validFor: /^\w*$/ };
  };
}

const APP_KEYS = new Set(["Mod-Enter", "Mod-s", "Mod-."]);

export function PyFileEditor({ path, value, onChange }: { path: string; value: string; onChange: (text: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(onChange);
  latest.current = onChange;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          foldGutter(),
          history(),
          multiCursor(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          indentUnit.of("    "),
          EditorState.tabSize.of(4),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          python(),
          autocompletion({ override: [fileSource(path)], icons: true, activateOnTypingDelay: 120, maxRenderedOptions: 80 }),
          EditorView.contentAttributes.of({ "aria-label": `Python file ${path.split(/[\\/]/).pop()}`, "data-ym-main": "code" }),
          Prec.highest(keymap.of([...[...APP_KEYS].map((key) => ({ key, run: () => false }))])),
          keymap.of([indentWithTab, ...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
          EditorView.updateListener.of((u) => { if (u.docChanged) latest.current(u.state.doc.toString()); }),
        ],
      }),
    });
    v.focus();
    return () => v.destroy();
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keys typed here are the editor's (Tab, arrows, letters), not the app's single-key commands.
  return <div className="py-file" ref={host} onKeyDown={(e) => { if (!e.ctrlKey && !e.metaKey && e.key !== "Escape") e.stopPropagation(); }} />;
}
