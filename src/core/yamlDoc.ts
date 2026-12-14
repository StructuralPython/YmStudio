/**
 * A ymprint document <-> BlockNote blocks.
 *
 * ymprint's grammar: a key that is not a block is a heading and its value is the
 * section's content; a string is a paragraph; a list is a sequence; `_ul`/`_ol`
 * are lists; any other `_key` is a block whose value the block reads.
 *
 * The editor shows the document flat, the way a word processor does: a section's
 * nesting depth becomes its heading level. Saving rebuilds the nesting from the
 * levels. Front matter (`_doc`, `_vars`, ...) is kept as YAML text beside the
 * blocks, and anything the editor cannot show natively stays a raw YAML block, so
 * a document always saves back to an equivalent one.
 */
import { Document, isMap, isNode, isPair, isScalar, isSeq, parse, parseDocument, Scalar, stringify, visit, YAMLMap, type Node as YNode, type Pair } from "yaml";
import { literal, plainText, toMarkdown, type Inline } from "./inline";
import type { SchemaInfo } from "./schema";

export const FRONT_MATTER = ["_vars", "_doc", "_style", "_tablestyle", "_data", "_export"];
const LIST_KEY = /^_(ul|ol)(_.+)?$/;
/** Paragraphs at the top level, written as `_p`, `_p_2`… */
const TOP_PROSE = /^_p(_\d+)?$/;
/** The editor's key for records that ymprint renders as a table. Never written. */
export const TABLE_KEY = "#table";

export type EditorBlock =
  | { type: "heading"; props: { level: number }; content: Inline[] }
  | { type: "paragraph"; content: Inline[] }
  | { type: "bulletListItem" | "numberedListItem"; content: Inline[]; children: EditorBlock[] }
  | { type: "ym"; props: { key: string; value: string }; /** The editor's block id, when it came from the editor */ id?: string };

export interface EditorDoc {
  /** Lines before the YAML, e.g. the `# yaml-language-server: $schema=...` modeline */
  preamble: string;
  /** Front matter as YAML text ("" if none) */
  front: string;
  blocks: EditorBlock[];
}

const MAX_LEVEL = 6;

function scalarText(v: unknown): string {
  return v == null ? "" : String(v).replace(/\s+$/, "");
}

/**
 * A prose string as ymprint reads it: one paragraph per line. In a `>` block a
 * blank line is one line break in the value, so `>` paragraphs separated by
 * blank lines arrive here as separate lines.
 */
function paragraphs(v: unknown): EditorBlock[] {
  const text = scalarText(v);
  if (!text) return [];
  return text
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ type: "paragraph", content: literal(p) }));
}

function ymBlock(key: string, value: unknown): EditorBlock {
  return { type: "ym", props: { key, value: JSON.stringify(value ?? null) } };
}

/**
 * A `_ul`/`_ol` value, read as ymprint reads it: a string is an item; a nested
 * sequence is a sub-list (of the item before it); a mapping is an item and its
 * sub-list (`- one: [a, b]`). Nothing in a list is a block: ymprint would show
 * `- _info: x` as an item "_info" with "x" under it, and so does the editor.
 */
function listItems(node: YNode | null, ordered: boolean, schema: SchemaInfo): EditorBlock[] {
  const type = ordered ? "numberedListItem" : "bulletListItem";
  const item = (text: unknown, children: EditorBlock[] = []): EditorBlock =>
    ({ type, content: literal(scalarText(text).replace(/\s*\n\s*/g, " ")), children });
  // ymprint also numbers a mapping's values (keys ignored), for older documents.
  if (ordered && isMap(node)) return listItems({ items: node.items.map((p) => p.value) } as any, ordered, schema);
  if (!isSeq(node) && !(node as any)?.items) return [ymBlock(ordered ? "_ol" : "_ul", (node as any)?.toJSON?.() ?? null)];
  const out: EditorBlock[] = [];
  for (const it of (node as any).items as (YNode | null)[]) {
    if (it == null || isScalar(it)) out.push(item(isScalar(it) ? it.value : ""));
    else if (isSeq(it)) {
      const nested = listItems(it, ordered, schema);
      const prev = out[out.length - 1] as any;
      if (prev?.children) prev.children.push(...nested);
      else out.push(item("", nested));
    } else if (isMap(it)) {
      for (const pair of it.items) {
        const key = isScalar(pair.key) ? pair.key.value : pair.key;
        const sub = pair.value as YNode | null;
        const children =
          sub == null || (isScalar(sub) && sub.value == null) ? []
          : isSeq(sub) ? listItems(sub, ordered, schema)
          : listItems({ items: [sub] } as any, ordered, schema);
        out.push(item(key, children));
      }
    }
  }
  return out;
}

