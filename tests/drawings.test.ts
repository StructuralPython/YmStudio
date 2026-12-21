import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { drawingRequest, listPdfs, readDrawing, saveDrawing } from "../host-node/fsHost";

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

describe("PDFs to draw over", () => {
  const project = async (config: boolean) => {
    const dir = await mkdtemp(join(tmpdir(), "ym-pdfs-"));
    const top = join(dir, "job");
    for (const d of ["arch", "calcs/_drawings", "calcs/old", ".hidden", "node_modules/x"]) await mkdir(join(top, d), { recursive: true });
    if (config) await writeFile(join(top, "job.ymprint.yml"), "");
    for (const f of ["arch/A-set.pdf", "arch/S-set.PDF", "calcs/beam.pdf", "calcs/site.pdf", "calcs/old/x.tmp.pdf", ".hidden/h.pdf", "node_modules/x/n.pdf"]) await writeFile(join(top, f), "%PDF");
    await writeFile(join(top, "calcs/beam.yml"), "B:\n  - x\n");
    return join(top, "calcs/beam.yml");
  };
  it("lists a project's PDFs, relative to the drawing, but not documents' own", async () => {
    const doc = await project(true);
    const { files } = await listPdfs(doc, null);
    expect(files).toEqual([
      { pdf: "../../arch/A-set.pdf", label: "arch/A-set.pdf" },
      { pdf: "../../arch/S-set.PDF", label: "arch/S-set.PDF" },
      { pdf: "../site.pdf", label: "calcs/site.pdf" },
    ]);
    // A saved drawing elsewhere: paths from its folder.
    expect((await listPdfs(doc, "plans/k.svg")).files[0].pdf).toBe("../../arch/A-set.pdf");
  });
  it("outside a project, looks in the folder above the document's", async () => {
    const doc = await project(false);
    expect((await listPdfs(doc, null)).files.map((f) => f.label)).toEqual(["arch/A-set.pdf", "arch/S-set.PDF", "calcs/site.pdf"]);
  });
  it("refuses what isn't a PDF, and requests it doesn't know", async () => {
    const doc = await project(true);
    await expect(drawingRequest(doc, null, "pages", { pdf: "../../calcs/beam.yml" })).rejects.toThrow(/isn't a PDF/);
    await expect(drawingRequest(doc, null, "delete", {})).rejects.toThrow(/doesn't know/);
  });
});
