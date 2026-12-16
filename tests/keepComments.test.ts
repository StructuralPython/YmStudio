import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSchema } from "../src/core/schema";
import { parseYmDocument, serializeYmDocument, type EditorBlock } from "../src/core/yamlDoc";

const schema = readSchema(JSON.parse(readFileSync(join(__dirname, "../examples/demo/ym.schema.json"), "utf8")));

const FILE = `# yaml-language-server: $schema=ym.schema.json
_vars:
  span: 6 # metres
  load: 4.5
# The design section
Design:
  - The beam carries the floor. # checked by DC
  # Hand calc for the moment
  - _hc: |-
      M = load * span**2 / 8
  - _info: "Quoted on purpose"

Notes:
  - Last paragraph.
# end of file
`;

/** Loads FILE, lets 'edit' change the blocks, and saves with FILE as the original. */
function save(edit: (blocks: EditorBlock[]) => EditorBlock[] | void, front?: (f: string) => string) {
  const doc = parseYmDocument(FILE, schema);
  const blocks = edit(doc.blocks) ?? doc.blocks;
  return serializeYmDocument({ ...doc, front: front ? front(doc.front) : doc.front, blocks }, { original: FILE });
}
const para = (text: string): EditorBlock => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] as any });

describe("keeping the file's comments", () => {
  it("writes an unchanged document back as it was", () => {
    expect(save(() => {})).toBe(FILE);
  });

  it("keeps every comment when one paragraph changes, including that paragraph's own", () => {
    const out = save((b) => { b[1] = para("The beam carries the roof."); });
    expect(out).toContain("- The beam carries the roof. # checked by DC");
    for (const c of ["# metres", "# The design section", "# Hand calc for the moment", "# end of file"]) expect(out).toContain(c);
    expect(out).toContain('_info: "Quoted on purpose"');
    expect(out.match(/yaml-language-server/g)).toHaveLength(1);
  });

  it("keeps a comment with its block when a block is inserted before it", () => {
    const out = save((b) => { b.splice(2, 0, { type: "ym", props: { key: "_info", value: JSON.stringify("Inserted") } }); });
    expect(out).toMatch(/- _info: Inserted\n  # Hand calc for the moment\n  - _hc: \|-/);
  });

  it("drops a deleted block's comment", () => {
    const out = save((b) => b.filter((x) => !(x.type === "ym" && x.props.key === "_hc")));
    expect(out).not.toContain("Hand calc");
    expect(out).toContain("# checked by DC");
  });

  it("keeps front matter comments when another variable changes", () => {
    const out = save(() => {}, (f) => f.replace("load: 4.5", "load: 5"));
    expect(out).toContain("span: 6 # metres");
    expect(out).toContain("load: 5");
  });

  it("ignores an original that doesn't parse", () => {
    const doc = parseYmDocument(FILE, schema);
    expect(serializeYmDocument(doc, { original: "a: [" })).toContain("Design:");
  });
});

describe("comments in the Front matter tab", () => {
  it("shows the file's comments, and not the preamble", () => {
    const front = parseYmDocument(FILE, schema).front;
    expect(front).toBe("_vars:\n  span: 6 # metres\n  load: 4.5\n");
  });

  it("saves a comment written there, and one changed there", () => {
    const out = save(() => {}, (f) => f.replace("load: 4.5", "load: 4.5 # kN/m, factored").replace("# metres", "# m, clear span"));
    expect(out).toContain("  span: 6 # m, clear span\n  load: 4.5 # kN/m, factored\n");
    expect(out.startsWith("# yaml-language-server: $schema=ym.schema.json\n_vars:\n")).toBe(true);
  });

  it("saves a comment line above a key", () => {
    const out = save(() => {}, (f) => f.replace("  load:", "  # factored\n  load:"));
    expect(out).toContain("  span: 6 # metres\n  # factored\n  load: 4.5\n");
  });

  it("leaves an unchanged file as it was", () => {
    expect(save(() => {})).toBe(FILE);
  });

  it("keeps values, not comments, when a value changes", () => {
    const out = save(() => {}, (f) => f.replace("span: 6", "span: 7"));
    expect(out).toContain("  span: 7 # metres\n");
  });
});

describe("a file with anchors and aliases", () => {
  const DECK = `_doc:
  page-size: [1920, 1080]     # 1080p
  templates:
    hero:                     # first
      margins: &margins {top: 90, left: 120}
    content:
      margins: *margins
Intro:
  - First slide.
Next:
  - Second slide.
`;
  const load = () => parseYmDocument(DECK, schema);
  it("is saved unchanged when nothing changed", () => {
    const d = load();
    expect(serializeYmDocument(d, { original: DECK })).toBe(DECK);
  });
  it("keeps its anchors and flow style around an edit", () => {
    const d = load();
    const blocks = d.blocks.map((b) => (b.type === "paragraph" && JSON.stringify(b).includes("Second") ? { ...b, content: [{ type: "text", text: "Changed.", styles: {} }] } : b)) as EditorBlock[];
    const out = serializeYmDocument({ ...d, blocks }, { original: DECK });
    expect(out).toBe(DECK.replace("Second slide.", "Changed."));
  });
  it("keeps an alias when the section using it changes", () => {
    const d = load();
    const front = d.front.replace("content:\n      margins: *margins", "content:\n      margins: *margins\n      background: x.pdf");
    const out = serializeYmDocument({ ...d, front }, { original: DECK });
    expect(out).toContain("margins: &margins {top: 90, left: 120}");
    expect(out).toContain("background: x.pdf");
    expect(out).toContain("Intro:\n  - First slide.\nNext:\n  - Second slide.\n");
  });
});

describe("a part that changes between a mapping and a plain value", () => {
  it("adds no blank line after it", () => {
    // `Sub: A tagline.` then content at the slide's level: the editor holds that content
    // in the sub-section, so the slide's last item becomes a mapping.
    const text = "Slide:\n  - _slide: { layout: cover }\n  - Sub: A tagline.\n  - _frame: name\n  - Connor\nNext:\n  - Body\n";
    const out = serializeYmDocument(parseYmDocument(text, schema), { original: text });
    expect(out).toBe("Slide:\n  - _slide: { layout: cover }\n  - Sub:\n      - A tagline.\n      - _frame: name\n      - Connor\nNext:\n  - Body\n");
  });
  it("keeps the line break when the last item becomes a plain value", () => {
    const text = "Slide:\n  - _slide: { layout: cover }\n  - Sub:\n      - a\nNext:\n  - Body\n";
    const d = parseYmDocument(text, schema);
    const blocks = d.blocks.filter((b) => !(b.type === "heading" && JSON.stringify(b).includes('"Sub"'))) as EditorBlock[];
    expect(blocks.length).toBe(d.blocks.length - 1);
    // Kept the file's flow map, so this is the splice, not the plain text it falls back to.
    expect(serializeYmDocument({ ...d, blocks }, { original: text })).toBe("Slide:\n  - _slide: { layout: cover }\n  - a\nNext:\n  - Body\n");
  });
});

// Decks with content after a sub-section at the slide's level: the editor holds it in
// the sub-section, so that part is written its way (see core.test.ts).
const BESIDE_A_SUBSECTION = ["ymprint-all-in-one.yml"];
const blocksOf = (t: string) => JSON.stringify(parseYmDocument(t, schema).blocks, (k, v) => (k === "id" ? undefined : v));

describe("real decks are saved unchanged when nothing changed", () => {
  const decks = [
    join(__dirname, "../../ymprint/Examples/Slides/slides.yml"),
    join(__dirname, "../../Carousels/decks/20261215-ymprint/ymprint-all-in-one.yml"),
    ...readdirSync(join(__dirname, "../examples/demo")).filter((f) => f.endsWith(".yml")).map((f) => join(__dirname, "../examples/demo", f)),
  ];
  for (const path of decks) {
    it(path.split("/").slice(-2).join("/"), () => {
      let text: string;
      try { text = readFileSync(path, "utf8"); } catch { return; }
      const d = parseYmDocument(text, schema);
      const out = serializeYmDocument(d, { original: text });
      if (BESIDE_A_SUBSECTION.some((n) => path.endsWith(n))) {
        expect(blocksOf(out)).toBe(blocksOf(text));
        expect(serializeYmDocument(parseYmDocument(out, schema), { original: out })).toBe(out);
        expect(out).not.toMatch(/\n\n\n/);
      } else {
        expect(out).toBe(text);
      }
    });
    it(path.split("/").slice(-2).join("/") + ": an edit changes only its own line", () => {
      let text: string;
      try { text = readFileSync(path, "utf8"); } catch { return; }
      // Compared with what the editor saves unedited (the file itself, but for the parts above).
      if (BESIDE_A_SUBSECTION.some((n) => path.endsWith(n))) text = serializeYmDocument(parseYmDocument(text, schema), { original: text });
      const d = parseYmDocument(text, schema);
      const i = d.blocks.findIndex((b, n) => n > 0 && b.type === "paragraph" && JSON.stringify(b).length < 200);
      if (i < 0) return;
      const blocks = d.blocks.map((b, n) => (n === i ? { type: "paragraph", content: [{ type: "text", text: "Edited here.", styles: {} }] } : b)) as EditorBlock[];
      const out = serializeYmDocument({ ...d, blocks }, { original: text }).split("\n");
      const was = text.split("\n");
      const added = out.filter((l) => !was.includes(l)), removed = was.filter((l) => !out.includes(l));
      expect(added.map((l) => l.trim())).toEqual(["- Edited here."]);
      expect(removed.length, removed.join(" ⏎ ")).toBeLessThanOrEqual(3); // the edited paragraph, wrapped
    });
  }
});
