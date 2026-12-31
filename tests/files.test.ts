import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { configureUntitled, createFolder, deleteFile, movePath, discardUntitled, graphicsIn, isUntitled, listFolder, newDocument, openDocument, renameFile, saveDocumentAs } from "../host-node/fsHost";
import { dirName, joinPath } from "../src/core/paths";
import { score } from "../src/editor/QuickOpen";
import { partialName } from "../src/editor/ProjectPanel";

let root: string;
let scratch: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ymfiles-"));
  scratch = join(root, "Untitled");
  configureUntitled(scratch);
});

describe("new documents", () => {
  it("numbers untitled documents and marks them untitled", async () => {
    const a = await newDocument();
    const b = await newDocument();
    expect([a, b].map((p) => p.slice(scratch.length + 1))).toEqual(["Untitled-1.yml", "Untitled-2.yml"]);
    expect((await openDocument(a)).untitled).toBe(true);
    expect(isUntitled(join(root, "x.yml"))).toBe(false);
  });

  it("makes a named file, adding .yml and its folders, but never over an existing one", async () => {
    const p = await newDocument(join(root, "calcs", "beam"));
    expect(p).toBe(join(root, "calcs", "beam.yml"));
    expect(readFileSync(p, "utf8")).toBe("");
    await expect(newDocument(p)).rejects.toThrow(/already exists/);
  });
});

describe("Save As", () => {
  it("finds the _graphics images a document uses", () => {
    const text = "A:\n  - _img: {source: _graphics/a-01.png}\n  - _img:\n      source: ./_graphics/b 2.png\n  - see _graphics/c.jpg # here\n";
    expect(graphicsIn(text)).toEqual(["_graphics/a-01.png", "_graphics/b 2.png"]);
    expect(graphicsIn("not: [valid\n  _img: {source: _graphics/z.png}")).toEqual(["_graphics/z.png"]);
  });

  it("moves an untitled document with its images, and removes it", async () => {
    const from = await newDocument();
    mkdirSync(join(scratch, "_graphics"));
    writeFileSync(join(scratch, "_graphics", "Untitled-1-01.png"), "png");
    const text = "Doc:\n  - _img: {source: _graphics/Untitled-1-01.png}\n";
    const r = await saveDocumentAs(from, join(root, "out", "report"), text);
    expect(r.path).toBe(join(root, "out", "report.yml"));
    expect(readFileSync(r.path, "utf8")).toBe(text);
    expect(r.copied).toEqual(["_graphics/Untitled-1-01.png"]);
    expect(readFileSync(join(root, "out", "_graphics", "Untitled-1-01.png"), "utf8")).toBe("png");
    expect(existsSync(from)).toBe(false);
    expect(existsSync(join(scratch, "_graphics", "Untitled-1-01.png"))).toBe(false);
  });

  it("keeps a saved document where it was, and an image already at the target", async () => {
    mkdirSync(join(root, "a", "_graphics"), { recursive: true });
    mkdirSync(join(root, "b", "_graphics"), { recursive: true });
    writeFileSync(join(root, "a", "doc.yml"), "x");
    writeFileSync(join(root, "a", "_graphics", "p.png"), "old");
    writeFileSync(join(root, "b", "_graphics", "p.png"), "theirs");
    const r = await saveDocumentAs(join(root, "a", "doc.yml"), join(root, "b", "doc.yml"), "D:\n  - _img: {source: _graphics/p.png}\n");
    expect(r.copied).toEqual([]);
    expect(readFileSync(join(root, "b", "_graphics", "p.png"), "utf8")).toBe("theirs");
    expect(existsSync(join(root, "a", "doc.yml"))).toBe(true);
  });

  it("discards an empty untitled document but not an image another one uses", async () => {
    const a = await newDocument();
    const b = await newDocument();
    mkdirSync(join(scratch, "_graphics"));
    writeFileSync(join(scratch, "_graphics", "shared.png"), "png");
    writeFileSync(a, "A:\n  - _img: {source: _graphics/shared.png}\n");
    writeFileSync(b, "B:\n  - _img: {source: _graphics/shared.png}\n");
    writeFileSync(a.replace(/\.yml$/, ".pdf"), "%PDF");
    await discardUntitled(a);
    expect(existsSync(a)).toBe(false);
    expect(existsSync(a.replace(/\.yml$/, ".pdf"))).toBe(false);
    expect(existsSync(join(scratch, "_graphics", "shared.png"))).toBe(true);
    await discardUntitled(join(root, "not-untitled.yml")); // Never anything outside the untitled folder.
  });
});