/**
 * Records ymprint renders as a table: two or more mappings with the same keys
 * in the same order, none of them a block key.
 */
function isTableData(node: YNode | null | undefined): boolean {
  if (!isSeq(node) || node.items.length < 2 || !node.items.every((i) => isMap(i))) return false;
  const shapes = (node.items as any[]).map((m) => m.items.map((p: any) => String(isScalar(p.key) ? p.key.value : p.key)).join("\u0000"));
  if (shapes.some((k) => k.split("\u0000").some((x: string) => x.startsWith("_")))) return false;
  return new Set(shapes).size === 1;
}

function nodeToBlocks(node: YNode | null | undefined, depth: number, schema: SchemaInfo, front?: Record<string, unknown>): EditorBlock[] {
  if (node == null) return [];
  if (isScalar(node)) return paragraphs(node.value);
  if (isTableData(node)) return [ymBlock(TABLE_KEY, (node as any).toJSON())];
  // A top-level list (as YmStudio 0.1.6 and earlier wrote some documents): its
  // front matter is still front matter.
  if (isSeq(node)) return (node.items as YNode[]).flatMap((n) => nodeToBlocks(n, depth, schema, front));
  if (!isMap(node)) return [];
  const out: EditorBlock[] = [];
  for (const pair of node.items) {
    const key = String(isScalar(pair.key) ? pair.key.value : pair.key);
    const value = pair.value as YNode | null;
    if (front && FRONT_MATTER.includes(key)) {
      front[key] = value ? (value as any).toJSON() : null;
      continue;
    }
    const list = LIST_KEY.exec(key);
    if (list) {
      out.push(...listItems(value, list[1] === "ol", schema));
      continue;
    }
    // Top-level prose is written `_p_N: text` (a document's top level is a mapping).
    if (front && TOP_PROSE.test(key) && isScalar(value) && typeof value.value === "string") {
      out.push(...paragraphs(value.value));
      continue;
    }
    if (key.startsWith("_")) {
      // A known block, or a structural key (_include, _textstyle...) kept as raw YAML.
      out.push(ymBlock(key, value ? (value as any).toJSON() : null));
      continue;
    }
    out.push({ type: "heading", props: { level: Math.min(depth, MAX_LEVEL) }, content: literal(key) });
    out.push(...nodeToBlocks(value, depth + 1, schema));
  }
  return out;
}

