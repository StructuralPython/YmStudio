import { describe, expect, it } from "vitest";
import { asInclude, fromInclude, readValue } from "../src/editor/blockui/IncludeBody";

describe("_include form values", () => {
  it("reads the short and long forms", () => {
    expect(asInclude("beam_check")).toEqual({ path: "beam_check" });
    expect(asInclude({ path: "a", namespace: "b1" })).toEqual({ path: "a", namespace: "b1" });
    expect(asInclude(null)).toEqual({});
  });
  it("writes the short form when only the partial is given", () => {
    expect(fromInclude({ path: "beam_check", with: {}, namespace: " " })).toBe("beam_check");
    expect(fromInclude({ path: "beam_check", with: { span: 6 } })).toEqual({ path: "beam_check", with: { span: 6 } });
    expect(fromInclude({ path: "a", namespace: "b1" })).toEqual({ path: "a", namespace: "b1" });
  });
  it("reads typed values as YAML does", () => {
    expect(readValue("6")).toBe(6);
    expect(readValue("true")).toBe(true);
    expect(readValue("W310x39")).toBe("W310x39");
    expect(readValue("$loads")).toBe("$loads");
    expect(readValue("  ")).toBeUndefined();
    expect(readValue("[1, 2")).toBe("[1, 2");
  });
});
