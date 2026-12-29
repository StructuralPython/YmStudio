import { describe, expect, it } from "vitest";
import { includeRefs, mergeParams } from "../src/editor/vars/includeParams";

const card = (value: unknown, key = "_include") => ({ type: "ym", props: { key, value: JSON.stringify(value) }, children: [] });

describe("include parameters", () => {
  it("finds every include card, nested ones and the long form too", () => {
    const blocks = [
      card("beam_check"),
      { type: "paragraph", children: [] },
      { type: "ym", props: { key: "_conditional", value: "{}" }, children: [{ type: "ymClause", children: [card({ path: "joist", with: { span: 4 } }, "_include_2")] }] },
      card({ path: "" }),
      card("x", "_py"),
    ];
    expect(includeRefs(blocks)).toEqual([
      { path: "beam_check", given: [], hasVars: false },
      { path: "joist", given: ["span"], hasVars: false },
    ]);
  });

  it("gives each name once, the first include's default, every partial that takes it", () => {
    const infos = new Map<string, any>([
      ["beam_check", { partials: [], error: null, params: [{ name: "span", default: 6, note: "m" }, { name: "w", default: 12.5, note: null }] }],
      ["joist", { partials: [], error: null, params: [{ name: "span", default: 4, note: "m, joist" }] }],
    ]);
    const out = mergeParams([{ path: "beam_check", given: [], hasVars: false }, { path: "joist", given: ["span"], hasVars: false }], infos);
    expect(out).toEqual([
      { name: "span", default: 6, note: "m", from: ["beam_check", "joist"], givenOnCard: true },
      { name: "w", default: 12.5, note: null, from: ["beam_check"], givenOnCard: false },
    ]);
  });
});
