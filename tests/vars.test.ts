import { describe, expect, it } from "vitest";
import { availableAt, complete, parsePath, partialAt, resolvePath } from "../src/core/vars";
import type { VarInfo, VarReport } from "../src/host/host";

const vars: VarInfo[] = [
  { name: "span", type: "int", repr: "6", source: "_vars", json: 6 },
  { name: "beam", type: "dict", repr: "{...}", source: "_vars", length: 2, children: [
    { name: "span", type: "float", repr: "6.0", step: "item" },
    { name: "supports", type: "list", repr: "['pin', 'roller']", step: "item", length: 2, children: [
      { name: "0", type: "str", repr: "pin", step: "index" },
      { name: "1", type: "str", repr: "roller", step: "index" },
    ] },
  ] },
  { name: "M_f", type: "Physical", repr: "18.000 kN·m", source: "_hc" },
  { name: "si", type: "module", repr: "forallpeople", source: "_py" },
  { name: "my key", type: "str", repr: "x" },
];

describe("$var paths", () => {
  it("parses ymprint's path forms", () => {
    expect(parsePath("$beam.supports[0]")).toEqual(["beam", "supports", "0"]);
    expect(parsePath("$beam['span']")).toEqual(["beam", "span"]);
    expect(parsePath("$loads.0")).toEqual(["loads", "0"]);
    expect(parsePath("$9bad")).toBeNull();
  });
  it("resolves paths, including negative indexes", () => {
    expect(resolvePath(vars, "$beam.supports[1]")?.repr).toBe("roller");
    expect(resolvePath(vars, "$beam.supports[-1]")?.repr).toBe("roller");
    expect(resolvePath(vars, "$beam['span']")?.repr).toBe("6.0");
    expect(resolvePath(vars, "$nope")).toBeUndefined();
  });
  it("completes names, then children, and skips modules", () => {
    expect(complete(vars, "$").map((c) => c.label)).toEqual(["span", "beam", "M_f", "my key"]);
    expect(complete(vars, "$b").map((c) => c.insert)).toEqual(["$beam"]);
    expect(complete(vars, "$beam.").map((c) => c.insert)).toEqual(["$beam.span", "$beam.supports"]);
    expect(complete(vars, "$beam.supports.").map((c) => c.insert)).toEqual(["$beam.supports[0]", "$beam.supports[1]"]);
    expect(complete(vars, "", undefined, "").map((c) => c.insert)[0]).toBe("span");
  });
  it("limits the top level to what exists at that point", () => {
    expect(complete(vars, "$", new Set(["span"])).map((c) => c.label)).toEqual(["span"]);
  });
  it("finds the partial path before the caret", () => {
    expect(partialAt("width $beam.sp", 14)).toEqual({ start: 6, partial: "$beam.sp" });
    expect(partialAt("no var", 6)).toBeNull();
  });
  it("knows which names a block can use, by key and order", () => {
    const report: VarReport = {
      vars, error: null,
      blocks: [
        { key: "_py", available: ["span", "beam"], defined: ["M_f"] },
        { key: "_hc", available: ["span", "beam", "M_f"], defined: [] },
      ],
    };
    expect([...availableAt(report, "_hc", 0)!].sort()).toEqual(["M_f", "beam", "span"]);
    expect(availableAt(report, "_py", 0)!.has("M_f")).toBe(false);
    expect(availableAt(report, "_hc", 3)).toBeUndefined();
  });
});

import { readVars, writeVars } from "../src/core/frontVars";
describe("_vars rows", () => {
  const front = "_doc:\n  body:\n    font: NotoSans\n_vars:\n  span: 6\n  bridge: Mill Creek\n  beam: {span: 6, supports: [pin, roller]}\n";
  it("reads values as YAML text", () => {
    expect(readVars(front)).toEqual([
      { name: "span", text: "6" },
      { name: "bridge", text: "Mill Creek" },
      { name: "beam", text: "{span: 6, supports: [pin, roller]}" },
    ]);
  });
  it("writes them back, keeping types and the other front matter keys", () => {
    const out = writeVars(front, [{ name: "span", text: "7.5" }, { name: "bridge", text: "'42'" }]);
    expect(out).toContain("font: NotoSans");
    expect(out).toContain("span: 7.5");
    expect(out).toContain("bridge: '42'"); // as typed
    expect(out).not.toContain("beam");
  });
  it("shows and keeps values as written, and the comments of entries not edited", () => {
    const f = "_vars:\n  span: 6.0   # m, the clear span\n  w: 12.5  # kN/m\n";
    expect(readVars(f)).toEqual([{ name: "span", text: "6.0" }, { name: "w", text: "12.5" }]);
    expect(writeVars(f, readVars(f))).toBe(f); // nothing changed: the file as it was
    const out = writeVars(f, [{ name: "span", text: "6.0" }, { name: "w", text: "14.0" }]);
    expect(out).toContain("span: 6.0   # m, the clear span"); // as written
    expect(out).toContain("w: 14.0 # kN/m");
    expect(writeVars(f, [{ name: "w", text: "12.5" }])).toBe("_vars:\n  w: 12.5  # kN/m\n");
    expect(writeVars(f, [{ name: "w", text: "12.5" }, { name: "span", text: "6.0" }])).toMatch(/w: 12\.5[^\n]*\n  span: 6\.0/);
  });
  it("drops _vars when no rows are left, and rejects bad YAML", () => {
    expect(writeVars(front, [])).not.toContain("_vars");
    expect(() => writeVars(front, [{ name: "x", text: "[1, 2" }])).toThrow();
  });
});