export function parseYmDocument(text: string, schema: SchemaInfo): EditorDoc {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && /^\s*(#.*)?$/.test(lines[i])) i++;
  const preamble = lines.slice(0, i).filter((l) => l.trim()).join("\n");
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  const front: Record<string, unknown> = {};
  const blocks = nodeToBlocks(doc.contents as YNode, 1, schema, front);
  return { preamble, front: Object.keys(front).length ? frontText(doc, Object.keys(front)) : "", blocks };
}

/** The top-level pairs of 'doc' (a mapping, or a list of mappings) whose keys are in 'keys'. */
function topPairs(contents: unknown, keys: string[]): Pair[] {
  const maps = isMap(contents) ? [contents] : isSeq(contents) ? contents.items.filter(isMap) : [];
  return maps.flatMap((m) => m.items.filter((p) => keys.includes(keyText(p.key))));
}

/**
 * The front matter as the file has it, comments included: its pairs, copied. The
 * comment lines above the file's first key are its preamble, which is kept apart.
 */
function frontText(doc: Document, keys: string[]): string {
  const first = isMap(doc.contents) ? doc.contents.items[0] : isSeq(doc.contents) && isMap(doc.contents.items[0]) ? doc.contents.items[0].items[0] : undefined;
  const map = new YAMLMap();
  for (const pair of topPairs(doc.contents, keys)) {
    const copy = pair.clone();
    if (pair === first && isNode(copy.key)) { (copy.key as Commented).commentBefore = undefined; (copy.key as Commented).spaceBefore = false; }
    map.items.push(copy);
  }
  const out = new Document();
  out.contents = map as any;
  return out.toString();
}

// --- saving -------------------------------------------------------------------

type Item = unknown;

/** Line width the YAML is wrapped at, unless the caller gives another. */
export const DEFAULT_LINE_WIDTH = 80;

// Paragraphs and list items, as opposed to strings inside a block's value.
const PROSE = new WeakSet<Scalar>();

function prose(text: string): Scalar {
  const s = new Scalar(text);
  PROSE.add(s);
  return s;
}

/** A `{key: value}` entry, not a YAML node such as a prose Scalar. */
function isEntry(it: unknown): it is Record<string, unknown> {
  return !!it && Object.getPrototypeOf(it) === Object.prototype;
}

/**
 * List items as ymprint reads them: an item is a string, and an item with
 * sub-items is the mapping `{item: [sub-items]}`. Sub-items take the list's own
 * kind, as ymprint numbers or bullets them.
 */
function listToYaml(blocks: EditorBlock[]): Item[] {
  const out: Item[] = [];
  for (const b of blocks) {
    const text = b.type === "ym" ? b.props.key : "content" in b ? toMarkdown(b.content) : "";
    const children = "children" in b ? b.children : [];
    if (!children.length) {
      // A block dragged into a list keeps its value, as an item and sub-item.
      out.push(b.type === "ym" ? { [text]: JSON.parse(b.props.value) } : prose(text));
      continue;
    }
    out.push({ [text]: listToYaml(children) });
  }
  return out;
}

/** Which editor block an entry was written from (not enumerable: it isn't YAML). */
const BLOCK_ID = Symbol("blockId");
function tagged<T extends object>(entry: T, id: string | null): T {
  if (id == null) return entry;
  Object.defineProperty(entry, BLOCK_ID, { value: id, enumerable: false });
  return entry;
}
const idOf = (entry: unknown): string | null => (entry && typeof entry === "object" && (entry as any)[BLOCK_ID]) || null;

/** Runs of list items become `{_ul: [...]}` / `{_ol: [...]}`. */
function groupLists(blocks: EditorBlock[]): Item[] {
  const out: Item[] = [];
  let i = 0;
  while (i < blocks.length) {
    const b = blocks[i];
    if (b.type === "bulletListItem" || b.type === "numberedListItem") {
      const run: EditorBlock[] = [];
      while (i < blocks.length && blocks[i].type === b.type) run.push(blocks[i++]);
      out.push({ [b.type === "bulletListItem" ? "_ul" : "_ol"]: listToYaml(run) });
      continue;
    }
    if (b.type === "paragraph") {
      // Consecutive paragraphs are one string, a line each: one `>` block with
      // blank lines between. ymprint renders it as it renders separate items.
      const texts: string[] = [];
      while (i < blocks.length && blocks[i].type === "paragraph") {
        const text = toMarkdown((blocks[i] as { content: Inline[] }).content).trim();
        if (text) texts.push(text);
        i++;
      }
      if (texts.length) out.push(prose(texts.join("\n")));
      continue;
    }
    // Records are a list item of their own; a section holding only them is unwrapped below.
    if (b.type === "ym") out.push(b.props.key === TABLE_KEY ? JSON.parse(b.props.value) : tagged({ [b.props.key]: JSON.parse(b.props.value) }, b.id ?? null));
    i++;
  }
  return out;
}

interface Section {
  level: number;
  items: Item[];
}

function sectionValue(items: Item[]): Item {
  return items.length ? items : null;
}

/**
 * The block keys of the document as ymprint meets them, in order, each with the
 * editor block it was written from (null for a key YmStudio wrote itself, such
 * as a loose paragraph's `_p_2`). ymprint reports a failed block as "the Nth
 * block with key K", which this turns back into the editor block.
 */
export function blockKeyOrder(blocks: EditorBlock[], front: Record<string, unknown> = {}): { id: string | null; key: string }[] {
  const out: { id: string | null; key: string }[] = [];
  blocksToValue(blocks, front, (id, key) => out.push({ id, key }));
  return out;
}

/** The editor block that ymprint's "the Nth block with key K" (N from 1) means, if any. */
export function locateBlock(doc: EditorDoc, key: string, occurrence: number): string | null {
  const front = doc.front.trim() ? (parseDocument(doc.front).toJSON() ?? {}) : {};
  return blockKeyOrder(doc.blocks, front).filter((k) => k.key === key)[occurrence - 1]?.id ?? null;
}

/** Builds the document's YAML value from flat blocks, nesting by heading level. */
export function blocksToValue(
  blocks: EditorBlock[],
  front: Record<string, unknown> = {},
  record?: (id: string | null, key: string) => void,
): Item {
  const root: Section = { level: 0, items: [] };
  const stack: Section[] = [root];
  let pending: EditorBlock[] = [];
  const flush = () => {
    stack[stack.length - 1].items.push(...groupLists(pending));
    pending = [];
  };
  for (const b of blocks) {
    if (b.type !== "heading") {
      pending.push(b);
      continue;
    }
    flush();
    while (stack.length > 1 && stack[stack.length - 1].level >= b.props.level) stack.pop();
    const section: Section = { level: b.props.level, items: [] };
    const title = plainText(b.content) ? toMarkdown(b.content) : "Untitled";
    stack[stack.length - 1].items.push({ [title]: section.items });
    stack.push(section);
  }
  flush();
  // Empty sections are null in YAML (`Heading:`), not [].
  const nullify = (items: Item[]): Item[] =>
    items.map((it) => {
      if (isEntry(it)) {
        const [[k, v]] = Object.entries(it);
        if (Array.isArray(v) && !k.startsWith("_")) {
          const inner = nullify(v);
          // A section of records alone: the records are its value, as written by hand.
          return { [k]: inner.length === 1 && Array.isArray(inner[0]) ? inner[0] : sectionValue(inner) };
        }
      }
      return it;
    });
  const items = nullify(root.items);

  // ymprint reads a document's top level as a mapping only (front matter, blocks
  // and sections by key), so that's what is written. Keys must be unique: a
  // repeated block gets an id (`_hc_2`, as ymprint's `_code_id` keys allow), loose
  // paragraphs become `_p_N`, a repeated heading gets " (2)".
  // A Map keeps key order: a plain object moves integer-like keys ("2024") first.
  const top = new Map<string, unknown>(Object.entries(front));
  const unique = (key: string): string => {
    if (!top.has(key)) return key;
    const code = key.startsWith("_") ? key.match(/^_[A-Za-z0-9]+/)![0] : null;
    for (let n = 2; ; n++) {
      const k = code ? `${code}_${n}` : `${key} (${n})`;
      if (!top.has(k)) return k;
    }
  };
  // Within a section, keys are as written; walk it in order for 'record'.
  const walk = (value: unknown) => {
    if (!Array.isArray(value)) return;
    for (const it of value) {
      if (!isEntry(it)) continue;
      const [[k, v]] = Object.entries(it);
      if (k.startsWith("_")) record!(idOf(it), k);
      else walk(v);
    }
  };
  for (const it of items) {
    if (isEntry(it)) {
      const [[k, v]] = Object.entries(it);
      const key = unique(k);
      top.set(key, v);
      if (record) key.startsWith("_") ? record(idOf(it), key) : walk(v);
    } else if (it instanceof Scalar) {
      // One `_p` per paragraph, so each reads back as one.
      for (const para of String(it.value).split("\n").filter((t) => t.trim())) {
        const key = unique("_p");
        top.set(key, prose(para));
        record?.(null, key);
      }
    } else if (Array.isArray(it)) {
      const key = unique("_table");
      top.set(key, { data: it });
      record?.(null, key);
    } else if (it != null) {
      const key = unique("_p");
      top.set(key, it);
      record?.(null, key);
    }
  }
  return top;
}

/**
 * The column a scalar's text starts at, from its ancestors, as the YAML is laid
 * out here: a sequence under a key is indented 2 and adds "- ".
 */
function indentOf(path: readonly unknown[], key: unknown): number {
  let indent = 0;
  let parent: unknown = null;
  for (const node of path) {
    if (isSeq(node)) indent += (isMap(parent) ? 2 : 0) + 2;
    else if (isMap(node) && parent && !isSeq(parent)) indent += 2;
    if (isSeq(node) || isMap(node)) parent = node;
  }
  const pair = path[path.length - 1] as any;
  if (key === "value" && pair?.key != null) indent += String(isScalar(pair.key) ? pair.key.value : pair.key).length + 2;
  return indent;
}

const CODE_BLOCK = /^_(hc|py|code)(_.+)?$/;

/**
 * Whether a multi-line string inside a block's value is prose (a two-paragraph
 * `_info`), as opposed to code or front matter, which keep their lines with `|`.
 */
function isProseValue(path: readonly unknown[], text: string): boolean {
  const keys = path.filter((n: any) => n && "key" in n && "value" in n).map((n: any) => String(isScalar(n.key) ? n.key.value : n.key));
  const block = [...keys].reverse().find((k) => k.startsWith("_"));
  if (!block || FRONT_MATTER.includes(block) || CODE_BLOCK.test(block)) return false;
  if (keys[keys.length - 1] === "source" || keys[keys.length - 1] === "data") return false;
  // Indented lines are layout, not prose.
  return !/^[ \t]/m.test(text) && !/\n\s*\n/.test(text);
}

/**
 * How each string is written, so a file stays easy to edit by hand:
 *   - code and other text with line breaks: `|`, exactly as typed
 *   - prose that would otherwise be quoted or run past the width: `>` (paragraphs
 *     and list items, whose trailing newline ymprint ignores) or `>-` (inside a
 *     block's value, where a trailing newline would become part of the value)
 *   - anything else: plain. Text that is quoted only because it reads as a
 *     number, boolean or null ("12.01", "yes") stays quoted: it isn't prose.
 */
function styleStrings(body: Document, lineWidth: number) {
  visit(body, {
    Scalar(key, node, path) {
      if (key === "key" || typeof node.value !== "string") return;
      const text = node.value;
      if (text.includes("\n")) {
        if (PROSE.has(node) || isProseValue(path, text)) {
          // Paragraphs a line each: `>` writes a blank line between them.
          node.type = Scalar.BLOCK_FOLDED;
          if (PROSE.has(node)) node.value = text.replace(/\n*$/, "\n");
        } else node.type = Scalar.BLOCK_LITERAL;
        return;
      }
      if (!text || text !== text.trim()) return;
      let readsAs: unknown = text;
      try {
        readsAs = parse(text, { logLevel: "silent" });
      } catch {
        /* not valid as plain YAML: needs quoting, so it's folded below */
      }
      // "12.01", "yes", "null", a date: quoted for their type, not because of their text.
      if (readsAs === null || ["number", "boolean", "bigint"].includes(typeof readsAs) || readsAs instanceof Date) return;
      const quoted = /^["']/.test(stringify(text, { lineWidth: 0 }));
      const tooLong = indentOf(path, key) + text.length > lineWidth;
      if (!quoted && !tooLong) {
        node.type = Scalar.PLAIN;
        return;
      }
      node.type = Scalar.BLOCK_FOLDED;
      if (PROSE.has(node)) node.value = text + "\n";
    },
  });
}

// --- keeping the file's comments and style -------------------------------------

/** A value with trailing whitespace dropped from strings: ymprint ignores it. */
function normalized(v: unknown): unknown {
  if (typeof v === "string") return v.replace(/\s+$/, "");
  if (Array.isArray(v)) return v.map(normalized);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalized(x)]));
  return v;
}
const fingerprint = (n: unknown): string => JSON.stringify(normalized(isNode(n) ? n.toJSON() : n));
const keyText = (k: unknown): string => String(isScalar(k) ? k.value : k);

