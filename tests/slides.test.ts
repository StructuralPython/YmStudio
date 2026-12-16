import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { readSchema } from "../src/core/schema";
import { parseYmDocument, serializeYmDocument, type EditorBlock } from "../src/core/yamlDoc";
import {
  deckLayouts, isDeck, previewFrames, readSlides, relayout, sendToFrame, slideAt, slideMoveTarget, withLayout,
  type Entry, type FlatBlock, type Rewrite,
} from "../src/core/slides";
import docSchema from "./fixtures/ym-0.26.schema.json";

const schema = readSchema(docSchema as any);

const DECK = `_doc:
  slides: true
  page-size: [960, 540]
  layouts:
    code-right:
      title: [0, 0, 1, 0.2]
      text: [0, 0.25, 0.4, 0.75]
      code: {box: [0.45, 0.25, 0.55, 0.75], valign: middle}
Cover:
  - Alpha
Two sides:
  - _slide: two-column
  - Left one
  - Left two
  - _frame: right
  - Right one
Code:
  - _slide: code-right
  - Words
  - _frame: code
  - _code: print(1)
`;

/** The document's blocks with ids (b0, b1, …), as the editor has them. */
function load(text: string) {
  const doc = parseYmDocument(text, schema);
  const blocks = doc.blocks.map((b, i) => ({ ...b, id: `b${i}` })) as (EditorBlock & { id: string })[];
  const flat: FlatBlock[] = blocks.map((b: any) => ({
    id: b.id, type: b.type, level: b.props?.level, key: b.props?.key, value: b.props?.value,
    text: b.type === "heading" ? b.content.map((c: any) => c.text).join("") : undefined,
  }));
  return { doc, blocks, flat };
}
const idOf = (blocks: any[], text: string) =>
  blocks.find((b) => (b.content ?? []).some((c: any) => c.text === text) || b.props?.value === JSON.stringify(text))!.id;

/** A slide's content as ymprint reads it: each paragraph its own item. */
function content(text: string, title: string): unknown[] {
  const v = parse(text)[title];
  return (Array.isArray(v) ? v : [v]).flatMap((x: unknown) => (typeof x === "string" ? x.split("\n").map((l) => l.trim()).filter(Boolean) : [x]));
}

/** The document after a slide's content is replaced by a rewrite's entries. */
function apply(text: string, slideIndex: number, r: Rewrite, layoutTo?: string, nested = false): string {
  if ("error" in r) throw new Error(r.error);
  const { doc, blocks, flat } = load(text);
  const layouts = deckLayouts(doc.front);
  const slide = readSlides(flat, layouts, nested)[slideIndex];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const content = new Set(slide.items.map((it) => it.id));
  const at = blocks.findIndex((b) => content.has(b.id));
  const rest = blocks.filter((b) => !content.has(b.id));
  const made = r.entries.map((e: Entry) => ("id" in e ? byId.get(e.id)! : ({ type: "ym", props: { key: "_frame", value: JSON.stringify(e.frame) } } as any)));
  const insertAt = at < 0 ? rest.length : rest.findIndex((b) => b.id === blocks[at - 1].id) + 1;
  rest.splice(insertAt, 0, ...made);
  if (layoutTo && slide.slideBlockId) {
    const s = rest.find((b) => b.id === slide.slideBlockId) as any;
    s.props = { ...s.props, value: JSON.stringify(withLayout(JSON.parse(s.props.value), layoutTo)) };
  }
  return serializeYmDocument({ ...doc, blocks: rest }, { original: text });
}

