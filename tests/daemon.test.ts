import { existsSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addToProject, buildProject, previewPdf, projectInfo, renderPdf, stopWorkers } from "../host-node/fsHost";
import { configureTools } from "../host-node/tools";

const fixtures = join(__dirname, "fixtures");
const node = (script: string) => `${process.execPath} ${join(fixtures, script)}`;
const saved = { ...process.env };
let dir: string, log: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ymdaemon-"));
  log = join(dir, "calls.log");
  writeFileSync(log, "");
  process.env.FAKE_YM_LOG = log;
  process.env.YM_CMD = node("fake-ym.mjs");
  process.env.YM_PYTHON = node("fake-py.mjs");
  writeFileSync(join(dir, "note.yml"), "Title:\n  - text\n");
});
afterEach(() => {
  stopWorkers();
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  configureTools({});
});
const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
// A daemon starts in a local folder until it says whether it serves any folder; these fakes (ymprint 0.21–0.22) don't, so it starts again in the document's.
const firstStart = () => `daemon start ${realpathSync(tmpdir())}`;

describe("rendering through the ym daemon", () => {
  it("starts the daemon once and renders through it", async () => {
    const doc = join(dir, "note.yml");
    const a = await renderPdf(doc);
    const b = await renderPdf(doc);
    expect(a.ok && b.ok).toBe(true);
    expect(a.ok && a.via).toBe("daemon");
    expect(calls()).toEqual([firstStart(), `daemon start ${dir}`, "daemon render", "daemon render"]);
    expect(existsSync(join(dir, "note.pdf"))).toBe(true);
  });

  it("returns the daemon's account of a failed render", async () => {
    writeFileSync(join(dir, "bad.yml"), "x");
    const r = await renderPdf(join(dir, "bad.yml"));
    expect(r.ok).toBe(false);
    expect(r.log).toContain("Block '_p' is wrong");
  });

  it("uses convert when the ym command has no daemon, and stops asking", async () => {
    process.env.FAKE_YM_MODE = "old";
    const doc = join(dir, "note.yml");
    const a = await renderPdf(doc);
    await renderPdf(doc);
    expect(a.ok && a.via).toBe("convert");
    expect(calls()).toEqual(["convert", "convert"]);
  });

  it("falls back to convert when the daemon dies mid-render, then starts a new one", async () => {
    process.env.FAKE_YM_MODE = "crash";
    const doc = join(dir, "note.yml");
    const a = await renderPdf(doc);
    expect(a.ok && a.via).toBe("convert");
    process.env.FAKE_YM_MODE = "daemon";
    const b = await renderPdf(doc);
    expect(b.ok && b.via).toBe("daemon");
    expect(calls()).toEqual([firstStart(), `daemon start ${dir}`, "daemon render", "convert", `daemon start ${dir}`, "daemon render"]);
  });

  it("restarts the daemon for another folder, and when the folder's Python changes", async () => {
    const other = mkdtempSync(join(tmpdir(), "ymdaemon-other-"));
    writeFileSync(join(other, "b.yml"), "x");
    await renderPdf(join(dir, "note.yml"));
    await renderPdf(join(other, "b.yml"));
    const py = join(other, "helpers.py");
    writeFileSync(py, "x = 1\n");
    const later = new Date(Date.now() + 10_000);
    utimesSync(py, later, later);
    await renderPdf(join(other, "b.yml"));
    expect(calls().filter((c) => c.startsWith("daemon start"))).toEqual([
      firstStart(), `daemon start ${dir}`, `daemon start ${other}`, `daemon start ${other}`,
    ]);
  });

  it("makes page images with one long-lived Python", async () => {
    const doc = join(dir, "note.yml");
    const a = await renderPdf(doc, join(dir, "p1"));
    const b = await renderPdf(doc, join(dir, "p2"));
    expect(a.ok && a.pages).toEqual([join(dir, "p1", "page-1.png"), join(dir, "p1", "page-2.png")]);
    expect(b.ok && b.pages.length).toBe(2);
    expect(calls().filter((c) => c === "python start")).toHaveLength(1);
  });

  it("passes on where a block failed", async () => {
    writeFileSync(join(dir, "bad.yml"), "x");
    const r = await renderPdf(join(dir, "bad.yml"));
    expect(!r.ok && r.error).toMatchObject({ block: "_p", occurrence: 2 });
  });

  it("renders unsaved text to a preview copy when ymprint can (0.22+)", async () => {
    process.env.FAKE_YM_FEATURES = "text,project,add,build";
    const doc = join(dir, "note.yml");
    const saved = await renderPdf(doc);
    expect(saved.ok && saved.canRenderText).toBe(true);
    const r = await renderPdf(doc, undefined, { text: "Draft:\n  - not saved\n" });
    expect(r.ok && r.pdf).toBe(previewPdf(doc));
    expect(existsSync(previewPdf(doc))).toBe(true);
    expect(calls()).toContain(`daemon render text ${JSON.stringify("Draft:\n  - not saved\n")}`);
  });

  it("says unsaved text needs ymprint 0.22 when the daemon can't render it", async () => {
    const r = await renderPdf(join(dir, "note.yml"), undefined, { text: "x" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.unsupported).toBe(true);
    expect(calls()).not.toContain("convert");
  });

  it("reads the project and builds it, step by step", async () => {
    process.env.FAKE_YM_FEATURES = "text,project,add,build";
    const p = await projectInfo(join(dir, "note.yml"));
    expect(p.root).toBe("/p");
    const steps: string[] = [];
    const b = await buildProject(dir, (s) => steps.push(`${s.step} ${s.status}`));
    expect(steps).toEqual(["a.yml built", "b.yml failed"]);
    expect(b.ok).toBe(false);
  });

  it("adds a partial when ymprint can, and says which ymprint it needs when not", async () => {
    process.env.FAKE_YM_FEATURES = "text,project,add";
    await addToProject(join(dir, "doc.yml"));
    await expect(addToProject(join(dir, "lib", "mr_calc.yml"), { partial: true })).rejects.toThrow(/partial needs ymprint 0\.34/);
    stopWorkers();
    process.env.FAKE_YM_FEATURES = "text,project,add,add_partial";
    await addToProject(join(dir, "lib", "mr_calc.yml"), { partial: true });
    expect(calls().filter((c) => c.startsWith("daemon add"))).toEqual([
      `daemon add ${JSON.stringify({ path: join(dir, "doc.yml"), partial: null })}`,
      `daemon add ${JSON.stringify({ path: join(dir, "lib", "mr_calc.yml"), partial: true })}`,
    ]);
  });

  it("explains that projects need ymprint 0.22", async () => {
    const p = await projectInfo(join(dir, "note.yml"));
    expect(p.root).toBeNull();
    expect("unsupported" in p && p.unsupported).toMatch(/0\.22/);
  });
});
