import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Document, parse } from "yaml";
import { fromMarkdown, toMarkdown } from "../src/core/inline";
import { readSchema, starterValue } from "../src/core/schema";
import { blocksToValue, parseYmDocument, serializeYmDocument } from "../src/core/yamlDoc";

const schema = readSchema(JSON.parse(readFileSync(join(__dirname, "fixtures/ym.schema.json"), "utf8")));

describe("schema", () => {
  it("lists every block, with forms for mapping values", () => {
    const codes = schema.blocks.map((b) => b.code);
    expect(codes).toContain("_img");
    expect(codes).toContain("_hc");
    const img = schema.byCode.get("_img")!;
    expect(img.valueKind).toBe("object");
    expect(img.fields.map((f) => f.name)).toEqual(["source", "caption", "width_ratio", "link"]);
    expect(img.fields.find((f) => f.name === "width_ratio")!.kind).toBe("number");
    expect(schema.byCode.get("_info")!.valueKind).toBe("text");
    expect(schema.byCode.get("_spacer")!.valueKind).toBe("number");
    expect(schema.byCode.get("_hrule")!.valueKind).toBe("empty");
  });
  it("reads optional and union fields as pydantic writes them", () => {
    // A plugin block's model: Optional[float], int | float, Optional[str], Optional[int | list].
    const custom = readSchema({
      $defs: {
        block_plug: {
          type: "object",
          properties: {
            rate: { anyOf: [{ type: "number" }, { type: "null" }], default: null },
            count: { anyOf: [{ type: "integer" }, { type: "number" }] },
            note: { anyOf: [{ type: "string" }, { type: "null" }], default: null },
            rows: { anyOf: [{ type: "integer" }, { type: "array", items: { type: "integer" } }, { type: "null" }] },
          },
        },
      },
    });
    const kind = (n: string) => custom.byCode.get("_plug")!.fields.find((f) => f.name === n)!.kind;
    expect(kind("rate")).toBe("number");
    expect(kind("count")).toBe("number");
    expect(kind("note")).toBe("text");
    expect(kind("rows")).toBe("yaml");
  });
  it("reads enum fields", () => {
    const cap = schema.byCode.get("_code")!.fields.find((f) => f.name === "theme");
    expect(cap?.kind).toBe("enum");
  });
  it("matches keys with suffixes, longest code first", () => {
    expect(schema.match("_hrule_red")).toEqual({ code: "_hrule", suffix: "_red" });
    expect(schema.match("_pagebreak")).toEqual({ code: "_pagebreak", suffix: "" });
    expect(schema.match("_p")).toEqual({ code: "_p", suffix: "" });
    expect(schema.match("_nope")).toBeNull();
  });
  it("gives each block a starting value", () => {
    expect(starterValue(schema.byCode.get("_img")!)).toEqual({ source: "" });
    expect(starterValue(schema.byCode.get("_spacer")!)).toBe(12);
    expect(starterValue(schema.byCode.get("_hrule")!)).toBeNull();
  });
});

describe("inline markdown", () => {
  for (const src of [
    "plain",
    "a **bold** word",
    "an *italic* word",
    "some `code` here",
    "**bold with *italic* inside**",
    "see [the docs](https://example.com) now",
  ]) {
    it(`round-trips ${JSON.stringify(src)}`, () => expect(toMarkdown(fromMarkdown(src))).toBe(src));
  }
  it("parses styles", () => {
    expect(fromMarkdown("a **b**")).toEqual([
      { type: "text", text: "a ", styles: {} },
      { type: "text", text: "b", styles: { bold: true } },
    ]);
  });
});

