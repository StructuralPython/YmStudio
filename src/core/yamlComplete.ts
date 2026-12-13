/**
 * Schema-aware completion for a YAML code field (`_beam`'s `beam`): what keys
 * or values fit where the cursor is. Pure, so it is tested without an editor.
 *
 * The cursor's place in the YAML is read from indentation (the text is often
 * half-typed and won't parse), then the field's JSON schema is walked along
 * that path. ymprint's schemas branch a lot (`if $var then true else …`,
 * `if {type: array} then … else …`, anyOf): every branch that could apply is
 * kept, and their keys and values are pooled.
 */
type Json = Record<string, any>;

export type PathSeg = string | number;

export interface Suggestion {
  label: string;
  /** What to insert in place of the typed word. */
  apply: string;
  /** A short type, shown beside the label. */
  detail: string;
  description: string;
  kind: "key" | "value";
}

export interface CompletionResult {
  /** Offset in the text where the replaced word starts. */
  from: number;
  options: Suggestion[];
}

const VAR_HINT = "$variable reference";

function isVarIf(cond: Json | undefined): boolean {
  return Boolean(cond && cond.type === "string" && String(cond.description ?? "").includes(VAR_HINT));
}

function types(s: Json): string[] {
  const t = s.type;
  return Array.isArray(t) ? t : t ? [t] : [];
}

/** Every concrete schema `s` may stand for, with `$ref`s followed. */
export function branches(s: Json | boolean | undefined, defs: Json = {}, depth = 0): Json[] {
  if (!s || s === true || typeof s !== "object" || depth > 12) return [];
  if (typeof s.$ref === "string") {
    const target = defs[s.$ref.split("/").pop()!];
    const { $ref: _, ...rest } = s;
    return branches({ ...target, ...rest }, defs, depth + 1);
  }
  const out: Json[] = [];
  const { if: cond, then: yes, else: no, anyOf, oneOf, allOf, ...own } = s;
  if (Object.keys(own).some((k) => k !== "description" && k !== "title" && k !== "default")) out.push(own);
  if (cond !== undefined) {
    if (!isVarIf(cond)) out.push(...branches(yes, defs, depth + 1));
    out.push(...branches(no, defs, depth + 1));
  }
  for (const list of [anyOf, oneOf, allOf]) if (Array.isArray(list)) for (const b of list) out.push(...branches(b, defs, depth + 1));
  // A branch with no description of its own takes its parent's.
  return out.map((b) => (b.description || !s.description ? b : { ...b, description: s.description }));
}

/** The schemas a value at `path` (below `root`) may have. */
export function schemasAt(root: Json, path: PathSeg[], defs: Json = {}): Json[] {
  let here: Json[] = [root];
  for (const seg of path) {
    const next: Json[] = [];
    for (const s of here.flatMap((h) => branches(h, defs))) {
      if (typeof seg === "number") {
        if (Array.isArray(s.prefixItems) && s.prefixItems[seg]) next.push(s.prefixItems[seg]);
        else if (s.items && typeof s.items === "object") next.push(s.items);
      } else if (s.properties?.[seg] !== undefined) next.push(s.properties[seg]);
      else if (s.additionalProperties && typeof s.additionalProperties === "object") next.push(s.additionalProperties);
    }
    here = next;
  }
  return here;
}

/** A word for the kind of value, e.g. "list", "mapping", "pin | roller | …". */
function describeType(options: Json[], defs: Json): string {
  const bs = options.flatMap((o) => branches(o, defs));
  const kinds = new Set<string>();
  for (const b of bs) {
    if (b.properties || types(b).includes("object") || b.additionalProperties) kinds.add("mapping");
    if (types(b).includes("array") || b.items || b.prefixItems) kinds.add("list");
    if (Array.isArray(b.enum)) kinds.add("choice");
    for (const t of types(b)) if (t === "number" || t === "integer") kinds.add("number");
    if (types(b).includes("string") && !Array.isArray(b.enum)) kinds.add("text");
    if (types(b).includes("boolean")) kinds.add("yes/no");
  }
  kinds.delete("null");
  return [...kinds].join(" or ");
}

