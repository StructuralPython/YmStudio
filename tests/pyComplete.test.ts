import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// py_complete.py without Jedi: the fallback YmStudio uses when ymprint's Python lacks it.
const python = ["python3", "python"].find((p) => spawnSync(p, ["--version"]).status === 0);
const script = join(__dirname, "../host-node/py_complete.py");

function ask(...requests: object[]): any[] {
  // Jedi is made unimportable, so the fallback runs even where it is installed.
  const r = spawnSync(python!, ["-I", "-c", `import sys; sys.modules["jedi"] = None; sys.argv = ["x"]; exec(open(${JSON.stringify(script)}).read())`], {
    input: requests.map((q, i) => JSON.stringify({ id: i + 1, ...q })).join("\n") + "\n",
    encoding: "utf8",
  });
  return r.stdout.trim().split("\n").map((l) => JSON.parse(l));
}

describe.skipIf(!python)("Python completions without Jedi", () => {
  it("offers the names the code defines, keywords and builtins, and a module's attributes", () => {
    const [ready, names, attrs, other] = ask(
      { source: "import math\nspan = 6\nsp", line: 3, column: 2 },
      { source: "import math\nmath.sq", line: 2, column: 7 },
      { source: "x = 1\nx.re", line: 2, column: 4 },
    );
    expect(ready).toMatchObject({ event: "ready", jedi: false });
    expect(names.items.map((i: any) => i.name)).toEqual(["span"]);
    expect(attrs.items).toEqual([{ name: "sqrt", complete: "rt", type: "function", description: "" }]);
    expect(other.items).toEqual([]);
  });

  it("reads code that doesn't parse yet line by line", () => {
    const [, r] = ask({ source: "beam_len = 3\nif beam_len >\nbea", line: 3, column: 3 });
    expect(r.items.map((i: any) => i.name)).toEqual(["beam_len"]);
  });

  it("gives the signature of the call the cursor is in, and the parameter it is at", () => {
    const sig = (source: string) => ask({ kind: "signatures", source, line: source.split("\n").length, column: source.split("\n").pop()!.length })[1].items;
    expect(sig("def beam(span, load, E=200000):\n    pass\nbeam(6, ")).toEqual([{ name: "beam", params: ["span", "load", "E=200000"], active: 1, doc: "" }]);
    expect(sig("def beam(span, load, E=200000):\n    pass\nbeam(6, E=")[0].active).toBe(2);
    expect(sig("import math\nmath.isclose(1, 2, rel_tol=")[0]).toMatchObject({ name: "isclose", active: 2, params: ["a", "b", "rel_tol=1e-09", "abs_tol=0.0"] });
    expect(sig("print([1, 2], 3, ")[0]).toMatchObject({ name: "print", active: 0 });
    expect(sig("x = (1, ")).toEqual([]);
    expect(sig("unknown(1, ")).toEqual([]);
  });
});
