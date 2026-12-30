/**
 * The document's `_vars`, as rows to edit, read from and written back to the
 * front matter YAML without disturbing its other keys.
 */
import { isMap, isNode, isScalar, parseDocument, stringify, type Pair } from "yaml";

export interface VarRow {
  name: string;
  /** The value as YAML: `6`, `Mill Creek`, `[pin, roller]`, or a block of lines */
  text: string;
}

function valueText(v: unknown): string {
  if (typeof v === "string") {
    const plain = stringify(v, { lineWidth: 0 }).trimEnd();
    return plain.startsWith('"') || plain.startsWith("'") || plain.includes("\n") ? plain : v;
  }
  if (v !== null && typeof v === "object") {
    const flow = stringify(v, { collectionStyle: "flow", flowCollectionPadding: false, lineWidth: 0 }).trimEnd();
    return flow.length <= 60 ? flow : stringify(v).trimEnd();
  }
  return stringify(v).trimEnd();
}

/** A value node as its YAML text: a one-line scalar as written (`6.0` stays `6.0`), else re-written. */
function nodeText(node: unknown, src: string): string {
  if (isScalar(node) && node.range) {
    const written = src.slice(node.range[0], node.range[1]).trim();
    if (written && !written.includes("\n")) return written;
  }
  return valueText(isNode(node) ? node.toJSON() : node);
}

export function readVars(front: string): VarRow[] {
  if (!front.trim()) return [];
  const doc = parseDocument(front);
  const vars = doc.get("_vars", true);
  if (!isMap(vars)) return [];
  return vars.items.map((pair) => ({ name: String(isScalar(pair.key) ? pair.key.value : pair.key), text: nodeText(pair.value, front) }));
}

/** Parses one row's value; throws with the YAML error if it doesn't parse. */
export function parseValue(text: string): unknown {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(doc.errors[0].message.split("\n")[0]);
  return doc.toJSON();
}

/** A row's value as a node, keeping how it was typed (`6.0`, quotes). */
function valueNode(text: string): unknown {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(doc.errors[0].message.split("\n")[0]);
  return doc.contents ?? null;
}

/**
 * The front matter with `_vars` replaced by 'rows' (rows with no name are skipped).
 * Entries whose value didn't change are kept as they are, comments and all, and a
 * changed value keeps its entry's comment. Nothing changed: 'front' as it was.
 */
export function writeVars(front: string, rows: VarRow[]): string {
  const doc = parseDocument(front.trim() ? front : "{}");
  if (!isMap(doc.contents)) throw new Error("The front matter isn't a mapping.");
  if (!front.trim()) (doc.contents as any).flow = false;
  const named = rows.filter((r) => r.name.trim());
  const vars = doc.get("_vars", true);
  if (!named.length) {
    if (!doc.has("_vars")) return front;
    doc.delete("_vars");
  } else if (!isMap(vars)) {
    const map = doc.createNode({}) as any;
    map.flow = false;
    for (const r of named) map.set(r.name.trim(), valueNode(r.text));
    doc.set("_vars", map);
  } else {
    const keyOf = (p: Pair) => String(isScalar(p.key) ? p.key.value : p.key);
    const old = new Map(vars.items.map((p) => [keyOf(p), p] as const));
    let changed = vars.items.length !== named.length;
    const items = named.map((r, i) => {
      const name = r.name.trim();
      const had = old.get(name);
      if (had && nodeText(had.value, front) === r.text.trim()) {
        if (vars.items[i] !== had) changed = true;
        return had;
      }
      changed = true;
      const node = valueNode(r.text) as any;
      if (had && isNode(had.value) && had.value.comment && isNode(node)) node.comment = had.value.comment;
      return had ? (had.value = node, had) : (doc.createPair(name, node) as Pair);
    });
    if (!changed) return front;
    vars.items = items as any;
  }
  const out = keepLines(front, doc.toString({ lineWidth: 80 }));
  return out.trim() === "{}" ? "" : out;
}

/**
 * The front matter with one `_vars` entry added (or its value replaced), the rest of
 * the file as it was, comments included. 'note' becomes the entry's comment, as a
 * partial's parameter has it: `span: 6.0  # m, the clear span`. 'text' is the value as
 * the partial writes it, which wins over 'value' (JSON turns 6.0 into 6).
 */
/**
 * 'out' (front matter printed again after a change) with each line that only differs
 * from one of 'before''s in its spacing put back as it was: the change stays, and the
 * other lines keep their alignment (`w: 10.0     # kN/m`).
 */
export function keepLines(before: string, out: string): string {
  const squash = (l: string) => l.trim().replace(/\s+/g, " ");
  const old = before.split("\n");
  let from = 0;
  return out.split("\n").map((line) => {
    for (let i = from; i < old.length; i++) {
      if (squash(old[i]) === squash(line) && old[i].search(/\S/) === line.search(/\S/)) { from = i + 1; return old[i]; }
    }
    return line;
  }).join("\n");
}

export function addVar(front: string, name: string, value: unknown, note?: string | null, text?: string): string {
  const doc = parseDocument(front.trim() ? front : "{}");
  if (!isMap(doc.contents)) throw new Error("The front matter isn't a mapping.");
  if (!front.trim()) (doc.contents as any).flow = false; // a new front matter: block style, not `{}`
  let vars = doc.get("_vars", true);
  if (!isMap(vars)) {
    vars = doc.createNode({});
    (vars as any).flow = false; // block style: an empty map is made as `{}`
    doc.set("_vars", vars);
  }
  // 'text', the value as YAML, when there is one: it keeps `6.0` a float and a string's quotes.
  const parsed = text !== undefined ? parseDocument(text) : null;
  const node = parsed && !parsed.errors.length && parsed.contents ? parsed.contents : doc.createNode(value);
  if (note) (node as any).comment = ` ${note}`;
  (vars as any).set(name, node);
  return keepLines(front, doc.toString({ lineWidth: 80 }));
}

/** The front matter without `_vars` entry 'name' (and without `_vars`, if that was its last). */
export function removeVar(front: string, name: string): string {
  if (!front.trim()) return front;
  const doc = parseDocument(front);
  const vars = doc.get("_vars", true);
  if (!isMap(vars) || !vars.has(name)) return front;
  vars.delete(name);
  if (!vars.items.length) doc.delete("_vars");
  const out = keepLines(front, doc.toString({ lineWidth: 80 }));
  return out.trim() === "{}" ? "" : out;
}