function descriptionOf(options: Json[], defs: Json): string {
  for (const o of options) if (o && typeof o === "object" && o.description) return String(o.description);
  for (const b of options.flatMap((o) => branches(o, defs))) if (b.description) return String(b.description);
  return "";
}

/** How a chosen key is written: a list or mapping value opens on the next line. */
function keyInsert(key: string, value: Json, defs: Json, indent: string, unit: string): string {
  const bs = branches(value, defs);
  const scalar = bs.some((b) => Array.isArray(b.enum) || types(b).some((t) => ["string", "number", "integer", "boolean"].includes(t)));
  if (scalar || !bs.length) return `${key}: `;
  // A list that may hold mappings opens as a block list; a list of numbers stays on the line: [4 m, 6 m].
  const holdsMappings = (b: Json) => b.items && branches(b.items, defs).some((i) => i.properties || i.additionalProperties || types(i).includes("object"));
  if (bs.some(holdsMappings)) return `${key}:\n${indent}${unit}- `;
  if (bs.some((b) => b.properties || b.additionalProperties)) return `${key}:\n${indent}${unit}`;
  return `${key}: `;
}

const LINE = /^(\s*)((?:-[ \t]+)*)(.*)$/;
const KEY = /^([^\s:#'"[\]{}][^:#]*?|"[^"]*"|'[^']*'):(?:\s|$)/;

function unquote(k: string): string {
  return /^["']/.test(k) ? k.slice(1, -1) : k.trim();
}

interface LineShape {
  /** Columns of each `- ` on the line. */
  dashes: number[];
  /** The column of the line's key (after any dashes), or -1. */
  keyCol: number;
  key?: string;
  /** Text after `key:` */
  after?: string;
}

function shape(line: string): LineShape | null {
  if (!line.trim() || line.trim().startsWith("#")) return null;
  const m = LINE.exec(line)!;
  const dashes: number[] = [];
  let col = m[1].length;
  for (const d of m[2].match(/-[ \t]+/g) ?? []) {
    dashes.push(col);
    col += d.length;
  }
  const k = KEY.exec(m[3]);
  return k ? { dashes, keyCol: col, key: unquote(k[1]), after: m[3].slice(k[0].length) } : { dashes, keyCol: -1 };
}

/** The path of the mapping or list that holds something at `col` on line `lineNo`. */
export function parentPath(lines: string[], lineNo: number, col: number): PathSeg[] {
  const path: PathSeg[] = [];
  let limit = col;
  for (let i = lineNo - 1; i >= 0 && limit > 0; i--) {
    const s = shape(lines[i]);
    if (!s) continue;
    // Block-scalar text (`key: |`) is skipped: only lines that start with a key or dash count.
    if (s.keyCol < 0 && !s.dashes.length) continue;
    if (s.key !== undefined && s.keyCol < limit) {
      path.unshift(s.key);
      limit = s.keyCol;
    }
    for (let d = s.dashes.length - 1; d >= 0; d--) {
      if (s.dashes[d] < limit) {
        path.unshift(0);
        limit = s.dashes[d];
      }
    }
  }
  return path;
}

/** The keys already written in the mapping that holds the line at `col`. */
function siblingKeys(lines: string[], lineNo: number, col: number): Set<string> {
  const keys = new Set<string>();
  const scan = (from: number, step: number) => {
    for (let i = from; i >= 0 && i < lines.length; i += step) {
      const s = shape(lines[i]);
      if (!s) continue;
      const start = s.dashes.length ? s.dashes[0] : s.keyCol;
      if (s.keyCol === col && s.key !== undefined) {
        keys.add(s.key);
        if (s.dashes.length && s.dashes.at(-1)! + 2 <= col) {
          // `- key:` starts a new list item: its siblings are below it, not above.
          if (step < 0) return;
        }
        continue;
      }
      if (start >= 0 && start < col) return;
      if (s.keyCol >= 0 && s.keyCol < col) return;
    }
  };
  scan(lineNo - 1, -1);
  scan(lineNo + 1, 1);
  return keys;
}

/**
 * What fits at `offset` in `text`, a YAML value whose schema is `root`.
 * Null when nothing does (inside a block scalar, a comment, a flow value…).
 */
export function complete(text: string, offset: number, root: Json, defs: Json = {}, unit = "    ", underscored = false): CompletionResult | null {
  const before = text.slice(0, offset);
  const lineStart = before.lastIndexOf("\n") + 1;
  const lineNo = before.slice(0, lineStart).split("\n").length - 1;
  const lines = text.split("\n");
  const head = before.slice(lineStart);
  if (head.includes("#")) return null;

  const m = /^(\s*)((?:-[ \t]+)*)(.*)$/.exec(head)!;
  let col = m[1].length;
  const dashCols: number[] = [];
  for (const d of m[2].match(/-[ \t]+/g) ?? []) {
    dashCols.push(col);
    col += d.length;
  }
  const rest = m[3];
  const outer = parentPath(lines, lineNo, dashCols.length ? dashCols[0] : col);
  const path: PathSeg[] = [...outer, ...dashCols.map(() => 0)];

  // A value: `key: wor|`
  const kv = /^([^\s:#'"[\]{}][^:#]*?|"[^"]*"|'[^']*'):[ \t]+([^\s,[\]{}]*)$/.exec(rest);
  if (kv) {
    const key = unquote(kv[1]);
    const word = kv[2].replace(/^["']/, "");
    const target = schemasAt(root, [...path, key], defs);
    return { from: offset - word.length, options: valueOptions(target, defs).filter((o) => o.label.startsWith(word) || !word) };
  }
  // A key: `wor|` (or a list item's value: `- wor|`)
  if (/^[\w$]*$/.test(rest)) {
    const word = rest;
    const indent = " ".repeat(col);
    const here = schemasAt(root, path, defs);
    const taken = siblingKeys(lines, lineNo, col);
    const seen = new Set<string>();
    const options: Suggestion[] = [];
    for (const b of here.flatMap((s) => branches(s, defs))) {
      for (const [key, value] of Object.entries<Json>(b.properties ?? {})) {
        if (seen.has(key) || taken.has(key) || value?.deprecated || (key.startsWith("_") && !underscored)) continue;
        // An alias ("Another name for node_labels") only doubles the list.
        if (/^another name for /i.test(String(value?.description ?? ""))) continue;
        seen.add(key);
        options.push({
          label: key,
          apply: keyInsert(key, value, defs, indent, unit),
          detail: describeType([value], defs),
          description: descriptionOf([value], defs),
          kind: "key",
        });
      }
      // `{node: support}`: the key is free, but its value may be a choice; so may a key with propertyNames.
      const names = b.propertyNames?.enum;
      if (Array.isArray(names)) {
        for (const key of names.map(String)) {
          if (seen.has(key) || taken.has(key)) continue;
          seen.add(key);
          options.push({ label: key, apply: `${key}: `, detail: describeType([b.additionalProperties ?? {}], defs), description: descriptionOf([b], defs), kind: "key" });
        }
      }
    }
    // A list item's scalar value (`- shear`)
    if (dashCols.length) for (const v of valueOptions(here, defs)) if (!seen.has(v.label)) options.push(v);
    const fit = options.filter((o) => o.label.toLowerCase().startsWith(word.toLowerCase()));
    return fit.length ? { from: offset - word.length, options: fit } : null;
  }
  return null;
}

function valueOptions(target: Json[], defs: Json): Suggestion[] {
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  const add = (label: string, description: string) => {
    if (seen.has(label)) return;
    seen.add(label);
    out.push({ label, apply: label, detail: "choice", description, kind: "value" });
  };
  for (const b of target.flatMap((s) => branches(s, defs))) {
    if (Array.isArray(b.enum)) for (const v of b.enum) add(v === null ? "null" : String(v), String(b.description ?? ""));
    if (types(b).includes("boolean")) for (const v of ["true", "false"]) add(v, String(b.description ?? ""));
  }
  return out.filter((o) => o.label !== "null");
}
