import { join, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { noticesText, packageDir } from "../scripts/notices";

const nm = resolve("node_modules");

describe("third-party notices", () => {
  it("finds the package folder of a bundled module", () => {
    expect(packageDir(join(nm, "@blocknote", "core", "dist", "x.js"))).toBe(join(nm, "@blocknote", "core"));
    expect(packageDir(join(nm, "yaml", "dist", "index.js") + "?commonjs")).toBe(join(nm, "yaml"));
    expect(packageDir(join(nm, "a", "node_modules", "b", "i.js"))).toBe(join(nm, "a", "node_modules", "b"));
    expect(packageDir(resolve("src", "editor", "App.tsx"))).toBeNull();
    expect(sep.length).toBe(1);
  });

  it("lists BlockNote's source and includes license texts", () => {
    const text = noticesText(
      [join(nm, "@blocknote", "core"), join(nm, "yaml"), join(nm, "yaml")],
      [{ title: "Extra", text: "extra text" }],
    );
    expect(text).toContain("Mozilla Public License 2.0 components");
    expect(text).toContain("https://github.com/TypeCellOS/BlockNote");
    expect(text).toContain("Mozilla Public License Version 2.0");
    expect(text).toContain("BlockNote Core Third-Party Notices");
    expect(text.match(/^yaml \S+$/gm)).toHaveLength(1);
    expect(text).toContain("extra text");
  });
});
