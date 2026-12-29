/**
 * `_conditional`: a card for the condition, holding two clause blocks as its
 * children ("Then" and "Else"), whose own children are the branches' blocks.
 *
 *   ┌ _conditional  Conditional ───────────────┐
 *   │ If  span > 6 m and kind == "beam"        │
 *   │ ▾ Then  shown when the condition holds   │
 *   │     …any blocks, other conditionals…     │
 *   │ ▾ Else  shown when it doesn't            │
 *   │     …                                    │
 *   └──────────────────────────────────────────┘
 *
 * A clause folds away its blocks (▸). While the keyboard is anywhere inside a
 * conditional, the conditional and its clauses are outlined (useConditionScope).
 */
import { createReactBlockSpec } from "@blocknote/react";
import { useEffect, useRef, useState } from "react";
import type { Branch } from "../../core/yamlDoc";
import { blockElement, focusMain, leaveBlock } from "./focus";

const CLAUSE_TEXT: Record<Branch, { title: string; hint: string }> = {
  content: { title: "Then", hint: "shown when the condition holds" },
  else: { title: "Else", hint: "shown when it doesn't (leave empty for nothing)" },
};

/** The clause block: a header with a fold button; its children are the branch. */
export const ymClauseBlock = createReactBlockSpec(
  {
    type: "ymClause",
    propSchema: { branch: { default: "content" }, shape: { default: "list" }, collapsed: { default: false } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const branch = (block.props.branch === "else" ? "else" : "content") as Branch;
      const collapsed = Boolean(block.props.collapsed);
      const count = countBlocks(block.children);
      const toggle = () => editor.updateBlock(block, { props: { collapsed: !collapsed } });
      return (
        <div className={`ym-clause ym-clause-${branch}`} data-collapsed={collapsed ? "true" : "false"} contentEditable={false}>
          <button type="button" className="ym-clause-fold" aria-expanded={!collapsed} onClick={toggle}
            title={collapsed ? "Show this clause's blocks" : "Fold this clause's blocks away"}>
            <span className="ym-clause-caret" aria-hidden>{collapsed ? "▸" : "▾"}</span>
            <span className="ym-clause-title">{CLAUSE_TEXT[branch].title}</span>
          </button>
          <span className="ym-clause-hint">
            {collapsed ? `${count} block${count === 1 ? "" : "s"} folded` : CLAUSE_TEXT[branch].hint}
          </span>
        </div>
      );
    },
  },
);

/** Blocks in a clause, nested ones included; an empty paragraph doesn't count. */
function countBlocks(blocks: any[]): number {
  let n = 0;
  for (const b of blocks ?? []) {
    const empty = b.type === "paragraph" && !(b.content ?? []).some((c: any) => (c.text ?? "").trim());
    if (!empty && b.type !== "ymClause") n++;
    n += countBlocks(b.children ?? []);
  }
  return n;
}

/** A condition as typed: `true`/`false` are YAML's booleans, anything else is the expression. */
export function readCondition(text: string): string | boolean {
  if (text.trim() === "true") return true;
  if (text.trim() === "false") return false;
  return text;
}

/** The condition card's body: one field, the condition. Enter goes to the first block of Then. */
export function ConditionalBody({ blockId, value, onChange, onEnter }: {
  blockId: string;
  value: unknown;
  onChange: (v: unknown) => void;
  onEnter: () => void;
}) {
  const condition = (value && typeof value === "object" ? (value as any).condition : undefined) ?? "";
  const [text, setText] = useState(String(condition));
  const typed = useRef(String(condition));
  // A change from elsewhere (the YAML, undo) replaces the text.
  useEffect(() => {
    if (readCondition(typed.current) !== condition) {
      typed.current = String(condition);
      setText(String(condition));
    }
  }, [condition]);
  return (
    <div className="ym-main-fields">
      <label className="ym-row ym-cond-row">
        <span>If</span>
        <input
          className="mono ym-cond-input"
          value={text}
          spellCheck={false}
          placeholder='span > 6 m and kind == "beam"'
          aria-label="Condition"
          onChange={(e) => {
            typed.current = e.target.value;
            setText(e.target.value);
            onChange({ ...(value && typeof value === "object" ? value : {}), condition: readCondition(e.target.value) });
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              leaveBlock(blockId);
            } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
              e.preventDefault();
              e.stopPropagation();
              onEnter();
            } else if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
          }}
          onPaste={(e) => e.stopPropagation()}
        />
      </label>
    </div>
  );
}

/** Into a block to type in it: a card's main field, or the text. */
export function editBlock(editor: any, id: string) {
  const block = editor.getBlock(id);
  if (!block) return;
  if (block.type === "ym") {
    if (!focusMain(id)) leaveBlock(id);
    return;
  }
  if (block.type === "ymClause") {
    const first = block.children?.[0];
    if (first) editBlock(editor, first.id);
    return;
  }
  (document.activeElement as HTMLElement | null)?.blur?.();
  editor.setTextCursorPosition(id, "end");
  editor.focus();
}

/** The conditional block that 'id' is (or is in), innermost first, outermost last. */
export function conditionalsAround(editor: any, id: string | null): string[] {
  const out: string[] = [];
  for (let at = id, i = 0; at && i < 100; i++) {
    const b = editor.getBlock(at);
    if (b?.type === "ym" && b.children?.some((c: any) => c.type === "ymClause")) out.push(b.id);
    at = editor.getParentBlock(at)?.id ?? null;
  }
  return out;
}

/** Outlines the conditionals the keyboard is in (an `.ym-cond-scope` on each `.bn-block`). */
export function markConditionScope(ids: string[]) {
  const want = new Set(ids.map(blockElement).filter((e): e is HTMLElement => Boolean(e)));
  for (const el of document.querySelectorAll<HTMLElement>(".bn-block.ym-cond-scope")) if (!want.has(el)) el.classList.remove("ym-cond-scope", "ym-cond-inner");
  ids.forEach((id, i) => {
    const el = blockElement(id);
    el?.classList.add("ym-cond-scope");
    el?.classList.toggle("ym-cond-inner", i === 0);
  });
}
