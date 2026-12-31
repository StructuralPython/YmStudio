import { describe, expect, it } from "vitest";
import docSchema from "./fixtures/ym.schema.json";
import { frontMatterSchema, projectConfigSchema, isProjectConfig } from "../src/core/frontSchema";
import { checkYaml, nearest } from "../src/core/yamlCheck";
import { complete } from "../src/core/yamlComplete";

const front = frontMatterSchema(docSchema as any);
const project = projectConfigSchema(docSchema as any);
const labels = (text: string, s = front) => complete(text, text.length, s.root, s.defs, "  ", true)?.options.map((o) => o.label) ?? [];

describe("front matter schema", () => {
  it("offers the front-matter keys at the top", () => {
    expect(labels("")).toEqual(expect.arrayContaining(["_doc", "_style", "_tablestyle", "_vars", "_data", "_export"]));
    expect(labels("")).not.toContain("_build");
  });
  it("offers ymprint's own _doc settings", () => {
    expect(labels("_doc:\n  ")).toEqual(expect.arrayContaining(["landscape", "page-size"]));
  });
  it("offers a data entry's long form", () => {
    expect(labels("_data:\n  frame:\n    ")).toEqual(expect.arrayContaining(["path", "loader", "from"]));
    expect(labels("_data:\n  frame:\n    loader: ")).toEqual(expect.arrayContaining(["yaml", "json", "csv", "xlsx"]));
  });
  it("adds _build, _add and _render in a project config", () => {
    expect(labels("", project)).toEqual(expect.arrayContaining(["_build", "_add", "_render", "_data", "_style"]));
    expect(labels("", project)).not.toContain("_vars");
    expect(labels("_add:\n  documents:\n    ", project)).toEqual(["name", "data", "template", "notes"]);
    expect(labels("_render:\n  calc.yml:\n    ", project)).toEqual(["for_each", "as", "output", "key"]);
    expect(labels("_hooks:\n  ", project)).toEqual(["before_render", "on_context", "after_render", "before_add", "add_template", "after_add"]);
    expect(checkYaml("_hooks:\n  before_add: a.b\n  before_render: [a.c, a.d]\n", project)).toEqual([]);
    expect(checkYaml("_hooks:\n  before_rendr: a.b\n", project)[0].message).toContain("`before_render`");
    expect(isProjectConfig("/a/bridge.ymprint.yml")).toBe(true);
    expect(isProjectConfig("/a/calc.yml")).toBe(false);
  });
});

describe("checkYaml", () => {
  it("passes good front matter", () => {
    const text = "_doc:\n  landscape: true\n  page-size: [216, 279]\n_vars:\n  L: 6\n_data:\n  loads: loads.csv\n  frame:\n    path: f.json\n    loader: json\n";
    expect(checkYaml(text, front)).toEqual([]);
  });
  it("passes a partial's _choices and _choices_labels", () => {
    const text = "_vars:\n  region: \"\"\n_choices:\n  country:\n    Canada:\n      region: [BC]\n_choices_labels:\n  region: {BC: British Columbia}\n";
    expect(checkYaml(text, front)).toEqual([]);
    expect(checkYaml("_choices: places.yml\n", front)).toEqual([]);
  });

  it("names a misspelt key, its line and the nearest key", () => {
    const p = checkYaml("_vars:\n  a: 1\n_dco:\n  landscape: true\n", front);
    expect(p).toHaveLength(1);
    expect(p[0].line).toBe(3);
    expect(p[0].message).toContain("Did you mean `_doc`?");
  });
  it("checks nested keys and choices", () => {
    const p = checkYaml("_add:\n  documents:\n    nmae: x\n_data:\n  f:\n    path: a\n    loader: jsno\n", project);
    expect(p.map((x) => x.line)).toEqual([3]);
    expect(p[0].message).toContain("`name`");
    // A loader an app adds is allowed, so jsno isn't flagged.
  });
  it("flags a mapping where a value goes, and the reverse", () => {
    expect(checkYaml("_doc:\n  landscape:\n    a: 1\n", front)[0].message).toContain("not a mapping");
    expect(checkYaml("_build: docs/*.yml\n", project)[0].message).toContain("should be a mapping");
  });
  it("reports YAML syntax errors once", () => {
    const p = checkYaml("_doc:\n  a: [1\n", front);
    expect(p).toHaveLength(1);
    expect(p[0].message).toMatch(/^YAML/);
  });
  it("nearest", () => {
    expect(nearest("tempalte", ["name", "template"])).toBe("template");
    expect(nearest("zzz", ["name"])).toBeNull();
  });
});

describe("ymprint's style settings", () => {
  it("flags a setting ymprint would silently ignore", () => {
    const p = checkYaml("_doc:\n  landscpe: true\n_style:\n  default:\n    body:\n      font: Inter\n      sizee: 10\n", front);
    expect(p.map((x) => x.path)).toEqual(["_doc.landscpe", "_style.default.body.sizee"]);
    expect(p[0].message).toContain("ymprint would ignore it. Did you mean `landscape`?");
  });
  it("takes a setting by its alias or its name", () => {
    expect(checkYaml("_doc:\n  page-size: letter\n", front)).toEqual([]);
    expect(checkYaml("_doc:\n  page_size: letter\n", front)).toEqual([]);
  });
});

import { nextTrace, errorPlace } from "../src/editor/TracebackPanel";
describe("Traceback tab", () => {
  const e = (log: string) => ({ at: new Date(), log, brief: log, where: "", blockId: null });
  it("keeps only the current error, counting the same one again", () => {
    let t = nextTrace(null, e("A"));
    t = nextTrace(t, e("A"));
    expect([t.log, t.count]).toEqual(["A", 2]);
    t = nextTrace(t, e("B"));
    expect([t.log, t.count]).toEqual(["B", 1]);
  });
  it("says where", () => {
    expect(errorPlace({ block: "_hc", occurrence: 2 })).toBe("_hc (2nd)");
    expect(errorPlace({ line: 14 })).toBe("line 14");
    expect(errorPlace({ block: "_hc", include_chain: ["a.yml", "parts/loads.yml"] })).toBe("in loads.yml");
  });
});
