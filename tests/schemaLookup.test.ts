import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSchema } from "../host-node/fsHost";

// `ym schema` stands in as a script that prints a marker schema.
let root: string;
const before = process.env.YM_CMD;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ymschema-"));
  const fake = join(root, "fake-ym.js");
  writeFileSync(fake, 'console.log(JSON.stringify({ title: "from ym schema" }))\n');
  process.env.YM_CMD = `${process.execPath} ${fake}`;
});
afterEach(() => {
  if (before === undefined) delete process.env.YM_CMD;
  else process.env.YM_CMD = before;
});
const put = (rel: string, text: string) => {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
};
const title = (s: unknown) => (s as { title?: string }).title;

describe("finding a document's schema", () => {
  it("uses the schema in the project's folder, whatever its name", async () => {
    put("job/job.ymprint.yml", "_data:\n");
    put("job/des.schema.json", JSON.stringify({ title: "des" }));
    const doc = put("job/calcs/beam.yml", "Beam: [x]\n");
    const r = await loadSchema(doc);
    expect(title(r.schema)).toBe("des");
    expect(r.from).toBe(join(root, "job", "des.schema.json"));
  });

  it("doesn't use a schema in a folder above the project", async () => {
    put("stray.schema.json", JSON.stringify({ title: "stray" }));
    put("job/job.ymprint.yml", "_data:\n");
    const doc = put("job/calcs/beam.yml", "Beam: [x]\n");
    expect(title((await loadSchema(doc)).schema)).toBe("from ym schema");
  });

  it("asks ym schema when the project's folder has two schema files", async () => {
    put("job/job.ymprint.yml", "_data:\n");
    put("job/a.schema.json", JSON.stringify({ title: "a" }));
    put("job/b.schema.json", JSON.stringify({ title: "b" }));
    expect(title((await loadSchema(put("job/beam.yml", "Beam: [x]\n"))).schema)).toBe("from ym schema");
  });

  it("outside a project, looks in the document's own folder only", async () => {
    put("loose/ym.schema.json", JSON.stringify({ title: "here" }));
    expect(title((await loadSchema(put("loose/note.yml", "Note: [x]\n"))).schema)).toBe("here");
    expect(title((await loadSchema(put("loose/sub/note.yml", "Note: [x]\n"))).schema)).toBe("from ym schema");
  });

  it("follows the document's modeline first", async () => {
    put("job/job.ymprint.yml", "_data:\n");
    put("job/des.schema.json", JSON.stringify({ title: "des" }));
    put("elsewhere/named.json", JSON.stringify({ title: "named" }));
    const doc = put("job/beam.yml", "# yaml-language-server: $schema=../elsewhere/named.json\nBeam: [x]\n");
    expect(title((await loadSchema(doc)).schema)).toBe("named");
  });
});

describe("a project with blocks made from partials", () => {
  it("asks ymprint with --project, over the schema file", async () => {
    // The fake `ym schema` echoes its arguments, so the test sees --project.
    const fake = join(root, "fake-ym.js");
    writeFileSync(fake, 'console.log(JSON.stringify({ title: process.argv.slice(2).join(" ") }))\n');
    put("job/job.ymprint.yml", "_data:\n  beam_check: partials/beam_check.yml\n_blocks:\n  _beamcheck: beam_check\n");
    put("job/ym.schema.json", JSON.stringify({ title: "stale file" }));
    const doc = put("job/calcs/beam.yml", "Beam: [x]\n");
    const r = await loadSchema(doc);
    expect(title(r.schema)).toBe(`schema --project ${join(root, "job")}`);
    expect(r.from).toMatch(/schema --project$/);
  });
});
