/**
 * Records edited as a spreadsheet: typed cells, editable headers, columns added,
 * moved and removed, and cells pasted from Excel or Sheets (tab-separated text)
 * at the focused cell, growing the table as needed.
 */
import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { useKeptText } from "../useKeptText";
import {
  addColumn, columnsOf, typedCell, looksTabular, moveColumn, numericColumn, parseTsv, pasteAt, recordsFromMatrix,
  removeColumn, renameColumn, toTsv, type Cell, type Row,
} from "../../core/grid";

interface Props {
  rows: Row[];
  onChange: (rows: Row[]) => void;
  /** Rows can't be removed below this (a records table needs two). */
  minRows?: number;
  readOnly?: boolean;
}

export function DataGrid({ rows, onChange, minRows = 1, readOnly }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const cols = columnsOf(rows);
  const [copied, setCopied] = useState(false);

  const focusCell = (r: number, c: number) =>
    requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>(`[data-r="${r}"][data-c="${c}"]`)?.focus());

  const setCell = (r: number, c: string, text: string) =>
    onChange(rows.map((row, i) => (i === r ? { ...row, [c]: typedCell(columnBut(r, c), text) } : row)));
  const columnBut = (r: number, c: string): Cell[] => rows.filter((_, i) => i !== r).map((row) => row[c]);

  const onPaste = (e: ClipboardEvent, r: number, c: number) => {
    e.stopPropagation();
    const text = e.clipboardData.getData("text/plain");
    if (!looksTabular(text) && !text.includes("\n")) return; // one value: a normal paste into the cell
    e.preventDefault();
    const matrix = parseTsv(text);
    onChange(pasteAt(rows, r, c, matrix));
  };

  const onKey = (e: KeyboardEvent, r: number, c: number) => {
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
    if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      if (r === rows.length - 1 && e.key === "Enter") onChange([...rows, Object.fromEntries(cols.map((k) => [k, ""]))]);
      focusCell(Math.min(r + 1, e.key === "Enter" ? r + 1 : rows.length - 1), c);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusCell(Math.max(0, r - 1), c);
    }
  };

  if (!cols.length) {
    return (
      <div className="ym-grid-empty" tabIndex={0}
        onPaste={(e) => {
          e.stopPropagation();
          const text = e.clipboardData.getData("text/plain");
          if (!looksTabular(text)) return;
          e.preventDefault();
          onChange(recordsFromMatrix(parseTsv(text)));
        }}>
        <span>Paste cells from a spreadsheet here (the first row names the columns), or</span>
        <button onClick={() => onChange([{ col1: "", col2: "" }, { col1: "", col2: "" }])}>start a 2 × 2 table</button>
      </div>
    );
  }

  return (
    <div ref={root}>
      <div className="ym-grid-wrap">
        <table className="ym-grid">
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th key={c + i} className={numericColumn(rows, c) ? "num" : ""}>
                  {readOnly ? c : <Header name={c} taken={cols} index={i} count={cols.length}
                    onRename={(to) => onChange(renameColumn(rows, c, to))}
                    onMove={(by) => onChange(moveColumn(rows, c, by))}
                    onRemove={() => onChange(removeColumn(rows, c))} />}
                </th>
              ))}
              {!readOnly && (
                <th className="add-col">
                  <button title="Add a column" onClick={() => { onChange(addColumn(rows)); }}>+</button>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {cols.map((c, ci) => (
                  <td key={c} className={typeof row[c] === "number" ? "num" : ""}>
                    {readOnly ? <span className="ro">{row[c] == null ? "" : String(row[c])}</span> : (
                      <GridCell r={r} ci={ci} value={row[c]} read={(t) => typedCell(columnBut(r, c), t)}
                        onKeyDown={(e) => onKey(e, r, ci)} onPaste={(e) => onPaste(e, r, ci)}
                        onText={(t) => setCell(r, c, t)} />
                    )}
                  </td>
                ))}
                {!readOnly && (
                  <td className="row-x">
                    <button className="ym-x" title="Remove row" disabled={rows.length <= minRows}
                      onClick={() => onChange(rows.filter((_, i) => i !== r))}>×</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ym-grid-tools">
        {!readOnly && <button className="ym-add" onClick={() => onChange([...rows, Object.fromEntries(cols.map((k) => [k, ""]))])}>Add row</button>}
        <button className="ym-add" title="Copy as tab-separated cells, to paste into a spreadsheet"
          onClick={async () => { await navigator.clipboard.writeText(toTsv(rows)); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>
          {copied ? "Copied" : "Copy cells"}
        </button>
        <span className="ym-grid-size">{rows.length} × {cols.length}</span>
      </div>
    </div>
  );
}

/** A column name, renamed when the field is left (so typing "length" doesn't pass through a clash with "len"). */
function Header({ name, taken, index, count, onRename, onMove, onRemove }: {
  name: string; taken: string[]; index: number; count: number;
  onRename: (to: string) => void; onMove: (by: -1 | 1) => void; onRemove: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const value = text ?? name;
  const clash = value.trim() !== name && taken.includes(value.trim());
  const commit = () => {
    const to = value.trim();
    if (to && !clash) onRename(to);
    setText(null);
  };
  return (
    <span className="ym-col">
      <input className={clash ? "bad" : ""} value={value} spellCheck={false} title={clash ? "Another column has this name" : "Column name"}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setText(null); }} />
      <span className="ym-col-tools">
        <button title="Move left" disabled={index === 0} onClick={() => onMove(-1)}>‹</button>
        <button title="Move right" disabled={index === count - 1} onClick={() => onMove(1)}>›</button>
        <button title="Remove column" disabled={count <= 1} onClick={onRemove}>×</button>
      </span>
    </span>
  );
}

/** A cell's input: its text kept as typed, so "1." stays while you type 1.5. */
function GridCell({ r, ci, value, read, onText, onKeyDown, onPaste }: {
  r: number; ci: number; value: Cell; read: (text: string) => Cell; onText: (text: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void; onPaste: (e: ClipboardEvent<HTMLInputElement>) => void;
}) {
  const [text, setText] = useKeptText(value, read);
  return <input data-r={r} data-c={ci} value={text} spellCheck={false} onKeyDown={onKeyDown} onPaste={onPaste}
    onChange={(e) => { setText(e.target.value); onText(e.target.value); }} />;
}
