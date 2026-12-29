import { describe, expect, it } from "vitest";
import { asInclude, fieldText, fromInclude, readValue, varsNames } from "../src/editor/blockui/IncludeBody";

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
  it("writes vars, after the partial, and leaves it out when empty", () => {
    expect(Object.keys(fromInclude({ path: "a", with: { span: 6 }, vars: "$b01" }) as object)).toEqual(["path", "vars", "with"]);
    expect(fromInclude({ path: "a", vars: { span: 6 } })).toEqual({ path: "a", vars: { span: 6 } });
    expect(fromInclude({ path: "a", vars: "" })).toBe("a");
    expect(fromInclude({ path: "a", vars: undefined })).toBe("a");
  });
  it("knows the names vars gives: an inline mapping's, or a $var's from the last run", () => {
    expect(varsNames({ span: 6, kind: "beam" })).toEqual(new Set(["span", "kind"]));
    const known = [{ name: "b01", children: [{ name: "span" }] }, { name: "n" }];
    expect(varsNames("$b01", known)).toEqual(new Set(["span"]));
    expect(varsNames("$n", known)).toBeNull();
    expect(varsNames("$b01")).toBeNull(); // before a run
    expect(varsNames(undefined, known)).toBeNull();
  });
  it("reads typed values as YAML does", () => {
    expect(readValue("6")).toBe(6);
    expect(readValue("true")).toBe(true);
    expect(readValue("W310x39")).toBe("W310x39");
    expect(readValue("$loads")).toBe("$loads");
    expect(readValue("  ")).toBeUndefined();
    expect(readValue("[1, 2")).toBe("[1, 2");
  });
  it("keeps a parameter's text as typed while it reads as the value", () => {
    // Typing "Trail footwear": at "Trail " the value is "Trail", and the space stays.
    expect(fieldText("Trail ", "Trail")).toBe("Trail ");
    // Typing 10.2: at "10." the value is 10, and the point stays.
    expect(fieldText("10.", 10)).toBe("10.");
    expect(fieldText("", undefined)).toBe("");
    // A value changed elsewhere (the YAML, undo) replaces the text.
    expect(fieldText("10.", 12)).toBe("12");
    expect(fieldText("Trail ", "Coast")).toBe("Coast");
    expect(fieldText("x", undefined)).toBe("");
  });
});
