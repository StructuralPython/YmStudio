import { describe, expect, it } from "vitest";
import { outsideRoot, resolvePath } from "../src/core/paths";

describe("data sources outside the project", () => {
  it("resolves a source's path from the project root", () => {
    expect(resolvePath("/p/proj", "data/loads.yml")).toBe("/p/proj/data/loads.yml");
    expect(resolvePath("/p/proj", "./data/loads.yml")).toBe("/p/proj/data/loads.yml");
    expect(resolvePath("/p/proj", "../shared/steel.yml")).toBe("/p/shared/steel.yml");
    expect(resolvePath("C:\\p\\proj", "../shared/steel.yml")).toBe("C:\\p\\shared\\steel.yml");
    expect(resolvePath("/p/proj", "/lib/steel.yml")).toBe("/lib/steel.yml");
  });

  it("says which are outside it", () => {
    expect(outsideRoot("data/loads.yml")).toBe(false);
    expect(outsideRoot("..data/x.yml")).toBe(false);
    expect(outsideRoot("../shared/steel.yml")).toBe(true);
    expect(outsideRoot("/lib/steel.yml")).toBe(true);
    expect(outsideRoot("D:/lib/steel.yml")).toBe(true);
  });
});
