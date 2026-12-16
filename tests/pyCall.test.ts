import { describe, expect, it } from "vitest";
import { openCallAt } from "../src/core/pyCall";

const at = (s: string) => openCallAt(s.replace("|", ""), s.indexOf("|"));

describe("openCallAt", () => {
  it("finds the call's parenthesis", () => {
    expect(at("beam(6, |")).toBe(4);
    expect(at("m.isclose(1,\n    rel_tol=|")).toBe(9);
    expect(at("f(g(1), [2, 3], |")).toBe(1);
    expect(at("f(g(|")).toBe(3);
  });
  it("isn't fooled by a tuple or a closed call, and sees through a list argument", () => {
    expect(at("x = (1, |")).toBeNull();
    expect(at("f([1, |")).toBe(1);
    expect(at("f(1)|")).toBeNull();
    expect(at("|")).toBeNull();
  });
});
