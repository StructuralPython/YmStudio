import { readFileSync } from "node:fs";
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
