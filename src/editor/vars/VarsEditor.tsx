/**
 * The document's `_vars` as a table of name and value. Values are YAML, so a
 * number stays a number and `[pin, roller]` is a list; each row shows the value
 * ymprint computed for it at the last inspection.
 */
import { useEffect, useRef, useState } from "react";
import { parseValue, readVars, writeVars, type VarRow } from "../../core/frontVars";
import type { VarReport } from "../../host/host";

interface Props {
  front: string;
  vars: VarReport | null;
  onChange: (front: string) => void;
  onPopOut?: () => void;
}

export function VarsEditor({ front, vars, onChange, onPopOut }: Props) {
  const [rows, setRows] = useState<VarRow[]>(() => readVars(front));
  const [errors, setErrors] = useState<Record<number, string>>({});
  // Follow edits made elsewhere (the front matter tab, raw YAML, the other window).
  useEffect(() => {
    try {
      if (writeVars(front, rows) !== front) setRows(readVars(front));
    } catch {
      /* a row that doesn't parse yet: keep what's being typed */
    }
  }, [front]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = (next: VarRow[]) => {
    setRows(next);
    const errs: Record<number, string> = {};
    next.forEach((r, i) => {
      try { parseValue(r.text); } catch (e: any) { errs[i] = e.message; }
    });
    setErrors(errs);
    if (!Object.keys(errs).length) onChange(writeVars(front, next));
  };
  const set = (i: number, patch: Partial<VarRow>) => commit(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const computed = (name: string) => vars?.vars.find((v) => v.name === name);
  // A new row takes the cursor in its Name: from Add variable, or Enter in the last value.
  const table = useRef<HTMLTableSectionElement>(null);
  const focusRow = useRef<number | null>(null);
  useEffect(() => {
    if (focusRow.current === null) return;
    table.current?.querySelectorAll<HTMLInputElement>("tr td:first-child input")[focusRow.current]?.focus();
    focusRow.current = null;
  });
  const addRow = (at = rows.length) => {
    focusRow.current = at;
    setRows([...rows.slice(0, at), { name: "", text: "" }, ...rows.slice(at)]);
  };
  const dupes = new Set(rows.map((r) => r.name).filter((n, i, a) => n && a.indexOf(n) !== i));

  return (
    <div className="vars-editor">
      <div className="ve-head">
        <span><code>_vars</code> {rows.length} {rows.length === 1 ? "variable" : "variables"}</span>
        {onPopOut && <button onClick={onPopOut} title="Edit in a separate window">Pop out ↗</button>}
      </div>
      <table>
        <thead><tr><th>Name</th><th>Value (YAML)</th><th>Type</th><th aria-label="Remove" /></tr></thead>
        <tbody ref={table}>
          {rows.map((r, i) => {
            const c = computed(r.name);
            return (
              <tr key={i}>
                <td><input className={dupes.has(r.name) ? "bad" : ""} value={r.name} spellCheck={false} onChange={(e) => set(i, { name: e.target.value })} /></td>
                <td>
                  {r.text.includes("\n")
                    ? <textarea className="mono" rows={r.text.split("\n").length} value={r.text} onChange={(e) => set(i, { text: e.target.value })} />
                    : <input className="mono" value={r.text} spellCheck={false} onChange={(e) => set(i, { text: e.target.value })}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); addRow(i + 1); } }} />}
                  {errors[i] && <div className="ym-error">{errors[i]}</div>}
                  {c && !errors[i] && !c.children && c.json === undefined && <div className="computed">= {c.repr}</div>}
                </td>
                <td className="type">{c?.type ?? ""}</td>
                <td><button className="ym-x" title="Remove" onClick={() => commit(rows.filter((_, j) => j !== i))}>×</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {dupes.size > 0 && <p className="ym-error">Each name must be different; later rows win.</p>}
      <button className="ym-add" onClick={() => addRow()}>Add variable</button>
    </div>
  );
}
