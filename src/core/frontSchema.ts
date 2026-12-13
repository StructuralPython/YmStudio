/**
 * Schemas for configuration: a document's front matter (`_doc`, `_style`,
 * `_tablestyle`, `_vars`, `_data`, `_export`) and a project config file
 * (`*.ymprint.yml`, which adds `_build`, `_add` and `_render`).
 *
 * `_doc`, `_style` and `_tablestyle` come from ymprint's own document schema
 * (`ym schema`, made from its pydantic models), so they follow the installed
 * ymprint. The rest ymprint checks in code without a schema; they are written
 * here from its guides (data-sources, building-projects, starting-a-project,
 * parameterized-documents).
 */
type Json = Record<string, any>;

export interface ConfigSchema {
  root: Json;
  defs: Json;
}

const text = (description: string): Json => ({ type: "string", description });

/** One `_data` entry: a path, or {path, loader, from}. */
export const DATA_ENTRY: Json = {
  anyOf: [
    text("The file, relative to the file that declares it, e.g. 1-reference/sections.yml."),
    {
      type: "object",
      description: "A data source: its file, how to read it, or what produces it.",
      properties: {
        path: text("The file, relative to the file that declares the entry."),
        loader: {
          // The built-in loaders are offered; an application may add its own.
          anyOf: [{ enum: ["yaml", "json", "csv", "xlsx"] }, { type: "string" }],
          description: "How to read the file. Default: chosen from its extension (yaml, json, csv, xlsx).",
        },
        from: {
          anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
          description: "The document(s) or .py script(s) that produce this data, so ym build makes it.",
        },
      },
      additionalProperties: false,
    },
  ],
};

const DATA: Json = {
  type: "object",
  description: "Named data sources: {name: path} or {name: {path, loader, from}}. Used as {{ name }}, $name, and name in _py / _hc.",
  additionalProperties: DATA_ENTRY,
};

const VARS: Json = {
  type: "object",
  description: "Document variables, used as {{ name }} in text and $name in blocks.",
};

const EXPORT: Json = {
  type: "object",
  description: "Values the document exports for other documents: {name: $variable or a template}.",
};

const BUILD: Json = {
  type: "object",
  description: "What ym build makes, besides the producers named in _data and the documents in _render.",
  properties: {
    documents: {
      type: "array",
      items: text("A glob, relative to this file, e.g. 6-documentation/*.yml."),
      description: "Documents to render, as globs relative to this file. A pattern that matches nothing is an error.",
    },
    dir: text("Where ym build keeps its records. Default: build/."),
  },
  additionalProperties: false,
};

const ADD: Json = {
  type: "object",
  description: "How new documents are added (ymproj add, YmStudio's + New).",
  properties: {
    documents: {
      type: "object",
      description: "Rules for new documents. Every setting is optional.",
      properties: {
        name: text('The file name pattern, without the extension: {n} the next number, {name} the name given, e.g. "DN{n:02d}-{name}".'),
        data: text('The data source each new document produces, e.g. "DN{n:02d}". Without it, new documents go in _build.documents.'),
        template: text("A file, relative to this config, that new documents start from."),
        notes: { type: "boolean", description: "Start each new document with the data-source notes." },
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};

const RENDER: Json = {
  type: "object",
  description: "Renders of documents, by document path relative to this file: where each PDF goes, and one per parameter set.",
  additionalProperties: {
    type: "object",
    properties: {
      for_each: text("A Python expression giving the parameter sets, evaluated with the document's variables, e.g. \"[m for m in design if m.startswith('B')]\"."),
      as: {
        anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
        description: "The variable each item is bound to; a list of names unpacks each item. Without it, each item is a mapping of variables.",
      },
      output: text("A Jinja template for the PDF path, resolved against this file's folder, e.g. build/beams/{{ member_name }}.pdf."),
      key: text('A Jinja template naming each render, e.g. "{{ member_name }}".'),
    },
    additionalProperties: false,
  },
};

/**
 * ymprint's style models ignore a key they don't know (pydantic's default), so a
 * typo such as `landscpe` silently does nothing. Here a mapping with listed
 * settings is closed, so the editor flags anything else.
 */
export function closed(s: any): any {
  if (Array.isArray(s)) return s.map(closed);
  if (!s || typeof s !== "object") return s;
  const out: Json = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === "properties" ? Object.fromEntries(Object.entries(v as Json).map(([pk, pv]) => [pk, closed(pv)])) : closed(v)]));
  if (out.properties && out.additionalProperties === undefined && !out.patternProperties) out.additionalProperties = false;
  return out;
}

/** ymprint's schema for a front-matter key (`_doc`, `_style`, `_tablestyle`), if it has one. */
function fromYmprint(doc: Json, key: string, fallback: Json): Json {
  const s = doc?.properties?.[key];
  return s && typeof s === "object" ? closed(s) : fallback;
}

const STYLE_FALLBACKS: Record<string, Json> = {
  _doc: { type: "object", description: "The document template: page size, orientation, page templates." },
  _style: { type: "object", description: "Text styles: body, headings, bullets, code, and named styles." },
  _tablestyle: { type: "object", description: "Table styles: padding, header text, row colours and rules." },
};

/** The schema of a document's front matter, from the document schema `ym schema` gives. */
export function frontMatterSchema(doc: Json): ConfigSchema {
  const styles = Object.fromEntries(Object.entries(STYLE_FALLBACKS).map(([k, f]) => [k, fromYmprint(doc, k, f)]));
  return {
    root: {
      type: "object",
      description: "Front matter: configuration and data for this document.",
      properties: { ...styles, _vars: VARS, _data: DATA, _export: EXPORT },
      additionalProperties: false,
    },
    defs: closed(doc?.$defs ?? {}),
  };
}

/** The schema of a project config file (`*.ymprint.yml`). */
export function projectConfigSchema(doc: Json): ConfigSchema {
  const styles = Object.fromEntries(Object.entries(STYLE_FALLBACKS).map(([k, f]) => [k, fromYmprint(doc, k, f)]));
  return {
    root: {
      type: "object",
      description: "A ymprint project config: the house style, data sources and build for every document under it.",
      properties: {
        ...styles,
        _data: { ...DATA, description: "The project's data sources, by name, for every document under the project root." },
        _build: BUILD,
        _add: ADD,
        _render: RENDER,
      },
      additionalProperties: false,
    },
    defs: closed(doc?.$defs ?? {}),
  };
}

/** True for a project config file's path. */
export const isProjectConfig = (path: string) => /\.ymprint\.ya?ml$/i.test(path);
