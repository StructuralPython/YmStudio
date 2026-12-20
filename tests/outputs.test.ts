import { describe, expect, it } from "vitest";
import { imageUrl, normalJson, PY_KEY, terminalText } from "../src/editor/OutputArea";

describe("output areas", () => {
  it("shows text as a terminal would: a carriage return starts its line over", () => {
    expect(terminalText("progress 1/3\rprogress 2/3\rprogress 3/3\ndone\n")).toBe("progress 3/3\ndone\n");
    expect(terminalText("abc\r")).toBe("abc");
    expect(terminalText("plain [kN]\n")).toBe("plain [kN]\n");
  });

  it("shows SVG as an image URL, never as markup", () => {
    const url = imageUrl("image/svg+xml", '<svg><script>alert(1)</script></svg>');
    expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(url).not.toContain("<");
    expect(imageUrl("image/png", "AAAA")).toBe("data:image/png;base64,AAAA");
  });

  it("compares a block's value however its JSON was spelled", () => {
    expect(normalJson('{ "source": "x = 1" }')).toBe(JSON.stringify({ source: "x = 1" }));
    expect(normalJson(undefined)).toBe("null");
  });

  it("knows a _py key from others", () => {
    expect(["_py", "_py#2"].every((k) => PY_KEY.test(k))).toBe(true);
    expect(["_pyx", "_p", "_hc"].some((k) => PY_KEY.test(k))).toBe(false);
  });
});

describe("HTML outputs", () => {
  it("are a script-free document that loads nothing and can't navigate away", async () => {
    const { htmlDocument } = await import("../src/editor/OutputArea");
    const doc = htmlDocument('<META HTTP-EQUIV="refresh" content="0;url=https://example.com"><table><tr><td>1</td></tr></table>');
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain('<base target="_blank">');
    expect(doc).not.toMatch(/refresh/i);
    expect(doc).toContain("<table><tr><td>1</td></tr></table>");
  });
});
