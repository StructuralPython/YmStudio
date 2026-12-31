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
import { YAMLSeq, Document, isAlias, isMap, isNode, isPair, isScalar, isSeq, parse, parseDocument, Scalar, stringify, visit, YAMLMap, type Node as YNode, type Pair } from "yaml";
import { literal, plainText, toMarkdown, type Inline } from "./inline";
import type { SchemaInfo } from "./schema";
import { keepLines } from "./frontVars";

export const FRONT_MATTER = ["_vars", "_doc", "_style", "_tablestyle", "_data", "_export", "_choices", "_choices_labels"];
const LIST_KEY = /^_(ul|ol)(_.+)?$/;
/** Paragraphs at the top level, written as `_p`, `_p_2`… */
const TOP_PROSE = /^_p(_\d+)?$/;
/** The editor's key for records that ymprint renders as a table. Never written. */
export const TABLE_KEY = "#table";

export type EditorBlock =
  | { type: "heading"; props: { level: number }; content: Inline[] }
  | { type: "paragraph"; content: Inline[] }
  | { type: "bulletListItem" | "numberedListItem"; content: Inline[]; children: EditorBlock[] }
  | {
      type: "ym";
      props: { key: string; value: string };
      /** The editor's block id, when it came from the editor */ id?: string;
      /** A `_conditional`'s two clauses (its value then holds only the condition) */ children?: EditorBlock[];
    }
  | { type: "ymClause"; props: { branch: Branch; shape?: BranchShape }; children: EditorBlock[] };

/** A `_conditional`'s branches: shown when the condition holds, and when it doesn't. */
export type Branch = "content" | "else";
/** How a branch was written, so it is saved the same way: a string, a list or a mapping. */
export type BranchShape = "text" | "list" | "map";

/** `_conditional`, `_conditional_<id>`: content on a condition, edited as a card with two clauses. */
export const CONDITIONAL_KEY = /^_conditional(_.+)?$/;
const CONDITIONAL_KEYS = ["condition", "content", "else"];

export interface EditorDoc {
  /** Lines before the YAML, e.g. the `# yaml-language-server: $schema=...` modeline */
  preamble: string;
  /** Front matter as YAML text ("" if none) */
  front: string;
  blocks: EditorBlock[];
  /**
   * A partial whose content is under `_content` (front matter, then content with no
   * heading of its own): edited as the content, written back under `_content`.
   */
  contentKey?: boolean;
}

const MAX_LEVEL = 6;
/** Where a partial with front matter keeps content that has no heading of its own. */
const CONTENT_KEY = "_content";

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

