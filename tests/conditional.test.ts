import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { readSchema } from "../src/core/schema";
import { blockKeyOrder, locateBlock, parseYmDocument, serializeYmDocument, type EditorBlock } from "../src/core/yamlDoc";

const schema = readSchema(JSON.parse(readFileSync(join(__dirname, "fixtures/ym.schema.json"), "utf8")));
const read = (text: string) => parseYmDocument(text, schema);
/** Saved as if edited: no original text to keep the formatting of. */
const fresh = (text: string) => serializeYmDocument(read(text));
/** Saved with the file's own text, as YmStudio saves a document it opened. */
const kept = (text: string) => serializeYmDocument(read(text), { original: text });

const DOC = `Checks:
  - _py:
      echo: false
      source: ratio = 0.8
  - _conditional:
      condition: ratio < 1.0 and kind == "beam"
      content:
        - "OK: ratio {{ ratio }}."
        - _hc: M = 3
        - Details:
            - Deeper text.
      else:
        _conditional_inner:
          condition: kind == "girder"
          content: Girder text.
  - After.
`;

/** A value as ymprint reads it: a string's trailing line break (from `>`) doesn't count. */
const value = (text: string): unknown => {
  const trim = (v: any): any => typeof v === "string" ? v.replace(/\s+$/, "") : Array.isArray(v) ? v.map(trim) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)])) : v;
  return trim(parse(text));
};

const cond = (blocks: EditorBlock[]) => blocks.find((b) => b.type === "ym" && b.props.key.startsWith("_conditional")) as Extract<EditorBlock, { type: "ym" }>;

describe("_conditional in the editor", () => {
  it("reads as a card holding its two clauses, each with its branch's blocks", () => {
    const c = cond(read(DOC).blocks);
    expect(JSON.parse(c.props.value)).toEqual({ condition: 'ratio < 1.0 and kind == "beam"' });
    const [then, otherwise] = c.children as any[];
    expect([then.type, then.props.branch, then.props.shape]).toEqual(["ymClause", "content", "list"]);
    expect([otherwise.props.branch, otherwise.props.shape]).toEqual(["else", "map"]);
    // A heading in a branch has the level it has in place: under h1, it is h2.
    expect(then.children.map((b: any) => b.type)).toEqual(["paragraph", "ym", "heading", "paragraph"]);
    expect(then.children[2].props.level).toBe(2);
    // A conditional in a branch is a card of its own.
    const inner = otherwise.children[0];
    expect(inner.props.key).toBe("_conditional_inner");
    expect(inner.children[0].props.shape).toBe("text");
  });

  it("saves back to the same value, and to the same text when unedited", () => {
    expect(value(fresh(DOC))).toEqual(value(DOC));
    expect(kept(DOC)).toBe(DOC);
  });

  it("writes an empty else as nothing, an empty content as null", () => {
    const doc = read(DOC);
    const c = cond(doc.blocks);
    (c.children![1] as any).children = [];
    (c.children![0] as any).children = [{ type: "paragraph", content: [] }];
    expect(parse(serializeYmDocument(doc)).Checks[1]._conditional).toEqual({ condition: 'ratio < 1.0 and kind == "beam"', content: null });
  });

  it("keeps a branch's shape while it still fits", () => {
    const text = "Checks:\n  - _conditional:\n      condition: ok\n      content: One line.\n      else:\n        _p: Fine.\n        _note: Note.\n";
    expect(kept(text)).toBe(text);
    // Two paragraphs no longer fit a string: a list.
    const doc = read(text);
    const then = cond(doc.blocks).children![0] as any;
    then.children.push({ type: "ym", props: { key: "_hrule", value: "null" } });
    expect((value(serializeYmDocument(doc)) as any).Checks[0]._conditional.content).toEqual(["One line.", { _hrule: null }]);
  });

  it("keeps a value a card can't show as a YAML card", () => {
    for (const value of ["{condition: ok, content: a, elif: b}", "{content: a}", "{condition: [1], content: a}", "just text"]) {
      const c = cond(read(`Checks:\n  - _conditional: ${value}\n`).blocks);
      expect(c.children).toBeUndefined();
    }
    const text = "Checks:\n  - _conditional: {condition: ok, content: a, elif: b}\n";
    expect(value(fresh(text))).toEqual(value(text));
  });

  it("takes a condition of true or false", () => {
    const text = "_conditional:\n  condition: true\n  content: Always.\n";
    expect(JSON.parse(cond(read(text).blocks).props.value)).toEqual({ condition: true });
    expect(kept(text)).toBe(text);
  });

  it("counts the blocks of both branches in order, as ymprint does", () => {
    const doc = read(DOC);
    let n = 0;
    const tag = (bs: EditorBlock[]) => bs.forEach((b: any) => { if (b.type === "ym") b.id = `b${n++}`; if (b.children) tag(b.children); });
    tag(doc.blocks);
    expect(blockKeyOrder(doc.blocks).map((k) => k.key)).toEqual(["_py", "_conditional", "_hc", "_conditional_inner"]);
    const inner = cond(doc.blocks).children![1] as any;
    expect(locateBlock(doc, "_conditional_inner", 1)).toBe(inner.children[0].id);
    expect(locateBlock(doc, "_hc", 1)).toBe((cond(doc.blocks).children![0] as any).children[1].id);
  });

  it("works at the top level too, where keys are made unique", () => {
    const text = "_conditional:\n  condition: a\n  content: A.\n_conditional_2:\n  condition: b\n  content:\n    - B.\n";
    expect(kept(text)).toBe(text);
    expect(value(fresh(text))).toEqual(value(text));
  });
});
