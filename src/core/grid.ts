/**
 * Tables as records (a list of mappings with the same keys, the shape ymprint
 * lays out as a table) and the edits a grid makes to them.
 */

export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;

/** True for two or more mappings with the same keys in the same order: what ymprint renders as a table. */
export function isRecords(v: unknown, min = 1): v is Row[] {
  if (!Array.isArray(v) || v.length < min) return false;
  if (!v.every((r) => r && typeof r === "object" && !Array.isArray(r))) return false;
  const keys = Object.keys(v[0]).join("\u0000");
  return v.every((r) => Object.keys(r).join("\u0000") === keys && Object.values(r).every((c) => c === null || typeof c !== "object"));
}

export function columnsOf(rows: Row[]): string[] {
  return Object.keys(rows[0] ?? {});
}

const NUMBER = /^[-+]?(\d[\d_]*\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/**
 * A typed cell from text: numbers stay numbers (so YAML keeps `6.0`, not
 * `"6.0"`), with thousands separators from spreadsheets removed; anything else
 * is text. Booleans are left as text: "Yes"/"No" in a sheet are words.
 */
export function cellValue(text: string): Cell {
  const t = text.trim();
  if (t === "") return "";
  const plain = /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, "") : t;
  if (NUMBER.test(plain) && !/^[-+]?0\d/.test(plain)) return Number(plain.replace(/_/g, ""));
  return text;
}

/**
 * A cell typed into a column whose other cells are 'others': a number is a number,
 * unless those cells are all words (a column of names such as B1, B2, where "12"
 * is a name too). Decided by the column, not by what the cell held midway through
 * typing ("-" on the way to -5, "1," on the way to 1,250).
 */
export function typedCell(others: Cell[], text: string): Cell {
  const filled = others.filter((v) => v !== "" && v !== null);
  if (filled.length && filled.every((v) => typeof v === "string" && typeof cellValue(v) === "string")) return text;
  return cellValue(text);
}

/**
 * Tab-separated text as copied from Excel, LibreOffice or Google Sheets:
 * rows end with a newline, and a cell holding a tab, newline or quote is quoted
 * with doubled quotes inside. A trailing newline doesn't make an empty row.
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  const s = text.replace(/\r\n?/g, "\n");
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"' && cell === "") {
      // A quoted cell: runs to the next lone quote.
      let j = i + 1;
      let out = "";
      for (; j < s.length; j++) {
        if (s[j] === '"') {
          if (s[j + 1] === '"') { out += '"'; j++; } else break;
        } else out += s[j];
      }
      if (j < s.length && (s[j + 1] === "\t" || s[j + 1] === "\n" || j + 1 === s.length)) {
        cell = out;
        i = j + 1;
        continue;
      }
      // Not a well-formed quoted cell: take the quote literally.
    }
    if (ch === "\t") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
    i++;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** True when pasted text looks like cells (tabs, or several lines of a single column copied from a sheet). */
export function looksTabular(text: string): boolean {
  const m = parseTsv(text);
  return m.length >= 1 && m.some((r) => r.length > 1) && m.every((r) => r.length === m[0].length);
}

/** Records from a matrix whose first row is the header. Blank header cells get a name; repeats get a number. */
export function recordsFromMatrix(matrix: string[][]): Row[] {
  const [head = [], ...body] = matrix;
  const width = Math.max(head.length, ...body.map((r) => r.length));
  const names: string[] = [];
  for (let c = 0; c < width; c++) {
    const base = (head[c] ?? "").trim() || `col${c + 1}`;
    let name = base;
    for (let n = 2; names.includes(name); n++) name = `${base}_${n}`;
    names.push(name);
  }
  return body.map((r) => Object.fromEntries(names.map((n, c) => [n, cellValue(r[c] ?? "")])));
}

/**
 * Pastes a matrix at (row, column), as a spreadsheet does: cells are
 * overwritten, and rows and columns are added past the edges.
 */
export function pasteAt(rows: Row[], row: number, col: number, matrix: string[][]): Row[] {
  const cols = [...columnsOf(rows)];
  const width = Math.max(...matrix.map((r) => r.length));
  for (let c = cols.length; c < col + width; c++) {
    let name = `col${c + 1}`;
    for (let n = 2; cols.includes(name); n++) name = `col${c + 1}_${n}`;
    cols.push(name);
  }
  const out: Row[] = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? ""])));
  while (out.length < row + matrix.length) out.push(Object.fromEntries(cols.map((c) => [c, ""])));
  matrix.forEach((cells, i) => {
    cells.forEach((text, j) => {
      out[row + i][cols[col + j]] = cellValue(text);
    });
  });
  return out;
}

export function renameColumn(rows: Row[], from: string, to: string): Row[] {
  if (from === to) return rows;
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k === from ? to : k, v])));
}

export function addColumn(rows: Row[], name?: string, at?: number): Row[] {
  const cols = columnsOf(rows);
  let n = name ?? `col${cols.length + 1}`;
  for (let i = 2; cols.includes(n); i++) n = `${name ?? "col"}${name ? "_" : ""}${cols.length + i - 1}`;
  const pos = at ?? cols.length;
  const order = [...cols.slice(0, pos), n, ...cols.slice(pos)];
  return (rows.length ? rows : [{}]).map((r) => Object.fromEntries(order.map((c) => [c, c === n ? "" : r[c]])));
}

export function removeColumn(rows: Row[], name: string): Row[] {
  return rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== name)));
}

export function moveColumn(rows: Row[], name: string, by: -1 | 1): Row[] {
  const cols = columnsOf(rows);
  const i = cols.indexOf(name);
  const j = i + by;
  if (i < 0 || j < 0 || j >= cols.length) return rows;
  [cols[i], cols[j]] = [cols[j], cols[i]];
  return rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])));
}

/** A column is numeric when every filled cell is a number: it's right-aligned. */
export function numericColumn(rows: Row[], col: string): boolean {
  const filled = rows.map((r) => r[col]).filter((v) => v !== "" && v !== null);
  return filled.length > 0 && filled.every((v) => typeof v === "number");
}

/** Records as tab-separated text, for copying back to a spreadsheet. */
export function toTsv(rows: Row[]): string {
  const q = (v: Cell) => {
    const s = v === null ? "" : String(v);
    return /[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cols = columnsOf(rows);
  return [cols.map(q).join("\t"), ...rows.map((r) => cols.map((c) => q(r[c])).join("\t"))].join("\n") + "\n";
}