describe("reading a deck", () => {
  it("finds the slides, their layouts and each block's frame", () => {
    const { doc, blocks, flat } = load(DECK);
    expect(isDeck(doc.front)).toBe(true);
    expect(isDeck("_doc:\n  page-size: a4\n")).toBe(false);
    const layouts = deckLayouts(doc.front);
    expect(Object.keys(layouts)).toEqual(["default", "title", "two-column", "code-right"]);
    expect(layouts["code-right"][2]).toEqual({ name: "code", box: [0.45, 0.25, 0.55, 0.75], valign: "middle" });
    const slides = readSlides(flat, layouts);
    expect(slides.map((s) => [s.title, s.layout])).toEqual([["Cover", "default"], ["Two sides", "two-column"], ["Code", "code-right"]]);
    expect(slides[1].items.map((it) => [it.frame, it.directive])).toEqual([["left", false], ["left", false], ["right", true], ["right", false]]);
    expect(slideAt(slides, idOf(blocks, "Right one"))?.frame).toBe("right");
    expect(slideAt(slides, slides[1].headingId)?.frame).toBeNull();
  });

  it("uses the layouts a render reported, in fractions of the content box", () => {
    const map = { layouts: { wide: { frames: [{ name: "body", box: [0, 0, 1, 900], fraction: [0, 0, 1, 0.9], valign: "top", overflow: "shrink" }] } }, pages: [] };
    expect(deckLayouts("", map as any).wide[0].box).toEqual([0, 0, 1, 0.9]);
    // A deck by its config: no `slides: true` in the document, but the render had slides.
    expect(isDeck("", map as any)).toBe(true);
  });
});

describe("sending blocks to another frame", () => {
  const slideOf = (text: string, i: number, nested = false) => {
    const { doc, blocks, flat } = load(text);
    const layouts = deckLayouts(doc.front);
    return { slide: readSlides(flat, layouts, nested)[i], layouts, blocks };
  };

  it("Ctrl ] puts a block at the start of the next frame, writing the _frame line before it", () => {
    const { slide, layouts, blocks } = slideOf(DECK, 1);
    const out = apply(DECK, 1, sendToFrame(slide, [idOf(blocks, "Left two")], "next", layouts));
    expect(content(out, "Two sides")).toEqual([{ _slide: "two-column" }, "Left one", { _frame: "right" }, "Left two", "Right one"]);
  });

  it("Ctrl [ puts it at the end of the previous frame, and drops a frame left empty", () => {
    const { slide, layouts, blocks } = slideOf(DECK, 1);
    const out = apply(DECK, 1, sendToFrame(slide, [idOf(blocks, "Right one")], "prev", layouts));
    expect(content(out, "Two sides")).toEqual([{ _slide: "two-column" }, "Left one", "Left two", "Right one"]);
  });

  it("moving the first frame's content out keeps the default frame needing no line", () => {
    const { slide, layouts, blocks } = slideOf(DECK, 1);
    const out = apply(DECK, 1, sendToFrame(slide, [idOf(blocks, "Left one"), idOf(blocks, "Left two")], "next", layouts));
    expect(content(out, "Two sides")).toEqual([{ _slide: "two-column" }, { _frame: "right" }, "Left one", "Left two", "Right one"]);
  });

  it("sends to a frame by name, and says when there is no frame that way", () => {
    const { slide, layouts, blocks } = slideOf(DECK, 2);
    const r = sendToFrame(slide, [idOf(blocks, "Words")], "code", layouts);
    expect(content(apply(DECK, 2, r), "Code")).toEqual([{ _slide: "code-right" }, { _frame: "code" }, { _code: "print(1)" }, "Words"]);
    expect(sendToFrame(slide, [idOf(blocks, "Words")], "prev", layouts)).toEqual({ error: "text is the first frame of code-right." });
    expect(sendToFrame(slide, [idOf(blocks, "Words")], "nope", layouts)).toEqual({ error: "code-right has no frame nope." });
  });

  it("on a slide with no layout, writes no _frame line (one frame)", () => {
    const { slide, layouts, blocks } = slideOf(DECK, 0);
    expect(sendToFrame(slide, [idOf(blocks, "Alpha")], "next", layouts)).toEqual({ error: "body is the last frame of default." });
  });

  it("with an older ymprint, keeps a sub-section in its frame, and puts its frame last", () => {
    const text = "_doc:\n  slides: true\nS:\n  - _slide: two-column\n  - A\n  - B\n  - More:\n    - C\n";
    const { slide, layouts, blocks } = slideOf(text, 0);
    expect("error" in sendToFrame(slide, [idOf(blocks, "C")], "next", layouts)).toBe(true);
    const out = apply(text, 0, sendToFrame(slide, [idOf(blocks, "A")], "next", layouts));
    expect(content(out, "S")).toEqual([{ _slide: "two-column" }, { _frame: "right" }, "A", { _frame: "left" }, "B", { More: ["C"] }]);
  });
});

