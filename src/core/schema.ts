/**
 * Reads the JSON Schema that `ym schema` writes and turns each block into what the
 * editor needs: a slash command, a form for its fields, and a starting value.
 *
 * The schema is the source of truth for which blocks exist: built-ins, installed
 * plugins (`_hc`, `_beam`, ...) and a custom application's own blocks all appear
 * in it, so the editor never hard-codes a block list.
 */

export type FieldKind = "text" | "longtext" | "number" | "boolean" | "enum" | "yaml" | "records";

/**
 * How prominent a field is. "main" is what the block is about (its source,
 * image or data) and is always shown; "details" (caption, namespace…) and
 * "layout" (width, theme, size…) are set less often, and the block UI keeps
 * them out of the way until asked for.
 */
export type FieldRole = "main" | "details" | "layout";

/** The language of a field edited as code. */
export type CodeLanguage = "python" | "yaml";

export interface FieldSpec {
  name: string;
  title: string;
  description: string;
  kind: FieldKind;
  options?: string[];
  required: boolean;
  default?: unknown;
  role: FieldRole;
  /** Edited in a code editor (Tab indents), in this language */
  code?: CodeLanguage;
  /** For a YAML code field: its schema, for completion. */
  codeSchema?: { root: Record<string, any>; defs: Record<string, any> };
  /**
   * The values it may take now, given the block's other fields (from the block's
   * choices function, ymprint 0.47+), each with its label; [] is none yet.
   */
  choices?: { value: unknown; label: string }[];
  /** Why there are no choices yet ("Pick a country first"), from the same function */
  choiceNote?: string | null;
}

/** How a block's value is shaped. */
export type ValueKind =
  | "object" // a mapping of fields: _img, _code, _table...
  | "text" // a string: _info, _p, _hc...
  | "number" // _spacer
  | "empty" // no value needed: _hrule, _pagebreak
  | "any"; // unknown: edited as YAML

export interface BlockSpec {
  code: string; // "_img"
  title: string; // "Image"
  description: string;
  valueKind: ValueKind;
  fields: FieldSpec[];
  multiline: boolean; // a text value that is usually long (code, Python)
  /**
   * The field a plain string value stands for, where the block takes either
   * form (`_hc: |` + code, or `_hc: {source: …, namespace: …}`).
   */
  shorthand?: string;
  /** A block made from a partial (`_blocks`, ymprint 0.46+): the partial's file */
  partial?: string;
  /**
   * The block's fields offer choices that depend on its other fields (`x-ym-choices`,
   * ymprint 0.47+): the card asks the daemon for them as its value changes.
   */
  choices?: boolean;
}

type Json = Record<string, any>;

const VAR_HINT = "$variable reference";

/** Strips the editor-only wrappers ymprint adds: `if $var then true else <real>`. */
export function unwrap(schema: Json | undefined): Json {
  let s: Json = schema ?? {};
  for (let i = 0; i < 4 && s && typeof s === "object" && "if" in s && "else" in s; i++) {
    const hoisted: Json = {};
    for (const k of ["title", "description", "default", "deprecated"]) if (k in s) hoisted[k] = s[k];
    const cond = s.if ?? {};
    const isShortcut =
      cond.type === "null" ||
      (cond.type === "string" && String(cond.description ?? "").includes(VAR_HINT)) ||
      Array.isArray(cond.anyOf);
    if (!isShortcut) break;
    s = { ...hoisted, ...(s.else === true ? {} : s.else) };
  }
  return s;
}

function types(s: Json): string[] {
  const t = s.type;
  return Array.isArray(t) ? t : t ? [t] : [];
}

const LONG_FIELDS = new Set(["source", "quote", "content", "text", "data"]);

/** A plain value's schema: a type, and nothing that makes it a structure or a choice. */
const isScalar = (b: Json) => types(b).length > 0 && !b.enum && !("const" in b) && !b.properties && !b.items && !b.anyOf && !b.$ref;