type Commented = { commentBefore?: string | null; comment?: string | null; spaceBefore?: boolean };
function carry(to: unknown, from: unknown, opts: { before?: boolean } = {}) {
  if (!isNode(to) || !isNode(from)) return;
  const t = to as Commented, f = from as Commented;
  if (opts.before !== false && f.commentBefore && !t.commentBefore) t.commentBefore = f.commentBefore;
  if (f.comment && !t.comment) t.comment = f.comment;
  if (f.spaceBefore) t.spaceBefore = true;
}

/** Matching positions of two lists (longest common subsequence of equal items). */
function alignment(a: string[], b: string[]): [number, number][] {
  const L = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) { out.push([i, j]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return out;
}

/**
 * The node to write: 'old' itself (cloned) where the content is unchanged, so its
 * comments, quoting and layout stay as the file had them; otherwise 'fresh', with
 * the comments of the old node it replaces, and its parts merged the same way.
 */
function merge(fresh: unknown, old: unknown, root = false): unknown {
  if (!isNode(fresh) || !isNode(old)) return fresh;
  if (!root && fingerprint(fresh) === fingerprint(old)) return old.clone();
  carry(fresh, old);
  if (isMap(fresh) && isMap(old)) {
    const olds = new Map(old.items.map((p) => [keyText(p.key), p]));
    const first = old.items[0];
    for (const pair of fresh.items) {
      const was = olds.get(keyText(pair.key));
      if (!was || !isPair(was)) continue;
      if (!isNode(pair.key)) pair.key = new Scalar(pair.key);
      // The comment lines above the document's first key are its preamble, written apart.
      carry(pair.key, was.key, { before: !(root && was === first) });
      pair.value = merge(pair.value, was.value) as any;
    }
  } else if (isSeq(fresh) && isSeq(old)) {
    const a = fresh.items.map(fingerprint), b = old.items.map(fingerprint);
    const pairs = [...alignment(a, b), [a.length, b.length] as [number, number]];
    let i = 0, j = 0;
    for (const [mi, mj] of pairs) {
      // Between equal items, changed ones are paired by position.
      for (let k = 0; k < Math.min(mi - i, mj - j); k++) fresh.items[i + k] = merge(fresh.items[i + k], old.items[j + k]) as any;
      if (mi < a.length) fresh.items[mi] = merge(fresh.items[mi], old.items[mj]) as any;
      i = mi + 1; j = mj + 1;
    }
  }
  return fresh;
}

/** Brings the original file's comments and unchanged parts into the new document. */
function keepFormatting(body: Document, original: string) {
  const old = parseDocument(original);
  if (old.errors.length || !isNode(old.contents)) return;
  // Anchors and aliases point across the tree; merging around them could change values.
  let aliased = false;
  visit(old, { Alias: () => { aliased = true; return visit.BREAK; } });
  if (aliased || /(^|[\s[{,])&[^\s]/m.test(original)) return;
  const before = fingerprint(body.contents);
  const fresh = (body.contents as YNode).clone() as any; // merge() edits in place
  body.contents = merge(body.contents, old.contents, true) as any;
  // Never at the cost of a value: if anything reads differently, write it without.
  if (fingerprint(body.contents) !== before) {
    body.contents = fresh;
    return;
  }
  // The file's last comment lines: on the top-level collection they follow it directly,
  // as written; on the document they would get a blank line first.
  if (old.comment) {
    if (isNode(body.contents) && !isScalar(body.contents)) (body.contents as Commented).comment = old.comment;
    else body.comment = old.comment;
  }
}

/**
 * The front matter as the Front matter tab has it: its comments and layout win
 * over the file's, so a comment written or changed there is saved.
 */
function keepFrontFormatting(body: Document, front: string) {
  const fd = parseDocument(front);
  if (fd.errors.length || !isMap(fd.contents)) return;
  const written = new Map(fd.contents.items.map((p) => [keyText(p.key), p]));
  const before = fingerprint(body.contents);
  const fresh = (body.contents as YNode).clone() as any;
  const first = isMap(body.contents) ? body.contents.items[0] : undefined;
  for (const pair of topPairs(body.contents, [...written.keys()])) {
    const was = written.get(keyText(pair.key))!;
    if (fingerprint(pair.value) !== fingerprint(was.value)) continue;
    pair.value = isNode(was.value) ? was.value.clone() : was.value;
    if (!isNode(pair.key)) pair.key = new Scalar(pair.key);
    const k = pair.key as Commented, w = (isNode(was.key) ? was.key : {}) as Commented;
    // Above the file's first key is its preamble, written apart.
    if (pair !== first) { k.commentBefore = w.commentBefore ?? undefined; }
    k.comment = w.comment ?? undefined;
  }
  if (fingerprint(body.contents) !== before) body.contents = fresh;
}

export function serializeYmDocument(doc: EditorDoc, opts: { lineWidth?: number; original?: string } = {}): string {
  const lineWidth = opts.lineWidth ?? DEFAULT_LINE_WIDTH;
  const front = doc.front.trim() ? (parseDocument(doc.front).toJSON() ?? {}) : {};
  const value = blocksToValue(doc.blocks, front);
  const body = new Document(value);
  styleStrings(body, lineWidth);
  if (opts.original) keepFormatting(body, opts.original);
  if (doc.front.trim()) keepFrontFormatting(body, doc.front);
  const text = body.toString({ lineWidth, minContentWidth: 20 });
  return (doc.preamble ? doc.preamble + "\n" : "") + text;
}
