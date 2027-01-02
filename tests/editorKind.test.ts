import { describe, expect, it } from "vitest";
import { editorKind } from "../src/editor/blockui/editorKind";

describe("editorKind", () => {
  it("gives the variable input to a $var in any field, so typing $ changes the editor", () => {
    expect(editorKind({}, "$header")).toBe("var");
    expect(editorKind({}, "[D]")).toBe("other"); // a YAML field (any type)
    expect(editorKind({ code: "yaml" }, "$x")).toBe("var");
    expect(editorKind({ code: "yaml" }, "a: 1")).toBe("code");
    expect(editorKind({ choices: [] }, "$x")).toBe("var");
    expect(editorKind({ choices: [] }, "EWP")).toBe("choices");
  });
  it("tells a YAML field from its $var, the case that lost the focus", () => {
    expect(editorKind({}, "$")).not.toBe(editorKind({}, ""));
  });
});
