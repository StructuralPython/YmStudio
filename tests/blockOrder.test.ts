import { describe, expect, it } from "vitest";
import { blockOrder, placeOf, rangeOf, siblingFrom, stepFrom, withoutIds } from "../src/core/blockOrder";

const doc = [
  { id: "h", children: [] },
  { id: "l1", children: [{ id: "l1a" }, { id: "l1b", children: [{ id: "deep" }] }] },
  { id: "card" },
];

describe("command mode: blocks in reading order", () => {
  it("a block, then its children", () => {
    expect(blockOrder(doc)).toEqual(["h", "l1", "l1a", "l1b", "deep", "card"]);
  });
  it("Up and Down move one block, and stop at the ends", () => {
    const o = blockOrder(doc);
    expect(stepFrom(o, "l1", 1)).toBe("l1a");
    expect(stepFrom(o, "deep", 1)).toBe("card");
    expect(stepFrom(o, "card", 1)).toBe("card");
    expect(stepFrom(o, "h", -1)).toBe("h");
    expect(stepFrom(o, "gone", 1)).toBe("h");
    expect(stepFrom(o, "gone", -1)).toBe("card");
    expect(stepFrom([], "h", 1)).toBeNull();
  });
  it("where a deleted block goes back", () => {
    expect(placeOf("card", doc, null)).toEqual({ after: "l1" });
    expect(placeOf("h", doc, null)).toEqual({ before: "l1" });
    expect(placeOf("deep", [{ id: "deep" }], "l1b")).toEqual({ parent: "l1b" });
    expect(placeOf("only", [{ id: "only" }], null)).toEqual({ start: true });
  });
  it("a copy has no ids, to the deepest child", () => {
    const c = withoutIds({ id: "a", type: "p", children: [{ id: "b", type: "q", children: [] }] } as any) as any;
    expect(c.id).toBeUndefined();
    expect(c.children[0].id).toBeUndefined();
    expect(c.type).toBe("p");
  });
});

describe("rangeOf / siblingFrom", () => {
  const sibs = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  it("is the blocks between anchor and id, either way round", () => {
    expect(rangeOf(sibs, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeOf(sibs, "c", "a")).toEqual(["a", "b", "c"]);
  });
  it("is the block alone with no anchor or an anchor elsewhere", () => {
    expect(rangeOf(sibs, null, "c")).toEqual(["c"]);
    expect(rangeOf(sibs, "z", "c")).toEqual(["c"]);
  });
  it("steps among siblings, clamped", () => {
    expect(siblingFrom(sibs, "b", 1)).toBe("c");
    expect(siblingFrom(sibs, "d", 1)).toBe("d");
    expect(siblingFrom(sibs, "a", -1)).toBe("a");
  });
});

describe("folded blocks", () => {
  it("steps over a folded clause's blocks, but still lists them all for removal", async () => {
    const { blockOrder } = await import("../src/core/blockOrder");
    const doc = [{ id: "c", children: [{ id: "then", props: { collapsed: true }, children: [{ id: "p1" }] }, { id: "else", props: { collapsed: false }, children: [{ id: "p2" }] }] }];
    expect(blockOrder(doc, true)).toEqual(["c", "then", "else", "p2"]);
    expect(blockOrder(doc)).toEqual(["c", "then", "p1", "else", "p2"]);
  });
});