describe("documents", () => {
  const src = `# yaml-language-server: $schema=ym.schema.json
_doc:
  body:
    font: NotoSans
Site inspection report:
  - >
    First paragraph, folded
    over two lines.
  - Findings:
    - _ul:
      - The handrail is **loose**.
      - Two ceiling tiles.
    - _img:
        source: _graphics/stair.png
        width_ratio: 0.5
    - _hrule_red:
        color: "#bb3322"
  - 2024 follow-up:
    - _info: Check again in spring.
`;
  const doc = parseYmDocument(src, schema);

  it("flattens sections into heading levels", () => {
    expect(doc.blocks.map((b) => b.type + ("props" in b && "level" in b.props ? b.props.level : ""))).toEqual([
      "heading1",
      "paragraph",
      "heading2",
      "bulletListItem",
      "bulletListItem",
      "ym",
      "ym",
      "heading2",
      "ym",
    ]);
  });
  it("keeps the modeline and front matter", () => {
    expect(doc.preamble).toBe("# yaml-language-server: $schema=ym.schema.json");
    expect(parse(doc.front)).toEqual({ _doc: { body: { font: "NotoSans" } } });
  });
  it("saves an equivalent document", () => {
    const out = serializeYmDocument(doc);
    expect(out.startsWith("# yaml-language-server")).toBe(true);
    expect(parse(out)).toEqual({
      _doc: { body: { font: "NotoSans" } },
      "Site inspection report": [
        "First paragraph, folded over two lines.",
        {
          Findings: [
            { _ul: ["The handrail is **loose**.", "Two ceiling tiles."] },
            { _img: { source: "_graphics/stair.png", width_ratio: 0.5 } },
            { _hrule_red: { color: "#bb3322" } },
          ],
        },
        { "2024 follow-up": [{ _info: "Check again in spring." }] },
      ],
    });
  });
  it("is stable: saving what it saved changes nothing", () => {
    const once = serializeYmDocument(doc);
    expect(serializeYmDocument(parseYmDocument(once, schema))).toBe(once);
  });
});

// Every example document in ymprint survives a parse and a save, and a second
// round trip changes nothing.
const examples = join(__dirname, "../../ymprint/Examples");
const ymls: string[] = [];
try {
  for (const dir of readdirSync(examples)) {
    const d = join(examples, dir);
    if (!statSync(d).isDirectory()) continue;
    for (const f of readdirSync(d)) if (/\.ya?ml$/.test(f) && !f.includes(".ymprint.")) ymls.push(join(d, f));
  }
} catch {
  /* ymprint not checked out beside this repo */
}
describe.runIf(ymls.length)("ymprint examples", () => {
  for (const path of ymls) {
    it(path.split("/Examples/")[1], () => {
      const once = serializeYmDocument(parseYmDocument(readFileSync(path, "utf8"), schema));
      expect(serializeYmDocument(parseYmDocument(once, schema))).toBe(once);
    });
  }
});

describe("lists, as ymprint reads them", () => {
  const save = (yaml: string) => serializeYmDocument(parseYmDocument(yaml, schema));
  it("reads a nested sequence as sub-items of the item before it", () => {
    const doc = parseYmDocument("R:\n  - _ul:\n      - One\n      - - Two a\n        - Two b\n      - Three\n", schema);
    const items = doc.blocks.filter((b) => b.type === "bulletListItem") as any[];
    expect(items.map((b) => b.content[0]?.text)).toEqual(["One", "Three"]);
    expect(items[0].children.map((c: any) => c.content[0].text)).toEqual(["Two a", "Two b"]);
  });
  it("saves sub-items in ymprint's mapping form, never as a nested _ul", () => {
    const saved = save("R:\n  - _ul:\n      - One\n      - - Two a\n        - Two b\n      - Three\n");
    expect(parse(saved).R).toEqual([{ _ul: [{ One: ["Two a", "Two b"] }, "Three"] }]);
    expect(saved).not.toMatch(/- _ul:[\s\S]*- _ul:/);
  });
  it("reads the mapping form and a bare value under an item", () => {
    const saved = save("R:\n  - _ol:\n      - First:\n          - a\n      - Second: b\n      - Third:\n");
    expect(parse(saved).R).toEqual([{ _ol: [{ First: ["a"] }, { Second: ["b"] }, "Third"] }]);
  });
  it("treats a block key inside a list as an item, as ymprint does", () => {
    expect(parse(save("R:\n  - _ul:\n      - _info: x\n")).R).toEqual([{ _ul: [{ _info: ["x"] }] }]);
  });
});

