import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readDrawing, saveDrawing } from "../host-node/fsHost";

describe("drawing files", () => {
  it("saves a new drawing in _drawings/, named after the document, then over itself", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ym-draw-"));
    const doc = join(dir, "beam calc.yml");
    const a = await saveDrawing(doc, "<svg>1</svg>");
    const b = await saveDrawing(doc, "<svg>2</svg>");
    expect(a.source).toBe("_drawings/beam-calc-01.svg");
    expect(b.source).toBe("_drawings/beam-calc-02.svg");
    expect(await saveDrawing(doc, "<svg>3</svg>", a.source)).toEqual({ source: a.source });
    expect(await readFile(join(dir, a.source), "utf8")).toBe("<svg>3</svg>");
    expect(await readDrawing(doc, a.source)).toBe("<svg>3</svg>");
  });
  it("has no drawing for a missing file, and only reads and writes SVG", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ym-draw-"));
    const doc = join(dir, "r.yml");
    expect(await readDrawing(doc, "_drawings/none.svg")).toBeNull();
    await expect(readDrawing(doc, "r.yml")).rejects.toThrow(/SVG/);
    await expect(saveDrawing(doc, "<svg/>", "notes.txt")).rejects.toThrow(/SVG/);
  });
});
