import { describe, expect, it } from "vitest";
import { looksLikeData } from "../src/core/dataFile";

describe("telling a data file from a document", () => {
  it("reads mappings of values as data", () => {
    expect(looksLikeData("floor:\n  D: 15\n  L: 40\n")).toBe(true);
    expect(looksLikeData("(1) D: {D: 1.0}\n(2) D + L: {D: 1.0, L: 1.0}\n")).toBe(true);
    expect(looksLikeData("FB0.0:\n  size: 3-2x12\n  beam: {spans: [10.8, 10.7], loads: [{dist: {w: 90}}]}\n")).toBe(true);
  });
  it("reads blocks, headings and front matter as a document", () => {
    expect(looksLikeData("Main floor girder:\n  - The girder carries the joists.\n")).toBe(false);
    expect(looksLikeData("_vars:\n  M: 1\n_content:\n  - _hc: |\n      S = b*d**2/6\n")).toBe(false);
    expect(looksLikeData("- A paragraph\n")).toBe(false);
    expect(looksLikeData("")).toBe(false);
    expect(looksLikeData("Title: [unclosed\n")).toBe(false);
  });
});
