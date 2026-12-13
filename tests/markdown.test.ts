import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { markdownRanges, toMarkdown } from "../src/core/inline";
import { readSchema } from "../src/core/schema";
import { parseYmDocument, serializeYmDocument } from "../src/core/yamlDoc";

const schema = readSchema(JSON.parse(readFileSync(join(__dirname, "../examples/demo/ym.schema.json"), "utf8")));
const show = (src: string) => markdownRanges(src).map((r) => `${r.cls}:${src.slice(r.from, r.to)}`);

describe("inline Markdown as written", () => {
  it("finds markers and the text they style", () => {
    expect(show("a **b** c")).toEqual(["mark:**", "bold:b", "mark:**"]);
    expect(show("*i* and `x = 1`")).toEqual(["mark:*", "italic:i", "mark:*", "mark:`", "code:x = 1", "mark:`"]);
    expect(show("**bold *both* here**")).toEqual(["mark:**", "bold:bold *both* here", "mark:*", "italic:both", "mark:*", "mark:**"]);
    expect(show("see [the **code**](https://x.org)")).toEqual(["mark:[", "link:the **code**", "mark:**", "bold:code", "mark:**", "url:](https://x.org)"]);
    expect(show("5 * 3 * 2 and \\*")).toEqual(["mark:\\"]);
    expect(show("**unclosed")).toEqual([]);
  });

  it("loads paragraphs, list items and headings with their markers, and saves them unchanged", () => {
    const src = "Notes on **steel**:\n  - Use *Grade 350W* and `phi = 0.9`; see [CSA S16](https://csa.ca).\n  - _ul:\n      - A **bold** item\n      - 5 * 3 * 2 = 30\n";
    const doc = parseYmDocument(src, schema);
    const texts = doc.blocks.map((b) => ("content" in b ? (b.content as any[]).map((c) => c.text).join("") : b.type));
    expect(texts).toContain("Notes on **steel**");
    expect(texts).toContain("Use *Grade 350W* and `phi = 0.9`; see [CSA S16](https://csa.ca).");
    expect(serializeYmDocument(doc)).toBe(src);
  });

  it("writes styled text that still arrives with markers, and plain text unescaped", () => {
    expect(toMarkdown([{ type: "text", text: "a ", styles: {} }, { type: "text", text: "b", styles: { bold: true } }])).toBe("a **b**");
    expect(toMarkdown([{ type: "text", text: "5 * 3 * 2", styles: {} }])).toBe("5 * 3 * 2");
  });
});