function nodeToBlocks(node: YNode | null | undefined, depth: number, schema: SchemaInfo, front?: Record<string, unknown>, frontOnly = false): EditorBlock[] {
  if (node == null) return [];
  if (frontOnly) {
    // Only collect the front matter (a partial's content is read on its own).
    if (isMap(node) && front) for (const pair of node.items) {
      const key = keyText(pair.key);
      if (FRONT_MATTER.includes(key)) front[key] = pair.value ? (pair.value as any).toJSON() : null;
    }
    return [];
  }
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
    const conditional = CONDITIONAL_KEY.test(key) ? conditionalBlock(key, value, depth, schema) : null;
    if (conditional) {
      out.push(conditional);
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

/**
 * A `_conditional` as a card holding its two clauses, each with its branch's
 * blocks at the conditional's own depth (a heading in a branch has the level it
 * would have in place). Null when the value isn't one a card can show (a key
 * that isn't condition/content/else, a condition that isn't text or true/false):
 * it then stays a YAML card.
 */
function conditionalBlock(key: string, value: YNode | null, depth: number, schema: SchemaInfo): EditorBlock | null {
  if (!isMap(value)) return null;
  const pairs = new Map(value.items.map((p) => [keyText(p.key), p.value as YNode | null]));
  if ([...pairs.keys()].some((k) => !CONDITIONAL_KEYS.includes(k)) || !pairs.has("condition") || !pairs.has("content")) return null;
  const condition = pairs.get("condition");
  const c = isScalar(condition) ? condition.value : undefined;
  if (typeof c !== "string" && typeof c !== "boolean") return null;
  const clause = (branch: Branch): EditorBlock => {
    const node = pairs.get(branch) ?? null;
    const shape: BranchShape = isMap(node) ? "map" : isScalar(node) && node.value != null ? "text" : "list";
    return { type: "ymClause", props: { branch, shape }, children: nodeToBlocks(node, depth, schema) };
  };
  return { type: "ym", props: { key, value: JSON.stringify({ condition: c }) }, children: [clause("content"), clause("else")] };
}

export function parseYmDocument(text: string, schema: SchemaInfo): EditorDoc {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && /^\s*(#.*)?$/.test(lines[i])) i++;
  // Comment lines above the first key, with the blank lines after them as written.
  let k = 0;
  while (k < i && !lines[k].trim()) k++;
  const preamble = k < i ? lines.slice(k, i).join("\n") : "";
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  const front: Record<string, unknown> = {};
  const content = contentOnly(doc.contents);
  if (content !== undefined) {
    // A partial: front matter, and its content under `_content`.
    nodeToBlocks(doc.contents as YNode, 1, schema, front, true);
    const blocks = nodeToBlocks(content as YNode, 1, schema);
    return { preamble, front: Object.keys(front).length ? frontText(doc, Object.keys(front), text) : "", blocks, contentKey: true };
  }
  const blocks = nodeToBlocks(doc.contents as YNode, 1, schema, front);
  return { preamble, front: Object.keys(front).length ? frontText(doc, Object.keys(front), text) : "", blocks };
}

/** `_content`'s value, when it is a mapping's only key besides front matter (a partial's form); else undefined. */
function contentOnly(contents: unknown): unknown {
  if (!isMap(contents)) return undefined;
  const keys = contents.items.map((p) => keyText(p.key));
  const rest = keys.filter((k) => !FRONT_MATTER.includes(k));
  if (rest.length !== 1 || rest[0] !== CONTENT_KEY) return undefined;
  const value = contents.items.find((p) => keyText(p.key) === CONTENT_KEY)!.value;
  return isSeq(value) || isMap(value) || isScalar(value) ? value : undefined;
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
function frontText(doc: Document, keys: string[], source?: string): string {
  // As written in the file, where its front matter keys are one run at the top.
  const all = source && isMap(doc.contents) ? partsOf(doc.contents, doc, true) : null;
  if (all && source) {
    const n = all.findIndex((u) => !keys.includes(u.key ?? ""));
    const run = n < 0 ? all : all.slice(0, n);
    if (run.length === keys.length) {
      const text = source.slice(run[0].start, run[run.length - 1].end);
      const back = parseDocument(text);
      if (!back.errors.length) return text.endsWith("\n") ? text : text + "\n";
    }
  }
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
    const children = b.type !== "ym" && "children" in b ? b.children : [];
    if (!children.length) {
      // A block dragged into a list keeps its value, as an item and sub-item.
      const value = b.type === "ym" && b.children?.length && CONDITIONAL_KEY.test(b.props.key) ? conditionalValue(b) : b.type === "ym" ? JSON.parse(b.props.value) : null;
      out.push(b.type === "ym" ? { [text]: value } : prose(text));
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
    if (b.type === "ym" && b.children?.length && CONDITIONAL_KEY.test(b.props.key)) out.push(tagged({ [b.props.key]: conditionalValue(b) }, b.id ?? null));
    else if (b.type === "ym") out.push(b.props.key === TABLE_KEY ? JSON.parse(b.props.value) : tagged({ [b.props.key]: JSON.parse(b.props.value) }, b.id ?? null));
    // A clause outside its card (it shouldn't be): its blocks, in place.
    else if (b.type === "ymClause") out.push(...groupLists(b.children));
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

/** The items of flat 'blocks', nested by heading level: a section is `{title: items}`, an empty one `{title: null}`. */
function nestBlocks(blocks: EditorBlock[]): Item[] {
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
  return nullify(root.items);
}

/** The items a branch's value was built from (with their editor blocks), on a branch written as a mapping. */
const BRANCH_ITEMS = Symbol("branchItems");

/** A `_conditional`'s value from its card: the condition, and each clause's blocks as its branch. */
function conditionalValue(b: Extract<EditorBlock, { type: "ym" }>): Record<string, unknown> {
  let condition: unknown = "";
  try {
    condition = (JSON.parse(b.props.value) ?? {}).condition ?? "";
  } catch {
    /* an unreadable value: an empty condition, which ymprint reports */
  }
  const out: Record<string, unknown> = { condition };
  for (const branch of ["content", "else"] as Branch[]) {
    const clause = b.children!.find((c) => c.type === "ymClause" && c.props.branch === branch) as Extract<EditorBlock, { type: "ymClause" }> | undefined;
    const value = branchValue(clause?.children ?? [], clause?.props.shape ?? "list");
    if (branch === "content" || value != null) out[branch] = value;
  }
  return out;
}

/**
 * A branch's YAML value from its blocks, in the shape it was written in where it
 * still fits: one paragraph as a string, blocks and sections with distinct keys
 * as a mapping, else a list. Nothing is null.
 */
function branchValue(blocks: EditorBlock[], shape: BranchShape): unknown {
  const items = nestBlocks(blocks);
  if (!items.length) return null;
  if (items.length === 1 && items[0] instanceof Scalar && shape !== "map") return shape === "text" ? items[0] : items;
  if (shape === "map" && items.every(isEntry)) {
    const keys = items.map((it) => Object.keys(it as object)[0]);
    if (new Set(keys).size === keys.length) {
      const map = new Map(items.map((it) => Object.entries(it as object)[0]));
      Object.defineProperty(map, BRANCH_ITEMS, { value: items, enumerable: false });
      return map;
    }
  }
  return items;
}

/** Builds the document's YAML value from flat blocks, nesting by heading level. */
export function blocksToValue(
  blocks: EditorBlock[],
  front: Record<string, unknown> = {},
  record?: (id: string | null, key: string) => void,
): Item {
  const items = nestBlocks(blocks);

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
  // Within a section, keys are as written; walk it in order for 'record'. A
  // `_conditional` counts, then the blocks of both its branches (ymprint counts
  // the blocks of the branch it doesn't build too).
  const visit = (id: string | null, k: string, v: unknown) => {
    if (!k.startsWith("_")) return walk(v);
    record!(id, k);
    if (CONDITIONAL_KEY.test(k) && v && typeof v === "object" && !Array.isArray(v)) {
      walk((v as any).content);
      walk((v as any).else);
    }
  };
  const walk = (value: unknown) => {
    if (value instanceof Map) value = (value as any)[BRANCH_ITEMS] ?? [...value].map(([k, v]) => ({ [k]: v }));
    if (!Array.isArray(value)) return;
    for (const it of value) {
      if (!isEntry(it)) continue;
      const [[k, v]] = Object.entries(it);
      visit(idOf(it), k, v);
    }
  };
  for (const it of items) {
    if (isEntry(it)) {
      const [[k, v]] = Object.entries(it);
      const key = unique(k);
      top.set(key, v);
      if (record) visit(idOf(it), key, v);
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

/** A value with whitespace at line ends dropped from strings: ymprint ignores it. */
function normalized(v: unknown): unknown {
  if (typeof v === "string") return v.replace(/[ \t]+$/gm, "").replace(/\s+$/, "");
  if (Array.isArray(v)) return v.map(normalized);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalized(x)]));
  return v;
}
/** A node's value, with aliases read through 'doc' (the document the node is in). */
function plain(n: unknown, doc?: Document): unknown {
  if (isAlias(n)) {
    const to = doc ? n.resolve(doc) : undefined;
    return to ? plain(to, doc) : { "*": n.source };
  }
  if (isScalar(n)) return n.value;
  if (isMap(n)) return Object.fromEntries(n.items.map((p) => [keyText(p.key), plain(p.value, doc)]));
  if (isSeq(n)) return n.items.map((x) => plain(x, doc));
  return isNode(n) ? n.toJSON() : n;
}
const fingerprint = (n: unknown, doc?: Document): string => JSON.stringify(normalized(plain(n, doc)));
/** The whole document's value, or null when it can't be read (an alias with no anchor). */
function docValue(d: Document): string | null {
  try { d.toString(); return JSON.stringify(normalized(d.toJSON())); } catch { return null; }
}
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
function merge(fresh: unknown, old: unknown, oldDoc: Document, root = false): unknown {
  if (!isNode(fresh) || !isNode(old)) return fresh;
  if (!root && fingerprint(fresh) === fingerprint(old, oldDoc)) return old.clone();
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
      pair.value = merge(pair.value, was.value, oldDoc) as any;
    }
  } else if (isSeq(fresh) && isSeq(old)) {
    const a = fresh.items.map((x) => fingerprint(x)), b = old.items.map((x) => fingerprint(x, oldDoc));
    const pairs = [...alignment(a, b), [a.length, b.length] as [number, number]];
    let i = 0, j = 0;
    for (const [mi, mj] of pairs) {
      // Between equal items, changed ones are paired by position.
      for (let k = 0; k < Math.min(mi - i, mj - j); k++) fresh.items[i + k] = merge(fresh.items[i + k], old.items[j + k], oldDoc) as any;
      if (mi < a.length) fresh.items[mi] = merge(fresh.items[mi], old.items[mj], oldDoc) as any;
      i = mi + 1; j = mj + 1;
    }
  }
  return fresh;
}

/** Brings the original file's comments and unchanged parts into the new document. */
function keepFormatting(body: Document, original: string) {
  const old = parseDocument(original);
  if (old.errors.length || !isNode(old.contents)) return;
  const before = docValue(body);
  const fresh = (body.contents as YNode).clone() as any; // merge() edits in place
  body.contents = merge(body.contents, old.contents, old, true) as any;
  // Never at the cost of a value: if anything reads differently (an alias whose
  // anchor was deleted, say), write it without.
  if (docValue(body) !== before) {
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
  const before = docValue(body);
  const fresh = (body.contents as YNode).clone() as any;
  const first = isMap(body.contents) ? body.contents.items[0] : undefined;
  for (const pair of topPairs(body.contents, [...written.keys()])) {
    const was = written.get(keyText(pair.key))!;
    if (fingerprint(pair.value, body) !== fingerprint(was.value, fd)) continue;
    pair.value = isNode(was.value) ? was.value.clone() : was.value;
    if (!isNode(pair.key)) pair.key = new Scalar(pair.key);
    const k = pair.key as Commented, w = (isNode(was.key) ? was.key : {}) as Commented;
    // Above the file's first key is its preamble, written apart.
    if (pair !== first) { k.commentBefore = w.commentBefore ?? undefined; }
    k.comment = w.comment ?? undefined;
  }
  if (docValue(body) !== before) body.contents = fresh;
}

/** Every comment in a node, in order: a part is unchanged only if these are too. */
function commentsOf(n: unknown, out: string[] = []): string[] {
  if (isPair(n)) { commentsOf(n.key, out); commentsOf(n.value, out); return out; }
  if (!isNode(n)) return out;
  const c = n as Commented;
  out.push(c.commentBefore ?? "", c.comment ?? "");
  if (isMap(n) || isSeq(n)) for (const x of n.items) commentsOf(x, out);
  return out;
}

const proseLines = (v: unknown) => String(v).split("\n").map((l) => l.trim()).filter(Boolean);

/**
 * Paragraphs in a row are saved as one string, a line each, and a list item with
 * sub-items as `- Item:` over them. Where the file had the paragraphs as separate
 * items (the same lines), or `- Item` then `- - sub`, they stay as the file has them.
 */
function regroup(fresh: unknown, old: unknown) {
  if (isMap(fresh) && isMap(old)) {
    const olds = new Map(old.items.map((p) => [keyText(p.key), p.value]));
    for (const p of fresh.items) {
      if (!olds.has(keyText(p.key))) continue;
      const was = olds.get(keyText(p.key));
      // `{layout: hero}` or `[1, 2]` in the file: a changed value is written the same way.
      if ((isMap(was) && isMap(p.value)) || (isSeq(was) && isSeq(p.value))) {
        if ((was as YAMLMap).flow) (p.value as YAMLMap).flow = true;
      }
      // `Heading: text`, one paragraph-string as the whole value, as the file has it.
      const only = isSeq(p.value) && p.value.items.length === 1 ? p.value.items[0] : null;
      if (isScalar(only) && PROSE.has(only) && isScalar(was) && typeof was.value === "string"
          && proseLines(was.value).join("\n") === proseLines(only.value).join("\n")) {
        p.value = prose(String(was.value)) as any;
        continue;
      }
      // `Heading:` over a single block (`_ul:`, a sub-heading), not a one-item list.
      if (isMap(only) && isMap(was)) {
        regroup(only, was);
        if (fingerprint(only) === fingerprint(was)) { p.value = only as any; continue; }
      }
      regroup(p.value, was);
    }
    return;
  }
  if (!isSeq(fresh) || !isSeq(old)) return;
  // What each of the file's items reads as, if it is paragraphs: a string, or a bare
  // list of strings (ymprint renders those as paragraphs too).
  const texts = old.items.map((x) =>
    isScalar(x) && typeof x.value === "string" ? proseLines(x.value)
    : isSeq(x) && x.items.length && x.items.every((y) => isScalar(y) && typeof y.value === "string") ? x.items.flatMap((y) => proseLines((y as Scalar).value))
    : null);
  const firstKey = (x: unknown) => (isMap(x) && x.items.length ? keyText(x.items[0].key) : null);
  const subsAfter = new Map<string, unknown>();
  old.items.forEach((o, i) => {
    if (isScalar(o) && isSeq(old.items[i + 1])) subsAfter.set(String(o.value), old.items[i + 1]);
  });
  // Sub-headings in a row, one list item each, that the file has in one item.
  const merged: unknown[] = [];
  for (let i = 0; i < fresh.items.length; i++) {
    const x = fresh.items[i];
    const k = firstKey(x);
    const host = k === null ? undefined : old.items.find((o) => isMap(o) && o.items.length > 1 && firstKey(o) === k) as YAMLMap | undefined;
    // `- Heading:` with blocks beside it as keys of the same item (`_img:` under it,
    // at its column): the editor has them as the heading's last blocks.
    if (host && isMap(x) && x.items.length === 1 && (isSeq(x.items[0].value) || x.items[0].value == null)) {
      const rest = host.items.slice(1).map((q) => keyText(q.key));
      const own = isSeq(x.items[0].value) ? x.items[0].value.items : [];
      const tail = own.slice(own.length - rest.length);
      if (tail.length === rest.length && tail.every((y, n) => isMap(y) && y.items.length === 1 && keyText(y.items[0].key) === rest[n])) {
        const head = own.slice(0, own.length - rest.length);
        const m = new YAMLMap();
        const first = x.items[0];
        first.value = (head.length ? Object.assign(x.items[0].value as YAMLSeq, { items: head }) : new Scalar(null)) as any;
        m.items.push(first, ...tail.map((y) => (y as YAMLMap).items[0]));
        merged.push(m);
        continue;
      }
    }
    if (host && isMap(x) && x.items.length === 1) {
      const keys = host.items.map((q) => keyText(q.key));
      const run = fresh.items.slice(i, i + keys.length);
      if (run.length === keys.length && run.every((y, n) => isMap(y) && y.items.length === 1 && firstKey(y) === keys[n])) {
        const m = new YAMLMap();
        for (const y of run) m.items.push((y as YAMLMap).items[0]);
        merged.push(m);
        i += keys.length - 1;
        continue;
      }
    }
    merged.push(x);
  }
  fresh.items = merged as any;
  const items: unknown[] = [];
  for (const x of fresh.items) {
    if (isMap(x) && x.items.length === 1 && isSeq(x.items[0].value) && subsAfter.has(keyText(x.items[0].key))) {
      const k = keyText(x.items[0].key), subs = x.items[0].value;
      regroup(subs, subsAfter.get(k));
      items.push(isScalar(x.items[0].key) ? x.items[0].key : new Scalar(k), subs);
      continue;
    }
    if (isScalar(x) && PROSE.has(x)) {
      const want = proseLines(x.value);
      let run: number[] | null = null;
      for (let k = 0; k < texts.length && !run; k++) {
        const got: number[] = [];
        for (let j = k; j < texts.length && texts[j] && got.flatMap((g) => texts[g]!).length < want.length; j++) got.push(j);
        const shaped = got.length > 1 || (got.length === 1 && isSeq(old.items[got[0]]));
        if (shaped && got.flatMap((g) => texts[g]!).join("\n") === want.join("\n")) run = got;
      }
      if (run) {
        items.push(...run.map((j) => { const o = old.items[j]; return isScalar(o) ? prose(String(o.value)) : (o as YNode).clone(); }));
        continue;
      }
      // Edited: the file had these paragraphs as one-line items, as many, mostly the same.
      if (want.length > 1) {
        const one = (j: number) => isScalar(old.items[j]) && texts[j]?.length === 1;
        let found = false;
        for (let k = 0; k + want.length <= texts.length && !found; k++) {
          const span = want.map((_, n) => k + n);
          if (!span.every(one)) continue;
          const kept = span.filter((j, n) => texts[j]![0] === want[n]).length;
          if (kept >= want.length - 1 && kept > 0) found = true;
        }
        if (found) { items.push(...want.map((l) => prose(l))); continue; }
      }
    }
    const k = firstKey(x);
    if (k !== null) regroup(x, old.items.find((o) => firstKey(o) === k));
    items.push(x);
  }
  fresh.items = items as any;
}

/** A pair of a block mapping, or an item of a block list, and where it is in its text. */
type Part = { key: string | null; value: YNode; notes: string; sig: string; start: number; end: number; keyEnd: number };

/** The parts of a block mapping or list, or null (a flow collection, a scalar, no ranges). */
function partsOf(c: unknown, doc: Document, root = false): Part[] | null {
  // The comment lines above the document's first key are its preamble, written apart.
  const notes = (n: unknown, i: number) => (root && i === 0 ? commentsOf(n).slice(1) : commentsOf(n)).join("\n");
  const part = (key: string | null, value: unknown, start: number | undefined, n: unknown, i: number): Part | null => {
    if (!isNode(value) || !value.range || start === undefined) return null;
    const ns = notes(n, i);
    const k = isPair(n) && isNode(n.key) ? n.key.range?.[1] ?? start : start;
    return { key, value, notes: ns, sig: fingerprint(value, doc) + "\u0000" + ns, start, end: value.range[1], keyEnd: k };
  };
  let out: (Part | null)[];
  if (isMap(c) && !c.flow) out = c.items.map((p, i) => part(keyText(p.key), p.value, isNode(p.key) ? p.key.range?.[0] : undefined, p, i));
  else if (isSeq(c) && !c.flow) out = c.items.map((x, i) => part(null, x, isNode(x) ? x.range?.[0] : undefined, x, i));
  else return null;
  return out.every(Boolean) && out.length ? (out as Part[]) : null;
}

const column = (text: string, at: number) => at - (text.lastIndexOf("\n", at - 1) + 1);
/**
 * The file's text after a part ('chunk'), put after the new text ('out'). A mapping's
 * range ends after its line break and a plain value's before it, so when the part
 * changed from one to the other, the chunk gives or takes that line break.
 */
function fitBreak(chunk: string, out: string, fileEndedLine: boolean): string {
  const outEndsLine = out.endsWith("\n");
  if (outEndsLine && !fileEndedLine && chunk.startsWith("\n")) return chunk.slice(1);
  if (!outEndsLine && fileEndedLine && out) return "\n" + chunk;
  return chunk;
}
const sameText = (x: string) => x.replace(/\s+/g, " ").trim();
/**
 * 'chunk' with its lines moved 'by' columns, all of them alike so it reads the same;
 * its first line too when it starts one ('after' ends with a line break).
 */
function shift(chunk: string, by: number, after = ""): string {
  if (!by) return chunk;
  const lead = !after || after.endsWith("\n") ? "\n" : "";
  const moved = (lead + chunk).replace(/\n( *)(?=[^\n])/g, (_m, sp: string) => "\n" + " ".repeat(Math.max(0, sp.length + by)));
  return moved.slice(lead.length);
}

/**
 * Writing the saved text ('text', as the yaml library lays it out) over 'original':
 * every part whose value and comments didn't change is the file's own text, and so
 * are the blank lines and comments between two of them; a changed mapping or list
 * is done the same way inside; what is new is moved to the file's indentation.
 */
class Splicer {
  constructor(private text: string, private original: string, private now: Document, private old: Document) {}

  /** The text from the first of 'is' to the end of the last. 'by': the indentation shift at this level. */
  parts(is: Part[], was: Part[], by: number, keyed: boolean): string {
    const pair = keyed ? this.byKey(is, was) : this.byOrder(is, was);
    let out = "";
    is.forEach((u, i) => {
      if (i > 0) {
        const gap = this.text.slice(is[i - 1].end, u.start);
        const a = pair[i - 1], b = pair[i];
        const oldGap = a && b && b.j === a.j + 1 ? this.original.slice(was[a.j].end, was[b.j].start) : null;
        out += oldGap !== null && sameText(oldGap) === sameText(gap) ? fitBreak(oldGap, out, this.original[was[a!.j].end - 1] === "\n") : shift(gap, by, out);
      }
      const m = pair[i];
      if (m?.same) out += this.original.slice(was[m.j].start, was[m.j].end);
      else if (m) out += this.part(u, was[m.j], by, out);
      else out += shift(this.text.slice(u.start, u.end), by, out);
    });
    return out;
  }

  /** A changed part: inside it, if both are block collections of the same kind. */
  private part(u: Part, w: Part, by: number, before: string): string {
    const inNow = partsOf(u.value, this.now), inOld = partsOf(w.value, this.old);
    if (!inNow || !inOld || isMap(u.value) !== isMap(w.value)) return shift(this.text.slice(u.start, u.end), by, before);
    // The key as the file writes it (its quotes), when the rest of the line is the same.
    const head = this.text.slice(u.start, inNow[0].start), oldHead = this.original.slice(w.start, inOld[0].start);
    const sameHead = sameText(this.text.slice(u.keyEnd, inNow[0].start)) === sameText(this.original.slice(w.keyEnd, inOld[0].start));
    const inner = column(this.original, inOld[0].start) - column(this.text, inNow[0].start);
    const start = sameHead ? oldHead : shift(head, by, before);
    const body = this.parts(inNow, inOld, inner, isMap(u.value));
    const lastOld = inOld[inOld.length - 1].end;
    return start + body + this.tail(this.text.slice(inNow[inNow.length - 1].end, u.end), this.original.slice(lastOld, w.end), inner, body, this.original[lastOld - 1] === "\n");
  }

  /** What follows the last part: the file's, if it holds the same comments. */
  tail(now: string, was: string, by: number, before: string, fileEndedLine: boolean) {
    return sameText(now) === sameText(was) ? fitBreak(was, before, fileEndedLine) : shift(now, by, before);
  }

  /** Mapping pairs: each with the file's pair of the same key. */
  private byKey(is: Part[], was: Part[]) {
    const used = new Set<number>();
    return is.map((u) => {
      const j = was.findIndex((w, k) => !used.has(k) && w.key === u.key);
      if (j < 0) return null;
      used.add(j);
      return { j, same: was[j].sig === u.sig };
    });
  }

  /** List items: equal ones in order (longest common run), changed ones between them by position. */
  private byOrder(is: Part[], was: Part[]) {
    const out: ({ j: number; same: boolean } | null)[] = is.map(() => null);
    const marks = [...alignment(is.map((u) => u.sig), was.map((w) => w.sig)), [is.length, was.length] as [number, number]];
    let i = 0, j = 0;
    for (const [mi, mj] of marks) {
      for (let k = 0; k < Math.min(mi - i, mj - j); k++) out[i + k] = { j: j + k, same: false };
      if (mi < is.length) out[mi] = { j: mj, same: true };
      i = mi + 1; j = mj + 1;
    }
    return out;
  }
}

/** The saved text written over the file's own, where it reads the same as 'text'. */
function keepSections(text: string, original: string): string {
  const old = parseDocument(original), now = parseDocument(text);
  if (old.errors.length || now.errors.length) return text;
  const was = partsOf(old.contents, old, true), is = partsOf(now.contents, now, true);
  if (!was || !is || isMap(old.contents) !== isMap(now.contents)) return text;
  const by = column(original, was[0].start) - column(text, is[0].start);
  const splicer = new Splicer(text, original, now, old);
  const body = splicer.parts(is, was, by, isMap(now.contents));
  const lastOld = was[was.length - 1].end;
  const out = text.slice(0, is[0].start) + body + splicer.tail(text.slice(is[is.length - 1].end), original.slice(lastOld), 0, body, original[lastOld - 1] === "\n");
  const back = parseDocument(out);
  return !back.errors.length && docValue(back) === docValue(now) ? out : text;
}

export function serializeYmDocument(doc: EditorDoc, opts: { lineWidth?: number; original?: string } = {}): string {
  const lineWidth = opts.lineWidth ?? DEFAULT_LINE_WIDTH;
  const front = doc.front.trim() ? (parseDocument(doc.front).toJSON() ?? {}) : {};
  const value = doc.contentKey
    ? new Map<string, unknown>([...Object.entries(front), [CONTENT_KEY, nestBlocks(doc.blocks)]])
    : blocksToValue(doc.blocks, front);
  // The file's anchors come back with its formatting; none are made up here.
  const body = new Document(value, { aliasDuplicateObjects: false });
  if (opts.original) {
    const old = parseDocument(opts.original);
    if (!old.errors.length) regroup(body.contents, old.contents);
  }
  styleStrings(body, lineWidth);
  if (opts.original) keepFormatting(body, opts.original);
  if (doc.front.trim()) keepFrontFormatting(body, doc.front);
  const empty = isMap(body.contents) && !body.contents.items.length;
  let text = empty ? "" : body.toString({ lineWidth, minContentWidth: 20, flowCollectionPadding: false });
  if (opts.original) text = keepSections(text, opts.original);
  // Front matter lines that didn't change keep their spacing (`w: 10.0     # kN/m`).
  if (doc.front.trim()) text = keepLines(doc.front, text);
  return (doc.preamble ? doc.preamble + "\n" : "") + text;
}