import { pathsIn, templateAt } from "../src/core/vars";
describe("{{ }} under the pointer", () => {
  const text = "The {{ bridge }} spans {{ beam.span }} m.";
  it("finds the template around an offset, braces included", () => {
    expect(templateAt(text, 8)).toEqual({ start: 4, end: 16, expr: "bridge" });
    expect(templateAt(text, 4)?.expr).toBe("bridge");
    expect(templateAt(text, 30)?.expr).toBe("beam.span");
    expect(templateAt(text, 18)).toBeNull();
  });
  it("reads the paths an expression uses, not filters or strings", () => {
    expect(pathsIn("M_f")).toEqual(["M_f"]);
    expect(pathsIn("M_f | round(2)")).toEqual(["M_f"]);
    expect(pathsIn("span * 2 + beam.supports[0]")).toEqual(["span", "beam.supports[0]"]);
    expect(pathsIn("'yes' if ok else 'no'")).toEqual(["ok"]);
    expect(pathsIn("max(a, b)")).toEqual(["a", "b"]);
  });
});

import { evaluationFor, normExpr } from "../src/core/vars";
describe("{{ }} results", () => {
  const report: VarReport = {
    vars: [], blocks: [], error: null,
    templates: {
      M_f: [
        { output: "{{ M_f }}", undefined: "'M_f' is undefined", where: "prose" },
        { output: "x", where: "<lambda>" },
        { output: "18.000 kN·m", where: "prose" },
      ],
    },
  };
  it("keys expressions the way the inspector does", () => {
    expect(normExpr("-  M_f   |  round(1) -")).toBe("M_f | round(1)");
  });
  const site = (over: Partial<import("../src/core/vars").TemplateSite>) => ({ text: "", pos: 0, dup: 0, nth: 0, ...over });
  it("falls back to the n-th prose occurrence, skipping block fields", () => {
    expect(evaluationFor(report, " M_f ", site({ nth: 0 }))?.undefined).toBeTruthy();
    expect(evaluationFor(report, "M_f", site({ nth: 1 }))?.output).toBe("18.000 kN·m");
    expect(evaluationFor(report, "M_f", site({ nth: 2 }))).toBeUndefined();
    expect(evaluationFor(report, "span", site({}))).toBeUndefined();
  });
  it("matches by line text and position, so a _p block can't shift it", () => {
    const line = "Plain bold {{ M_f }} & {{ span }} then {{ M_f }} again.";
    const r: VarReport = {
      vars: [], blocks: [], error: null,
      templates: {
        M_f: [
          { output: "0", where: "_p", text: "In a styled paragraph {{ M_f }}.", pos: 0 },
          { output: "1", where: "prose", text: line, pos: 0 },
          { output: "1b", where: "prose", text: line, pos: 2 },
          { output: "2", where: "prose", text: "Later {{ M_f }}.", pos: 0 },
          { output: "3", where: "prose", text: "Later {{ M_f }}.", pos: 0 },
        ],
      },
    };
    expect(evaluationFor(r, "M_f", site({ text: line, pos: 0 }))?.output).toBe("1");
    expect(evaluationFor(r, "M_f", site({ text: "Plain  bold {{ M_f }} &   {{ span }} then {{ M_f }} again.", pos: 2 }))?.output).toBe("1b");
    expect(evaluationFor(r, "M_f", site({ text: "Later {{ M_f }}.", dup: 1 }))?.output).toBe("3");
    expect(evaluationFor(r, "M_f", site({ text: "Typed since {{ M_f }}" }))).toBeUndefined();
  });
});

describe("_include partials", () => {
  it("leave a partial's blocks out of block matching", () => {
    const report: VarReport = {
      vars: [], error: null,
      blocks: [
        { key: "_py", available: [], defined: ["M_f"] },
        { key: "_py", available: ["M_f", "P"], defined: [], include: true },
        { key: "_py", available: ["M_f", "P", "Q"], defined: [] },
      ],
    };
    expect([...availableAt(report, "_py", 1)!]).toContain("Q");
    expect(availableAt(report, "_py", 2)).toBeUndefined();
  });
  it("leave a partial's text out of template matching", () => {
    const line = "Line {{ M_f }} here.";
    const report: VarReport = {
      vars: [], blocks: [], error: null,
      templates: { M_f: [
        { output: "1", where: "prose", text: line, pos: 0 },
        { output: "2", where: "_include", text: line, pos: 0 },
        { output: "3", where: "prose", text: line, pos: 0 },
      ] },
    };
    expect(evaluationFor(report, "M_f", { text: line, pos: 0, dup: 1, nth: 1 })?.output).toBe("3");
  });
});
