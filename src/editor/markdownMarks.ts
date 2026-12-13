/**
 * Inline Markdown shown as written: the markers stay in the text, dimmed, and
 * the text between them is styled in place (decorations, not marks). What is on
 * screen is exactly what is saved.
 */
import { createExtension } from "@blocknote/core";
import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { markdownRanges } from "../core/inline";

const key = new PluginKey<DecorationSet>("ymMarkdownMarks");

function decorate(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    // Each character's document position (inline atoms count as one character).
    let text = "";
    const at: number[] = [];
    node.forEach((child, offset) => {
      const t = child.isText ? child.text! : "￼";
      for (let k = 0; k < t.length; k++) at.push(pos + 1 + offset + (child.isText ? k : 0));
      text += t;
    });
    for (const r of markdownRanges(text)) decos.push(Decoration.inline(at[r.from], at[r.to - 1] + 1, { class: `md-${r.cls}` }));
    return false;
  });
  return DecorationSet.create(doc, decos);
}

/** Wraps the selection in a marker (or puts an empty pair at the cursor). */
export function wrapSelection(view: EditorView, marker: string) {
  const { from, to } = view.state.selection;
  const tr: Transaction = view.state.tr.insertText(marker, to).insertText(marker, from);
  const start = from + marker.length;
  tr.setSelection(TextSelection.create(tr.doc, start, start + (to - from)));
  view.dispatch(tr);
  view.focus();
}

export const markdownMarks = createExtension({
  key: "ymMarkdownMarks",
  prosemirrorPlugins: [
    new Plugin<DecorationSet>({
      key,
      state: {
        init: (_config, state: EditorState) => decorate(state.doc),
        apply: (tr, old) => (tr.docChanged ? decorate(tr.doc) : old),
      },
      props: {
        decorations(state) {
          return key.getState(state);
        },
      },
    }),
  ],
});

/**
 * Clipboard HTML as text with Markdown markers, one line per paragraph, when it
 * carries inline styling (bold, italic, code, links); otherwise null.
 */
export function htmlToMarkdown(html: string): string | null {
  if (!/<(b|strong|i|em|code|a)\b/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const BLOCK = /^(P|DIV|LI|H[1-6]|TR|BLOCKQUOTE|PRE|SECTION|ARTICLE|BR)$/;
  const walk = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return (n.textContent ?? "").replace(/\s+/g, " ");
    if (!(n instanceof HTMLElement)) return "";
    const style = n.getAttribute("style") ?? "";
    let inner = [...n.childNodes].map(walk).join("");
    if (n.tagName === "BR") return "\n";
    const bold = /^(B|STRONG)$/.test(n.tagName) || /font-weight:\s*(bold|[6-9]00)/.test(style);
    const italic = /^(I|EM)$/.test(n.tagName) || /font-style:\s*italic/.test(style);
    const wrap = (m: string) => {
      const t = inner.trim();
      if (!t) return;
      const lead = /^\s*/.exec(inner)![0], trail = /\s*$/.exec(inner)![0];
      inner = lead + m + t + m + trail;
    };
    if (n.tagName === "CODE") wrap("`");
    else {
      if (bold) wrap("**");
      if (italic) wrap("*");
    }
    if (n.tagName === "A" && n.getAttribute("href") && inner.trim()) inner = `[${inner.trim()}](${n.getAttribute("href")})`;
    return BLOCK.test(n.tagName) ? `\n${inner}\n` : inner;
  };
  return walk(doc.body).split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}