function fieldKind(name: string, s: Json): Pick<FieldSpec, "kind" | "options"> {
  // `Optional[float]`, `int | float`, `str | None` as pydantic writes them: anyOf plain types.
  if (Array.isArray(s.anyOf) && !types(s).length) {
    const branches = s.anyOf.map((b: Json) => unwrap(b));
    if (branches.every(isScalar)) {
      const merged = [...new Set(branches.flatMap(types))].filter((t) => t !== "null") as string[];
      if (merged.length) return fieldKind(name, { ...s, anyOf: undefined, type: merged });
    }
  }
  if (Array.isArray(s.enum)) return { kind: "enum", options: s.enum.map(String) };
  const t = types(s);
  if (t.includes("boolean")) return { kind: "boolean" };
  if (t.length && t.every((x) => x === "number" || x === "integer")) return { kind: "number" };
  if (t.includes("string")) return { kind: LONG_FIELDS.has(name) ? "longtext" : "text" };
  if (Array.isArray(s.anyOf) && s.anyOf.every((b: Json) => b.enum || b.const)) {
    return { kind: "enum", options: s.anyOf.flatMap((b: Json) => b.enum ?? [b.const]).map(String) };
  }
  // A list of mappings (or a `$var` that holds one), such as _table's data: a grid.
  const branches: Json[] = Array.isArray(s.anyOf) ? s.anyOf : [s];
  if (branches.some((b) => types(b).includes("array") && types(unwrap(b.items)).includes("object"))) return { kind: "records" };
  return { kind: "yaml" };
}

/**
 * The fields a block is about. `source` is code by convention, except `_img`'s and
 * `_drawing`'s, and any block's whose schema says it's a file (`"format": "path"`).
 */
const MAIN_FIELDS = new Set(["source", "src", "data", "fig", "beam", "content", "text", "quote"]);
const LAYOUT_FIELD = /width|height|ratio|size|scale|theme|color|font|layout|background|line_numbers|legend|align|margin|padding|style|fractions|headings|format/;

export function fieldRole(code: string, name: string, required: boolean): FieldRole {
  if (required || MAIN_FIELDS.has(name)) return "main";
  return LAYOUT_FIELD.test(name) ? "layout" : "details";
}

export function codeLanguage(code: string, name: string, schema?: Json): CodeLanguage | undefined {
  if (code === "_beam" && name === "beam") return "yaml"; // proposed: renamed to source
  if (name !== "source" || code === "_img" || code === "_drawing") return undefined;
  if (schema?.format === "path") return undefined; // a plugin block's file, e.g. _papermodels' drawing
  return "python";
}

/**
 * The main fields to show for a value: required and main fields, but only one
 * of two spellings of the same thing (`_img`'s `source` and `src`), the one in use.
 */
/** A drawing from the drawing editor (an .svg in _drawings/): a `_drawing` block's, or an `_img`'s (before ymprint 0.30). */
export function isDrawingSource(source: unknown): boolean {
  return typeof source === "string" && /\.svg$/i.test(source) && /(^|[\\/])_drawings[\\/]/.test(source);
}

/**
 * An `_img` showing a drawing, as the `_drawing` block that replaces it (ymprint 0.30+),
 * or null when it can't be one (it has a link, which `_drawing` hasn't).
 */
export function imgAsDrawing(value: Record<string, unknown>): Record<string, unknown> | null {
  const source = value.source ?? value.src;
  if (typeof source !== "string" || !/\.svg$/i.test(source) || value.link != null) return null;
  const out: Record<string, unknown> = { source };
  if (value.caption != null) out.caption = value.caption;
  const ratio = value.width_ratio ?? value.scale_ratio;
  if (ratio != null) out.width_ratio = ratio;
  if (value.namespace != null) out.namespace = value.namespace;
  return out;
}

export function mainFields(spec: BlockSpec, value: Record<string, unknown>): FieldSpec[] {
  let main = spec.fields.filter((f) => f.role === "main");
  // A drawing's card shows its namespace: the name its geometry gets, as shapely objects.
  if (spec.code === "_drawing" || (spec.code === "_img" && isDrawingSource(value.source ?? value.src))) {
    const ns = spec.fields.find((f) => f.name === "namespace");
    if (ns) main = [...main, ns];
  }
  const names = new Set(main.map((f) => f.name));
  if (names.has("source") && names.has("src")) {
    const drop = value.src != null && value.source == null ? "source" : "src";
    return main.filter((f) => f.name !== drop);
  }
  if (names.has("content") && names.has("text")) {
    const drop = value.text != null && value.content == null ? "content" : "text";
    return main.filter((f) => f.name !== drop);
  }
  return main;
}

function humanize(code: string): string {
  const word = code.replace(/^_/, "");
  const known: Record<string, string> = {
    img: "Image",
    hc: "Hand calculation",
    py: "Python",
    p: "Styled paragraph",
    hrule: "Horizontal rule",
    pagebreak: "Page break",
    nextpagetemplate: "Next page template",
    blockquote: "Block quote",
    loadjson: "Load JSON",
    dumpjson: "Dump JSON",
    matplotfig: "Matplotlib figure",
  };
  return known[word] ?? word.charAt(0).toUpperCase() + word.slice(1);
}

