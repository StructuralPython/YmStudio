import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSchema } from "../src/core/schema";
import { parseYmDocument, serializeYmDocument } from "../src/core/yamlDoc";

const schema = readSchema(JSON.parse(readFileSync(join(__dirname, "../examples/demo/ym.schema.json"), "utf8")));

const PARTIAL = `# Bending check for a simply supported beam.
_vars:
  span: 6.0   # m, the clear span
  w: 10.0     # kN/m, the factored load
_content:
  - _py:
      echo: false
      source: |
        M_f = w * span**2 / 8
  - "Factored moment: M_f = {{ M_f }} kN·m for a {{ span }} m span."
`;

describe("a partial with its content under _content", () => {
  const doc = parseYmDocument(PARTIAL, schema);

  it("is edited as its content: a card and a paragraph, not one YAML card", () => {
    expect(doc.contentKey).toBe(true);
    expect(doc.blocks.map((b) => b.type)).toEqual(["ym", "paragraph"]);
    expect((doc.blocks[0] as any).props.key).toBe("_py");
    expect(doc.front).toContain("span: 6.0   # m, the clear span");
  });

  it("is written back as it was", () => {
    expect(serializeYmDocument(doc, { original: PARTIAL })).toBe(PARTIAL);
  });

  it("keeps _content when a paragraph is added", () => {
    const more = { ...doc, blocks: [...doc.blocks, { type: "paragraph", content: [{ type: "text", text: "Checked.", styles: {} }] } as any] };
    const text = serializeYmDocument(more, { original: PARTIAL });
    expect(text).toContain("_content:\n");
    const back = parseYmDocument(text, schema);
    expect(back.contentKey).toBe(true);
    expect(back.blocks.map((b) => b.type)).toEqual(["ym", "paragraph", "paragraph"]);
  });

  it("leaves a document with headings as it is", () => {
    const d = parseYmDocument("_vars:\n  x: 1\nBeam:\n  - text\n", schema);
    expect(d.contentKey).toBeUndefined();
  });
});

const WITH_CHOICES = `# A mailing address.
_vars:
  country: ""
  region: ""
_choices:
  country:
    Canada:
      region: [BC, ON]
_choices_labels:
  region: {BC: British Columbia, ON: Ontario}
_content:
  - "{{ region }}, {{ country }}"
`;

describe("a partial with _choices", () => {
  it("keeps _choices and _choices_labels in the front matter and edits the content", () => {
    const doc = parseYmDocument(WITH_CHOICES, schema);
    expect(doc.contentKey).toBe(true);
    expect(doc.blocks.map((b) => b.type)).toEqual(["paragraph"]);
    expect(doc.front).toContain("_choices:\n  country:");
    expect(doc.front).toContain("_choices_labels:");
    expect(serializeYmDocument(doc, { original: WITH_CHOICES })).toBe(WITH_CHOICES);
  });
});

describe("front matter spacing", () => {
  it("keeps the alignment of front matter comments when a variable is added", () => {
    const doc = parseYmDocument(PARTIAL, schema);
    const front = doc.front.replace("w: 10.0     # kN/m, the factored load\n", "w: 10.0     # kN/m, the factored load\n  phi: 0.9\n");
    const text = serializeYmDocument({ ...doc, front }, { original: PARTIAL });
    expect(text).toContain("  w: 10.0     # kN/m, the factored load\n  phi: 0.9\n");
  });
});