describe("string styles", () => {
  const save = (yaml: string, lineWidth?: number) =>
    serializeYmDocument(parseYmDocument(yaml, schema), lineWidth ? { lineWidth } : {});
  // Rules between paragraphs keep each one its own string.
  const out = save(`Report:
  - Plain short paragraph.
  - _hrule:
  - "**3 December**: the deck was inspected. Handrails were loose # at two posts."
  - _hrule:
  - "Note: bearings - clean."
  - _hrule:
  - This paragraph is long enough that it would run past the eighty column limit if it stayed on one line.
  - _ul:
    - Short item.
    - "Item: with a colon"
  - _warning: "Close it: now"
  - _info: Short callout.
  - _img:
      source: _graphics/a.png
      caption: "12.01"
  - _py:
      source: |
        x = 1
        y = 2
`);

  it("keeps short, safe text plain", () => {
    expect(out).toContain("\n  - Plain short paragraph.\n");
    expect(out).toContain("- Short item.\n");
    expect(out).toContain("_info: Short callout.\n");
    expect(out).toContain("source: _graphics/a.png\n");
  });
  it("folds prose that would need quotes, with > for paragraphs and list items", () => {
    expect(out).toContain("  - >\n    **3 December**: the deck was inspected.");
    expect(out).toContain("  - >\n    Note: bearings - clean.\n");
    expect(out).toMatch(/- >\n\s+Item: with a colon\n/);
  });
  it("folds prose that runs past the width", () => {
    expect(out).toMatch(/  - >\n    This paragraph is long enough[^\n]*\n    [^\n]+\n/);
  });
  it("uses >- inside block values, so they gain no newline", () => {
    expect(out).toContain("_warning: >-\n");
    expect(parse(out).Report.find((i: any) => i._warning)._warning).toBe("Close it: now");
  });
  it("leaves type-quoted values quoted and code literal", () => {
    expect(out).toMatch(/caption: ["']12\.01["']\n/);
    expect(out).toContain("source: |\n");
    expect(out).not.toMatch(/^\s*- ["']/m); // no quoted prose anywhere
  });
  it("reads a > block's paragraphs, one per line, as ymprint does", () => {
    const doc = parseYmDocument("Report:\n  - >\n    First paragraph,\n    wrapped.\n\n    Second paragraph.\n", schema);
    expect(doc.blocks.filter((b) => b.type === "paragraph").length).toBe(2);
  });
  it("keeps consecutive paragraphs together in one > block", () => {
    const src = "Report:\n  - >\n    First paragraph.\n\n    Second **one**: with a colon.\n  - _hrule:\n  - Third.\n";
    const saved = save(src);
    expect(saved).toBe("Report:\n  - >\n    First paragraph.\n\n    Second **one**: with a colon.\n  - _hrule: null\n  - Third.\n");
    // As ymprint reads it: a paragraph per line
    expect(parse(saved).Report[0]).toBe("First paragraph.\nSecond **one**: with a colon.\n");
    expect(save(saved)).toBe(saved);
  });
  it("merges separate paragraph items in a row into one block", () => {
    expect(parse(save("Report:\n  - One.\n  - Two.\n")).Report).toEqual(["One.\nTwo.\n"]);
  });
  it("folds multi-paragraph prose in a block value with >-, and keeps code literal", () => {
    const saved = save("R:\n  - _info: \"First.\\nSecond.\"\n  - _hc: \"x = 1\\ny = 2\"\n");
    expect(saved).toContain("_info: >-\n");
    expect(saved).toContain("_hc: |-\n");
    expect(parse(saved).R[0]._info).toBe("First.\nSecond.");
  });
  it("wraps at a configurable width", () => {
    const narrow = save("Report:\n  - A sentence of moderate length, about fifty chars.\n", 40);
    expect(narrow).toContain("  - >\n");
    expect(Math.max(...narrow.split("\n").map((l) => l.length))).toBeLessThanOrEqual(40);
    expect(save(narrow, 40)).toBe(narrow);
  });
});

// Saving never changes a value: every string reads back as it was (paragraphs
// and list items may gain the trailing newline of `>`, which ymprint ignores).
// Examples with content after a sub-section at the parent's level (see above).
const BESIDE_A_SUBSECTION = ["Document Configuration", "Text Styles", "YMPrint blocks"];

describe.runIf(ymls.length)("ymprint examples keep their values", () => {
  const strip = (v: any): any =>
    typeof v === "string" ? v.replace(/\n$/, "")
    : Array.isArray(v) ? v.map(strip)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]))
    : v;
  for (const path of ymls) {
    for (const width of [80, 40]) {
      it(`${path.split("/Examples/")[1]} at ${width}`, () => {
        const doc = parseYmDocument(readFileSync(path, "utf8"), schema);
        const once = serializeYmDocument(doc, { lineWidth: width });
        // The data the editor holds, before any string styling is applied
        const data = new Document(blocksToValue(doc.blocks, doc.front ? parse(doc.front) : {})).toJSON();
        expect(strip(parse(once) ?? {})).toEqual(strip(data));
        expect(serializeYmDocument(parseYmDocument(once, schema), { lineWidth: width })).toBe(once);
        // Saved over the original file without an edit: the file as it was, its forms
        // too (separate paragraph items, `- Item` then `- - sub`), not the editor's.
        const text = readFileSync(path, "utf8");
        const kept = serializeYmDocument(parseYmDocument(text, schema), { lineWidth: width, original: text });
        if (BESIDE_A_SUBSECTION.some((n) => path.includes(n))) {
          // Content after a sub-section at its parent's level: the editor holds it in
          // the sub-section, so that part is written its way; it reads back the same.
          const blocks = (t: string) => JSON.stringify(parseYmDocument(t, schema).blocks, (k, v) => (k === "id" ? undefined : v));
          expect(blocks(kept)).toBe(blocks(text));
        } else {
          expect(kept).toBe(text);
        }
      });
    }
  }
});

describe("records ymprint renders as a table", () => {
  const src = "Items observed:\n  - Item: 12.01\n    Where: Stairs\n  - Item: 12.02\n    Where: Kitchen\n";
  it("reads them as one table card", () => {
    const doc = parseYmDocument(src, schema);
    expect(doc.blocks.map((b) => (b.type === "ym" ? b.props.key : b.type))).toEqual(["heading", "#table"]);
  });
  it("writes them back as the section's value", () => {
    expect(parse(serializeYmDocument(parseYmDocument(src, schema)))).toEqual(parse(src));
  });
  it("writes them as a list item when the section holds more", () => {
    const saved = serializeYmDocument(parseYmDocument("S:\n  - Intro.\n  - - {a: 1, b: 2}\n    - {a: 3, b: 4}\n", schema));
    expect(parse(saved)).toEqual({ S: ["Intro.", [{ a: 1, b: 2 }, { a: 3, b: 4 }]] });
  });
  it("leaves a single mapping, or block keys, as sections and blocks", () => {
    const doc = parseYmDocument("S:\n  - _info: a\n  - _info: b\n", schema);
    expect(doc.blocks.filter((b) => b.type === "ym").map((b: any) => b.props.key)).toEqual(["_info", "_info"]);
  });
});

describe("records fields", () => {
  it("gives _table's data the grid", async () => {
    const { readSchema } = await import("../src/core/schema");
    const fs = await import("node:fs");
    const si = readSchema(JSON.parse(fs.readFileSync("examples/demo/ym.schema.json", "utf8")));
    expect(si.byCode.get("_table")!.fields.find((f) => f.name === "data")!.kind).toBe("records");
  });
});

describe("paths", () => {
  it("takes the file name with either separator", async () => {
    const { baseName } = await import("../src/core/paths");
    expect(baseName("D:\\a\\YmStudio\\report.yml")).toBe("report.yml");
    expect(baseName("/home/me/report.yml")).toBe("report.yml");
  });
});

describe("blocks written as a mapping or a string", () => {
  it("reads _hc's fields, and a string value as its source", async () => {
    const { readFileSync } = await import("node:fs");
    const { readSchema, starterValue, mainFields } = await import("../src/core/schema");
    const { asObject, withField } = await import("../src/editor/blockui/ObjectBody");
    const s = readSchema(JSON.parse(readFileSync("examples/demo/ym.schema.json", "utf8")));
    const hc = s.byCode.get("_hc")!;
    expect(hc.valueKind).toBe("object");
    expect(hc.shorthand).toBe("source");
    expect(hc.fields.find((f) => f.name === "source")).toMatchObject({ role: "main", code: "python" });
    expect(hc.fields.find((f) => f.name === "theme_color")!.role).toBe("layout");
    expect(hc.fields.find((f) => f.name === "namespace")!.role).toBe("details");
    expect(starterValue(hc)).toBe("");
    expect(asObject(hc, "a = 1")).toEqual({ source: "a = 1" });
    // Short stays short until another field is set; a mapping stays a mapping.
    expect(withField(hc, "a = 1", "source", "a = 2")).toBe("a = 2");
    expect(withField(hc, "a = 1", "namespace", "deck")).toEqual({ source: "a = 1", namespace: "deck" });
    expect(withField(hc, { source: "a = 1" }, "source", "a = 2")).toEqual({ source: "a = 2" });
    expect(s.byCode.get("_p")!.shorthand).toBe("content");
    const img = s.byCode.get("_img")!;
    expect(img.fields.find((f) => f.name === "source")!.code).toBeUndefined();
    expect(mainFields(img, {}).map((f) => f.name)).toEqual(["source"]);
  });

  it("a drawing's card shows its namespace (the name its geometry gets); other images don't", async () => {
    const { readFileSync } = await import("node:fs");
    const { readSchema, mainFields, isDrawingSource } = await import("../src/core/schema");
    const s = readSchema(JSON.parse(readFileSync("examples/demo/ym.schema.json", "utf8")));
    const base = s.byCode.get("_img")!;
    // ymprint's _img has a namespace field from this version on.
    const ns = { ...s.byCode.get("_hc")!.fields.find((f) => f.name === "namespace")!, description: "For a drawing: its geometry" };
    const img = { ...base, fields: [...base.fields, ns] };
    expect(isDrawingSource("_drawings/plate.svg")).toBe(true);
    expect(isDrawingSource("sub\\_drawings\\plate.SVG")).toBe(true);
    expect(isDrawingSource("images/plate.svg")).toBe(false);
    expect(isDrawingSource("_drawings/photo.png")).toBe(false);
    expect(mainFields(img, { source: "_drawings/plate.svg" }).map((f) => f.name)).toEqual(["source", "namespace"]);
    expect(mainFields(img, { src: "_drawings/plate.svg" }).map((f) => f.name)).toContain("namespace"); // the old spelling too
    expect(mainFields(img, { source: "photo.png" }).map((f) => f.name)).toEqual(["source"]);
    expect(mainFields(base, { source: "_drawings/plate.svg" }).map((f) => f.name)).toEqual(["source"]); // an older ymprint: no field
  });

  it("a _drawing card shows its namespace; an _img drawing converts to _drawing, but not one with a link", async () => {
    const { readFileSync } = await import("node:fs");
    const { readSchema, mainFields, imgAsDrawing, codeLanguage } = await import("../src/core/schema");
    const s = readSchema(JSON.parse(readFileSync("examples/demo/ym.schema.json", "utf8")));
    const img = s.byCode.get("_img")!;
    const ns = { ...s.byCode.get("_hc")!.fields.find((f) => f.name === "namespace")!, description: "Its geometry" };
    const drawing = { ...img, code: "_drawing", fields: [img.fields.find((f) => f.name === "source")!, ns] };
    expect(mainFields(drawing, { source: "plans/a.svg" }).map((f) => f.name)).toEqual(["source", "namespace"]);
    expect(codeLanguage("_drawing", "source")).toBeUndefined(); // a file, not code
    expect(codeLanguage("_py", "source")).toBe("python");
    expect(codeLanguage("_papermodels", "source", { type: "string", format: "path" })).toBeUndefined(); // a file
    expect(codeLanguage("_papermodels", "source", { type: "string" })).toBe("python");
    expect(imgAsDrawing({ src: "_drawings/a.svg", caption: "Plan", scale_ratio: 0.5, namespace: "plan" }))
      .toEqual({ source: "_drawings/a.svg", caption: "Plan", width_ratio: 0.5, namespace: "plan" });
    expect(imgAsDrawing({ source: "_drawings/a.svg", link: "https://example.com" })).toBeNull();
    expect(imgAsDrawing({ source: "photo.png" })).toBeNull();
  });

  it("an old ymprint's failure on a drawing says to upgrade", async () => {
    const { briefError } = await import("../src/editor/App");
    const log = "Block '_img' could not be rendered: UnidentifiedImageError: cannot identify image file 'Q:\\x\\_drawings\\plan-01.svg'";
    expect(briefError(log)).toMatch(/ymprint 0\.29 or later/);
    expect(briefError("Block '_img' could not be rendered: UnidentifiedImageError: cannot identify image file 'a.png'")).not.toMatch(/0\.29/);
  });
});

describe("the field palette", () => {
  it("ranks a field whose name starts with the query above a description match", async () => {
    const { rankFields } = await import("../src/editor/blockui/ObjectBody");
    const f = (name: string, description: string) => ({ name, title: name, description, kind: "text", required: false, role: "details" }) as any;
    const fields = [f("path", "Read the source from a .py file: a _data name or a path."), f("namespace", "Put the results under this name."), f("theme_color", "A dark colour")];
    expect(rankFields(fields, "name").map((x) => x.name)).toEqual(["namespace", "path"]);
    expect(rankFields(fields, "col").map((x) => x.name)).toEqual(["theme_color"]);
    expect(rankFields(fields, "").length).toBe(3);
  });
});
