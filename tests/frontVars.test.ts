import { describe, expect, it } from "vitest";
import { addVar, readVars, removeVar } from "../src/core/frontVars";

describe("addVar and removeVar", () => {
  it("adds one entry with its comment, keeping the other entries and their comments", () => {
    const front = "_doc: {title: B01}\n_vars:\n  loads: 3  # kN, from the plan\n";
    const out = addVar(front, "span", 6.0, "m, the clear span");
    expect(out).toContain("loads: 3  # kN, from the plan"); // as written
    expect(out).toMatch(/span: 6(\.0)? # m, the clear span/);
    expect(out).toContain("_doc: { title: B01 }");
    expect(readVars(out).map((r) => r.name)).toEqual(["loads", "span"]);
  });

  it("makes _vars when there is none, and takes it away with its last entry", () => {
    const out = addVar("", "w", 12.5, null);
    expect(out).toBe("_vars:\n  w: 12.5\n");
    expect(readVars(out)).toEqual([{ name: "w", text: "12.5" }]);
    expect(removeVar(out, "w").trim()).toBe("");
    expect(removeVar("_doc: {title: x}\n_vars: {w: 1}\n", "w")).not.toContain("_vars");
  });

  it("keeps the value as the partial writes it", () => {
    const out = addVar("", "span", 6, "m", "6.0");
    expect(out).toBe("_vars:\n  span: 6.0 # m\n");
    expect(addVar("", "kinds", ["pin"], null, "[ pin, roller ]")).toContain("kinds: [ pin, roller ]");
  });

  it("removing a name that isn't there changes nothing", () => {
    const front = "_vars:\n  span: 6  # m\n";
    expect(removeVar(front, "w")).toBe(front);
  });
});

describe("adding or removing a variable keeps the other lines as written", () => {
  const front = "_vars:\n  span: 6.0   # m, the clear span\n  w: 10.0     # kN/m, the factored load\n";
  it("keeps the comments' alignment when a variable is added after them", () => {
    expect(addVar(front, "phi", 0.9, null, "0.9")).toBe(front + "  phi: 0.9\n");
  });
  it("keeps them when one is removed", () => {
    expect(removeVar(front, "span")).toBe("_vars:\n  w: 10.0     # kN/m, the factored load\n");
  });
});