function blockSpec(code: string, raw: Json, defs: Json): BlockSpec {
  let s = unwrap(raw);
  if (s.$ref && typeof s.$ref === "string") s = { ...unwrap(defs[s.$ref.split("/").pop()!]), ...s };
  // "A mapping of fields, or a string that stands for one of them":
  // if {type: object} then {properties…} else {type: string}.
  let shorthandText: string | undefined;
  if (s.if?.type === "object" && s.then && typeof s.then === "object" && s.then.properties) {
    const other = unwrap(s.else === true ? {} : s.else);
    if (types(other).includes("string")) {
      shorthandText = String(other.description ?? "") || "*";
      s = { title: s.title, description: s.description, ...s.then, type: "object" };
    }
  }
  const description = String(raw.description ?? s.description ?? "").split("\n")[0];
  const partial = typeof raw["x-ym-partial"] === "string" ? raw["x-ym-partial"] : undefined;
  const choices = raw["x-ym-choices"] === true || s["x-ym-choices"] === true;
  const t = types(s);
  let valueKind: ValueKind = "any";
  const fields: FieldSpec[] = [];
  if (s.properties && (t.includes("object") || !t.length)) {
    valueKind = "object";
    const required = new Set<string>(
      s.required ?? (Array.isArray(s.anyOf) ? s.anyOf[0]?.required ?? [] : []),
    );
    for (const [name, sub] of Object.entries<Json>(s.properties)) {
      if (sub.deprecated || !/^[A-Za-z]\w*$/.test(name)) continue;
      const u = unwrap(sub);
      const req = required.has(name);
      fields.push({
        name,
        title: String(u.title ?? sub.title ?? name),
        description: String(sub.description ?? u.description ?? ""),
        required: req,
        default: sub.default ?? u.default,
        ...fieldKind(name, u),
        // A partial's parameters are what its block is about; `vars` (a mapping of them) is a detail.
        role: partial ? (name === "vars" ? "details" : "main") : fieldRole(code, name, req),
        code: codeLanguage(code, name, u),
        ...(codeLanguage(code, name, u) === "yaml" ? { codeSchema: { root: sub, defs } } : {}),
      });
    }
  } else if (t.includes("string")) valueKind = "text";
  else if (t.length && t.every((x) => x === "number" || x === "integer")) valueKind = "number";
  else if (!t.length && !s.properties && !s.anyOf) valueKind = description ? "empty" : "any";
  // A block whose value may be empty (`_hrule:`) but also takes options, per help texts
  if (code === "_spacer") valueKind = "number";
  // The field the shorthand string stands for: the one described the same, else the first main one.
  const shorthand = shorthandText
    ? (fields.find((f) => f.description && f.description === shorthandText) ?? fields.find((f) => f.role === "main"))?.name
    : undefined;
  return {
    code,
    title: humanize(code),
    description,
    valueKind,
    fields,
    multiline: code === "_hc" || code === "_py" || code === "_code",
    shorthand,
    ...(partial ? { partial } : {}),
    ...(choices ? { choices } : {}),
  };
}

export interface SchemaInfo {
  blocks: BlockSpec[];
  /** Matches a YAML key to a block: "_hrule_red" -> { code: "_hrule", suffix: "_red" } */
  match(key: string): { code: string; suffix: string } | null;
  byCode: Map<string, BlockSpec>;
  appName: string;
}

export function readSchema(schema: Json): SchemaInfo {
  const defs: Json = schema.$defs ?? {};
  const blocks = Object.keys(defs)
    .filter((k) => k.startsWith("block_"))
    .map((k) => blockSpec(k.slice("block".length), defs[k], defs))
    .sort((a, b) => a.title.localeCompare(b.title));
  const byCode = new Map(blocks.map((b) => [b.code, b]));
  // Longest code first, so `_pagebreak` is never read as `_p` + a suffix.
  const codes = [...byCode.keys()].sort((a, b) => b.length - a.length);
  const match = (key: string) => {
    for (const code of codes) {
      if (key === code) return { code, suffix: "" };
      if (key.startsWith(code + "_")) return { code, suffix: key.slice(code.length) };
    }
    return null;
  };
  const appName = String(schema.title ?? "ym").replace(/ document$/, "");
  return { blocks, match, byCode, appName };
}

/** The value a new block starts with, from its schema. */
export function starterValue(spec: BlockSpec): unknown {
  switch (spec.valueKind) {
    case "object": {
      if (spec.shorthand) return ""; // `_hc: ""`: the short form until another field is set
      const out: Record<string, unknown> = {};
      for (const f of spec.fields) {
        if (f.required) out[f.name] = f.default ?? (f.kind === "number" ? 0 : "");
      }
      return out;
    }
    case "text":
      return "";
    case "number":
      return spec.code === "_spacer" ? 12 : 0;
    default:
      return null;
  }
}
