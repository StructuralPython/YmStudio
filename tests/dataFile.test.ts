import { describe, expect, it } from "vitest";
import { looksLikeData } from "../src/core/dataFile";

describe("telling a data file from a document", () => {
  it("reads mappings of values as data", () => {
    expect(looksLikeData("floor:\n  D: 15\n  L: 40\n")).toBe(true);
    expect(looksLikeData("(1) D: {D: 1.0}\n(2) D + L: {D: 1.0, L: 1.0}\n")).toBe(true);
    expect(looksLikeData("FB0.0:\n  size: 3-2x12\n  beam: {spans: [10.8, 10.7], loads: [{dist: {w: 90}}]}\n")).toBe(true);
  });
  it("reads records and lists beside other values as data", () => {
    const joists = "source:\n  document: Guide\n  pages: [17, 76]\nnotes:\n  - Values are factored.\njoists:\n  - series: NI-20\n    depth: {in: 9.5, mm: 241.3}\n    reactions: []\n";
    expect(looksLikeData(joists)).toBe(true);
    expect(looksLikeData("- {series: NI-20, depth: 241}\n- {series: NI-40, depth: 302}\n")).toBe(true);
    expect(looksLikeData("sizes: [9.5, 11.875]\nnotes:\n  - Dressed sizes.\n")).toBe(true);
  });
  it("reads blocks, headings and front matter as a document", () => {
    expect(looksLikeData("Main floor girder:\n  - The girder carries the joists.\n")).toBe(false);
    expect(looksLikeData("_vars:\n  M: 1\n_content:\n  - _hc: |\n      S = b*d**2/6\n")).toBe(false);
    expect(looksLikeData("- A paragraph\n")).toBe(false);
    expect(looksLikeData("- _hc: |\n    M = w*l**2/8\n- Then:\n    - A paragraph under a heading\n")).toBe(false);
    expect(looksLikeData("Intro: A paragraph.\nLoads:\n  - Dead load.\n")).toBe(false);
    expect(looksLikeData("Report:\n  - A paragraph.\n  - Tables:\n    - {Item: 12.01, Location: Kitchen}\n    - {Item: 12.02, Location: Stairs}\n")).toBe(false);
    expect(looksLikeData("Loads:\n  - Dead load.\n  - _beam_b1: {span: 6}\nResults:\n  - Fine.\n")).toBe(false);
    expect(looksLikeData("")).toBe(false);
    expect(looksLikeData("Title: [unclosed\n")).toBe(false);
  });
});
