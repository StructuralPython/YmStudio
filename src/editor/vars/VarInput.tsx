/**
 * An input or textarea with `$var` completion, and the value a `$var` in it
 * resolves to shown underneath, from the last inspection of the document.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { complete, partialAt, resolvePath, type Completion } from "../../core/vars";
import { useEnv } from "../store";

interface Props {
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  className?: string;
  placeholder?: string;
  rows?: number;
  /** The names that exist where this block runs (all, if unknown) */
  available?: Set<string>;
  /** After a mapping or list is picked, offer what's in it (default); off where the whole value is wanted */
  offerChildren?: boolean;
}

export function VarInput({ value, onChange, multiline, className, placeholder, rows, available, offerChildren = true }: Props) {
  const { vars } = useEnv();
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [menu, setMenu] = useState<{ start: number; items: Completion[]; index: number } | null>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  // Keep the highlighted name in view as the arrow keys move past the list's edge.
  useEffect(() => {
    menuRef.current?.querySelector("li.on")?.scrollIntoView({ block: "nearest" });
  }, [menu?.index, menu?.items]);

  const refresh = (text: string, caret: number) => {
    const p = vars ? partialAt(text, caret) : null;
    if (!p) return setMenu(null);
    const items = complete(vars!.vars, p.partial, available).slice(0, 12);
    setMenu(items.length ? { start: p.start, items, index: 0 } : null);
  };

  const accept = (c: Completion) => {
    const el = ref.current!;
    const caret = el.selectionStart ?? value.length;
    const next = value.slice(0, menu!.start) + c.insert + value.slice(caret);
    onChange(next);
    setMenu(null);
    const pos = menu!.start + c.insert.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
      // A container (a mapping or list) offers its children next.
      if (offerChildren && c.info.children?.length) refresh(next, pos);
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.ctrlKey && !e.metaKey && e.key !== "Escape") e.stopPropagation(); // keys stay in the field; Esc is the block's
    if (!menu) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = e.key === "ArrowDown" ? 1 : -1;
      setMenu({ ...menu, index: (menu.index + d + menu.items.length) % menu.items.length });
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      accept(menu.items[menu.index]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setMenu(null);
    }
  };

  // The value of a whole-field `$var`, as ymprint will substitute it.
  const resolved = useMemo(() => {
    if (!vars || !/^\$+[^\W\d]/u.test(value.trim())) return null;
    return resolvePath(vars.vars, value.trim()) ?? "missing";
  }, [vars, value]);

  const common = {
    ref,
    value,
    className,
    placeholder,
    spellCheck: false,
    onKeyDown,
    onPaste: (e: React.ClipboardEvent) => e.stopPropagation(),
    onBlur: () => setTimeout(() => setMenu(null), 120),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(e.target.value);
      refresh(e.target.value, e.target.selectionStart ?? e.target.value.length);
    },
  };

  return (
    <span className="var-input">
      {multiline ? <textarea {...common} rows={rows} /> : <input {...common} />}
      {menu && (
        <ul ref={menuRef} className="var-menu" role="listbox">
          {menu.items.map((c, i) => (
            <li key={c.insert} role="option" aria-selected={i === menu.index} className={i === menu.index ? "on" : ""}
              onMouseDown={(e) => { e.preventDefault(); accept(c); }}>
              <code>{c.label}</code>
              <span>{c.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {resolved && (
        <span className={resolved === "missing" ? "var-value missing" : "var-value"}>
          {resolved === "missing" ? "Not defined when the document last ran" : `= ${resolved.repr}`}
        </span>
      )}
    </span>
  );
}