describe("renaming and deleting", () => {
  it("renames in the same folder and keeps the extension", async () => {
    writeFileSync(join(root, "beam.yaml"), "a: 1\n");
    const to = await renameFile(join(root, "beam.yaml"), "girder");
    expect(to).toEqual({ path: join(root, "girder.yaml"), changes: [], notes: [] });
    expect(readFileSync(to.path, "utf8")).toBe("a: 1\n");
    expect(existsSync(join(root, "beam.yaml"))).toBe(false);
  });

  it("refuses folders in the name, and an existing file", async () => {
    writeFileSync(join(root, "a.yml"), "");
    writeFileSync(join(root, "b.yml"), "");
    await expect(renameFile(join(root, "a.yml"), "x/y")).rejects.toThrow(/can't be a file name/);
    await expect(renameFile(join(root, "a.yml"), "..")).rejects.toThrow(/can't be a file name/);
    await expect(renameFile(join(root, "a.yml"), "b")).rejects.toThrow(/already exists/);
    expect(existsSync(join(root, "a.yml"))).toBe(true);
  });

  it("deletes a file, through the trash when there is one, and never a folder", async () => {
    writeFileSync(join(root, "a.yml"), "");
    writeFileSync(join(root, "b.yml"), "");
    expect(await deleteFile(join(root, "a.yml"))).toEqual({ trashed: false, changes: [], notes: [] });
    expect(existsSync(join(root, "a.yml"))).toBe(false);
    const trashed: string[] = [];
    expect(await deleteFile(join(root, "b.yml"), async (p) => { trashed.push(p); })).toEqual({ trashed: true, changes: [], notes: [] });
    expect(trashed).toEqual([join(root, "b.yml")]);
    mkdirSync(join(root, "d"));
    await expect(deleteFile(join(root, "d"))).rejects.toThrow(/isn't a file/);
  });
});

describe("folders", () => {
  it("lists documents, not configs, hidden folders, build output or virtual environments", async () => {
    for (const f of ["b.yml", "a/c.yaml", "a/x.ymprint.yml", ".git/h.yml", "node_modules/m.yml", "build/r.yml", "_graphics/g.yml", "venv/v.yml", "notes.txt"]) {
      mkdirSync(join(root, "p", dirName(f)), { recursive: true });
      writeFileSync(join(root, "p", f), "");
    }
    writeFileSync(join(root, "p", "venv", "pyvenv.cfg"), "");
    const l = await listFolder(join(root, "p"));
    expect(l.files).toEqual(["a/c.yaml", "b.yml"]);
    expect(l.truncated).toBe(false);
  });

  it("lists every other file too, for the folder tree: data, configs, build output, images", async () => {
    for (const f of ["calc.yml", "data/a.json", "data/README.md", "p.ymprint.yml", "build/calc.pdf", "_graphics/g.png", "_graphics/g.yml", ".git/h", "node_modules/m.js", "venv/v.py"]) {
      mkdirSync(join(root, "q", dirName(f)), { recursive: true });
      writeFileSync(join(root, "q", f), "");
    }
    writeFileSync(join(root, "q", "venv", "pyvenv.cfg"), "");
    const l = await listFolder(join(root, "q"));
    expect(l.files).toEqual(["calc.yml"]);
    expect([...l.others].sort()).toEqual(["_graphics/g.png", "_graphics/g.yml", "build/calc.pdf", "data/a.json", "data/README.md", "p.ymprint.yml"].sort());
    expect([...l.dirs].sort()).toEqual(["_graphics", "build", "data"]);
  });

  it("lists every folder walked, empty ones too, for the folder tree", async () => {
    mkdirSync(join(root, "calcs", "empty"), { recursive: true });
    writeFileSync(join(root, "calcs", "a.yml"), "A: [x]\n");
    mkdirSync(join(root, "venv")); writeFileSync(join(root, "venv", "pyvenv.cfg"), "");
    mkdirSync(join(root, ".hidden"));
    expect((await listFolder(root)).dirs).toEqual(["calcs", "calcs/empty"]);
  });

  it("makes a folder, never over an existing one or with a bad name", async () => {
    expect((await createFolder(join(root, "a", "b"))).path).toBe(join(root, "a", "b"));
    expect(existsSync(join(root, "a", "b"))).toBe(true);
    await expect(createFolder(join(root, "a", "b"))).rejects.toThrow(/already exists/);
    await expect(createFolder(join(root, "a", "x?"))).rejects.toThrow(/can't be a folder name/);
  });

  it("moves files and folders outside a project, never onto another or into itself", async () => {
    mkdirSync(join(root, "notes"));
    writeFileSync(join(root, "notes", "a.yml"), "A: [x]\n");
    writeFileSync(join(root, "b.yml"), "B: [x]\n");
    const r = await movePath(join(root, "b.yml"), join(root, "notes", "b.yml"));
    expect(r).toEqual({ path: join(root, "notes", "b.yml"), changes: [], notes: [] });
    await movePath(join(root, "notes"), join(root, "calcs"));
    expect(readFileSync(join(root, "calcs", "a.yml"), "utf8")).toBe("A: [x]\n");
    writeFileSync(join(root, "c.yml"), "");
    await expect(movePath(join(root, "c.yml"), join(root, "calcs", "a.yml"))).rejects.toThrow(/already exists/);
    await expect(movePath(join(root, "calcs"), join(root, "calcs", "deeper"))).rejects.toThrow(/into itself/);
  });

  it("joins and splits paths with either separator", () => {
    expect(joinPath("C:\\work", "a/b.yml")).toBe("C:\\work\\a\\b.yml");
    expect(joinPath("/work/", "a/b.yml")).toBe("/work/a/b.yml");
    expect(dirName("C:\\work\\b.yml")).toBe("C:\\work");
    expect(dirName("/b.yml")).toBe("/");
  });
});

describe("Quick Open matching", () => {
  it("matches characters in order and prefers the file name", () => {
    expect(score("bm", "calcs/beam.yml")).not.toBeNull();
    expect(score("mb", "calcs/beam.yml")).toBeNull();
    expect(score("beam", "x/beam.yml")!).toBeLessThan(score("beam", "beam-notes/zz.yml")!);
  });
});

describe("partials", () => {
  it("names a partial from its file, as ymprint does", () => {
    expect(partialName("lib/mr_calc.yml")).toBe("mr_calc");
    expect(partialName("lib\\mr-calc.yaml")).toBe("mr_calc");
    expect(partialName("2span")).toBe("_2span");
    expect(partialName("  ")).toBe("name");
  });
});

describe("file checks off the main thread", () => {
  it("finds the project config above a folder, asynchronously", async () => {
    const { projectConfigAbove } = await import("../host-node/fsHost");
    const root = mkdtempSync(join(tmpdir(), "ym-cfg-"));
    mkdirSync(join(root, "a", "b"), { recursive: true });
    writeFileSync(join(root, "a", "x.ymprint.yml"), "");
    const found = projectConfigAbove(join(root, "a", "b"));
    expect(found).toBeInstanceOf(Promise);
    expect(await found).toBe(join(root, "a", "x.ymprint.yml"));
  });
  it("sees a module changed since the daemon started, asynchronously", async () => {
    const { pythonChangedSince } = await import("../host-node/workers");
    const root = mkdtempSync(join(tmpdir(), "ym-py-"));
    writeFileSync(join(root, "calc.py"), "x = 1\n");
    expect(await pythonChangedSince(root, Date.now() + 60_000)).toBe(false);
    expect(await pythonChangedSince(root, 0)).toBe(true);
    expect(await pythonChangedSince(join(root, "missing"), 0)).toBe(false);
  });
});