describe("with ymprint 0.28, which reads _frame anywhere in a slide", () => {
  const SUB = "_doc:\n  slides: true\nS:\n  - _slide: two-column\n  - A\n  - More:\n    - B\n    - C\n";
  const slideOf = (text: string) => {
    const { doc, blocks, flat } = load(text);
    const layouts = deckLayouts(doc.front);
    return { slide: readSlides(flat, layouts, true)[0], layouts, blocks };
  };

  it("reads a _frame line in a sub-section as starting a frame", () => {
    const text = "_doc:\n  slides: true\nS:\n  - _slide: two-column\n  - A\n  - More:\n    - B\n    - _frame: right\n    - C\n";
    const { slide } = slideOf(text);
    expect(slide.items.map((it) => [it.frame, it.directive, it.sub])).toEqual([
      ["left", false, false], ["left", false, false], ["left", false, false], ["right", true, false], ["right", false, false],
    ]);
  });

  it("sends a block in a sub-section to another frame, writing the _frame line in the sub-section", () => {
    const { slide, layouts, blocks } = slideOf(SUB);
    const out = apply(SUB, 0, sendToFrame(slide, [idOf(blocks, "C")], "next", layouts), undefined, true);
    expect(content(out, "S")).toEqual([{ _slide: "two-column" }, "A", { More: ["B", { _frame: "right" }, "C"] }]);
  });

  it("lets two frames hold sub-headings", () => {
    const text = "_doc:\n  slides: true\nS:\n  - _slide: two-column\n  - One:\n    - a\n    - _frame: right\n  - Two:\n    - b\n";
    const { slide, layouts, blocks } = slideOf(text);
    const r = sendToFrame(slide, [idOf(blocks, "a")], "next", layouts);
    expect("error" in r).toBe(false);
  });
});

describe("changing a slide's layout", () => {
  it("keeps frames of the same name, maps the rest by order, and says what moved", () => {
    const { doc, flat } = load(DECK);
    const layouts = deckLayouts(doc.front);
    const slide = readSlides(flat, layouts)[1];
    const r = relayout(slide, "code-right", layouts);
    expect("error" in r ? r.error : r.note).toBe("Layout code-right: left → text, right → code");
    const out = apply(DECK, 1, r, "code-right");
    expect(content(out, "Two sides")).toEqual([{ _slide: "code-right" }, "Left one", "Left two", { _frame: "code" }, "Right one"]);
    const preview = previewFrames(slide, "default", layouts)!;
    expect(new Set(preview.values())).toEqual(new Set(["body"]));
    expect(content(apply(DECK, 1, relayout(slide, "default", layouts), "default"), "Two sides")).toEqual([{ _slide: "default" }, "Left one", "Left two", "Right one"]);
  });

  it("keeps a _slide mapping's other settings", () => {
    expect(withLayout({ layout: "title", template: "closing" }, "two-column")).toEqual({ layout: "two-column", template: "closing" });
    expect(withLayout("title", "two-column")).toBe("two-column");
  });
});

describe("moving slides", () => {
  it("finds where a slide's blocks go to move up or down", () => {
    const { doc, flat } = load(DECK);
    const slides = readSlides(flat, deckLayouts(doc.front));
    expect(slideMoveTarget(slides, 1, -1)).toEqual({ ref: slides[0].headingId, place: "before" });
    expect(slideMoveTarget(slides, 1, 1)).toEqual({ ref: slides[2].blockIds.at(-1), place: "after" });
    expect(slideMoveTarget(slides, 2, 1)).toBeNull();
  });
});
