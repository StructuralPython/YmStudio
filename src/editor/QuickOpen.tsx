/**
 * Quick Open (Ctrl P) and the command list (Ctrl Shift P, or ">" in Quick Open),
 * as in VS Code: type to filter, ↑ ↓ to choose, Enter to run, Esc to close.
 */
import { useEffect, useMemo, useRef, useState } from "react";

export interface QuickItem {
  label: string;
  /** Shown dimmed after the label: a folder, or a command's keys */
  detail?: string;
  run: () => void;
}

/** Fuzzy match: every typed character in order. Lower is better; null for no match. */
export function score(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return 0;
  const t = text.toLowerCase();
  let at = -1;
  let gaps = 0;
  for (const ch of q) {
    const next = t.indexOf(ch, at + 1);
    if (next < 0) return null;
    gaps += next - at - 1;
    at = next;
  }
  // Prefer matches in the file name over the folder, and compact matches.
  const name = t.slice(t.lastIndexOf("/") + 1);
  return gaps + (name.includes(q[0]) ? 0 : 50);
}

export function QuickOpen({ initial, files, commands, onClose, placeholder }: {
  /** ">" starts in the command list */
  initial: string;
  /** The input's hint, for a list that isn't documents */
  placeholder?: string;
  files: QuickItem[];
  commands: QuickItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initial);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const isCommands = query.startsWith(">");
  const shown = useMemo(() => {
    const pool = isCommands ? commands : files;
    const q = isCommands ? query.slice(1).trim() : query.trim();
    return pool
      .map((item, i) => ({ item, i, s: score(q, `${item.detail ?? ""}/${item.label}`) }))
      .filter((x) => x.s !== null)
      .sort((a, b) => (a.s! - b.s!) || a.i - b.i)
      .slice(0, 50)
      .map((x) => x.item);
  }, [query, files, commands, isCommands]);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { setAt(0); }, [query]);

  const choose = (item?: QuickItem) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div className="quick-backdrop" onMouseDown={onClose}>
      <div className="quick" role="dialog" aria-label={isCommands ? "Commands" : "Quick Open"} onMouseDown={(e) => e.stopPropagation()}>
        <input ref={input} value={query} spellCheck={false}
          placeholder={placeholder ?? (isCommands ? "Type a command" : "Type to find a document; > for commands")}
          role="combobox" aria-expanded="true" aria-controls="quick-list"
          aria-activedescendant={shown[at] ? `quick-${at}` : undefined}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setAt((a) => Math.min(a + 1, shown.length - 1));
            else if (e.key === "ArrowUp") setAt((a) => Math.max(a - 1, 0));
            else if (e.key === "Enter") choose(shown[at]);
            else if (e.key === "Escape") onClose();
            else return;
            e.preventDefault();
          }} />
        <ul id="quick-list" role="listbox">
          {shown.map((item, i) => (
            <li key={`${item.detail}/${item.label}/${i}`} id={`quick-${i}`} role="option" aria-selected={i === at}
              className={i === at ? "on" : ""} onMouseEnter={() => setAt(i)} onMouseDown={() => choose(item)}>
              <span className="q-label">{item.label}</span>
              {item.detail && <span className="q-detail">{item.detail}</span>}
            </li>
          ))}
          {!shown.length && <li className="q-none">{isCommands ? "No matching command" : "No matching document"}</li>}
        </ul>
      </div>
    </div>
  );
}
