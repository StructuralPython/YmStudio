import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import docSchema from "./fixtures/ym.schema.json";
import newSchema from "./fixtures/ym-0.26.schema.json";
import { frontMatterSchema, withFonts, type FontChoice } from "../src/core/frontSchema";
import { checkYaml } from "../src/core/yamlCheck";
import { complete } from "../src/core/yamlComplete";
import { listFonts } from "../host-node/fsHost";

const FONTS: FontChoice[] = [
  { family: "House Serif", source: "project" },
  { family: "Inter", source: "bundled" },
  { family: "Helvetica", source: "PDF standard" },
  { family: "Ubuntu", source: "system" },
];

const options = (schema: any, text: string) => {
  const front = frontMatterSchema(schema);
  return complete(text, text.length, front.root, front.defs, "  ", true)?.options ?? [];
};
const labels = (schema: any, text: string) => options(schema, text).map((o) => o.label);

describe("font names in the font fields", () => {
  it("adds every listed font to an older schema's plain font fields", () => {
    // Before 0.26.1, font fields were plain strings (and `_style` was misshapen: #124).
    const schema = withFonts(docSchema as any, FONTS);
    expect(labels(schema, "_tablestyle:\n  headers:\n    text:\n      font: ")).toEqual(
      expect.arrayContaining(["House Serif", "Inter", "Helvetica", "Ubuntu"]),
    );
    const ubuntu = options(schema, "_tablestyle:\n  body:\n    text:\n      font: U").find((o) => o.label === "Ubuntu");
    expect(ubuntu?.description).toMatch(/Installed on this computer/);
  });

  it("adds this computer's fonts to the ones ymprint suggests, wherever a font is named", () => {
    const schema = withFonts(newSchema as any, FONTS);
    for (const text of [
      "_style:\n  body:\n    font: ",
      "_style:\n  headings:\n    font: ",
      "_style:\n  body:\n    bullets:\n      font: ",
      "_style:\n  styles:\n    small:\n      body:\n        font: ",
      "_style:\n  fonts:\n    fallback: ",
      "_style:\n  fonts:\n    substitute:\n      Calibri: ",
      "_tablestyle:\n  headers:\n    text:\n      font: ",
    ]) {
      const got = labels(schema, text);
      expect(got, text).toEqual(expect.arrayContaining(["Inter", "Inter-Bold", "Helvetica", "House Serif", "Ubuntu"]));
    }
    const by = (label: string) => options(schema, "_style:\n  body:\n    font: ").find((o) => o.label === label)?.description;
    expect(by("Inter")).toMatch(/every computer has/);
    expect(by("House Serif")).toMatch(/This project's font/);
    expect(by("Ubuntu")).toMatch(/Installed on this computer/);
    // Any other name is still a font.
    expect(checkYaml("_style:\n  body:\n    font: Anything Else\n", frontMatterSchema(schema))).toEqual([]);
    // ymprint's schema isn't changed in place.
    expect(JSON.stringify(newSchema)).not.toContain("House Serif");
  });

  it("leaves the schema alone with no fonts", () => {
    expect(withFonts(docSchema as any, [])).toBe(docSchema);
  });
});

describe("listing fonts with ym fonts", () => {
  let root: string;
  const before = process.env.YM_CMD;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ymfonts-"));
  });
  afterEach(() => {
    if (before === undefined) delete process.env.YM_CMD;
    else process.env.YM_CMD = before;
  });
  const fakeYm = (body: string) => {
    const fake = join(root, "fake-ym.js");
    writeFileSync(fake, body);
    process.env.YM_CMD = `${process.execPath} ${fake}`;
  };

  it("keeps the usable fonts, and asks once per project", async () => {
    const calls = join(root, "calls.txt");
    fakeYm(`
      require("fs").appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(" ") + "\\n");
      console.log(JSON.stringify({ fonts: [
        { family: "Ubuntu", source: "system", format: "TrueType .ttf", usable: true },
        { family: "Locked", source: "system", format: "TrueType .ttf", usable: false },
      ], suggestions: [] }));
    `);
    mkdirSync(join(root, "job", "a"), { recursive: true });
    writeFileSync(join(root, "job", "job.ymprint.yml"), "_data:\n");
    const first = await listFonts(join(root, "job", "calc.yml"));
    const second = await listFonts(join(root, "job", "a", "other.yml"));
    expect(first).toEqual([{ family: "Ubuntu", source: "system", format: "TrueType .ttf" }]);
    expect(second).toEqual(first);
    expect(readFileSync(calls, "utf8").trim().split("\n")).toEqual(["fonts --json"]);
  });

  it("gives none when ymprint is too old to list fonts", async () => {
    fakeYm('console.error("No such command \'fonts\'."); process.exit(2);\n');
    expect(await listFonts(join(root, "old", "calc.yml"))).toEqual([]);
  });
});
