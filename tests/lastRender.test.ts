import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lastRender, renderPdf, stopWorkers } from "../host-node/fsHost";
import { configureRenderRecords, keepRender, lastPdf, sourceHash } from "../host-node/lastRender";
import { configureTools } from "../host-node/tools";

const fixtures = join(__dirname, "fixtures");
const node = (script: string) => `${process.execPath} ${join(fixtures, script)}`;
const saved = { ...process.env };
let dir: string, doc: string, pdf: string, log: string;

const at = (path: string, seconds: number) => utimesSync(path, seconds, seconds);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ymlast-"));
  doc = join(dir, "note.yml");
  pdf = join(dir, "note.pdf");
  log = join(dir, "calls.log");
  configureRenderRecords(join(dir, "records"));
  writeFileSync(doc, "Title:\n  - text\n");
  writeFileSync(log, "");
  process.env.FAKE_YM_LOG = log;
  process.env.YM_CMD = node("fake-ym.mjs");
  process.env.YM_PYTHON = node("fake-py.mjs");
});
afterEach(() => {
  stopWorkers();
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  configureTools({});
});

describe("the PDF of an earlier render", () => {
  it("is null when the document was never rendered", async () => {
    expect(await lastRender(doc)).toBe(null);
    writeFileSync(pdf, ""); // a render cut short
    expect(await lastRender(doc)).toBe(null);
  });

  it("is found without running the document or touching the PDF", async () => {
    writeFileSync(pdf, "%PDF an issued report");
    at(pdf, 1_700_000_000);
    const r = await lastRender(doc);
    expect(r?.pdf).toBe(pdf);
    expect(r?.renderedAt).toBe(1_700_000_000_000);
    expect(readFileSync(log, "utf8")).toBe("");
    expect(readFileSync(pdf, "utf8")).toBe("%PDF an issued report");
    expect(statSync(pdf).mtimeMs).toBe(1_700_000_000_000);
    expect(existsSync(join(dir, "records"))).toBe(false);
  });

  it("calls a PDF YmStudio didn't make stale, sure of it only when the document is newer", async () => {
    writeFileSync(pdf, "%PDF");
    // An older document proves nothing: a checkout or a sync sets its time.
    at(doc, 1000); at(pdf, 2000);
    expect(await lastPdf(doc)).toMatchObject({ stale: true, sure: false });
    at(doc, 3000);
    expect(await lastPdf(doc)).toMatchObject({ stale: true, sure: true });
  });

  it("goes by the text for one it did, and keeps what the render gave", async () => {
    writeFileSync(pdf, "%PDF");
    const report = { vars: [{ name: "w" }] };
    await keepRender(doc, await sourceHash(doc), { report, nestedFrames: true });
    at(doc, Date.now() / 1000 + 500); // touched (synced, say), not changed
    expect(await lastPdf(doc)).toMatchObject({ stale: false, sure: true, extras: { report, nestedFrames: true } });
    writeFileSync(doc, "Title:\n  - edited\n");
    expect(await lastPdf(doc)).toMatchObject({ stale: true, extras: { report } });
  });

  it("doesn't use a record of another render's PDF", async () => {
    writeFileSync(pdf, "%PDF");
    await keepRender(doc, await sourceHash(doc), { nestedFrames: true });
    writeFileSync(pdf, "%PDF from ym build");
    at(pdf, Date.now() / 1000 + 500);
    expect(await lastPdf(doc)).toMatchObject({ stale: true, sure: false, extras: {} });
    // The same size, other bytes: still not that render's.
    writeFileSync(pdf, "%PFD");
    expect(await lastPdf(doc)).toMatchObject({ sure: false, extras: {} });
  });

  it("knows its PDF when a network drive changes its time", async () => {
    writeFileSync(pdf, "%PDF");
    const report = { vars: [] };
    await keepRender(doc, await sourceHash(doc), { report });
    at(pdf, 1_700_000_000.5); // SMB and sync clients round or reset times
    expect(await lastPdf(doc)).toMatchObject({ stale: false, sure: true, extras: { report } });
  });

  it("keeps no record when the PDF was open elsewhere and the render went to a copy", async () => {
    expect((await renderPdf(doc)).ok).toBe(true);
    expect(await lastPdf(doc)).toMatchObject({ stale: false, sure: true });
    stopWorkers(); // the fake daemon reads its setting when it starts
    process.env.FAKE_YM_LOCKED = "1";
    writeFileSync(doc, "Title:\n  - edited\n");
    const r = await renderPdf(doc);
    expect(r.ok && r.pdf).toBe(join(dir, "note (copy).pdf"));
    // The PDF beside the document is the first render's, of other text.
    expect(readdirSync(join(dir, "records"))).toHaveLength(0);
    expect(await lastPdf(doc)).toMatchObject({ stale: true, extras: {} });
  });

  it("survives a damaged record", async () => {
    writeFileSync(pdf, "%PDF");
    await keepRender(doc, await sourceHash(doc), {});
    const [name] = readdirSync(join(dir, "records"));
    writeFileSync(join(dir, "records", name), "{half");
    expect((await lastPdf(doc))?.extras).toEqual({});
  });

  it("is what a render just left", async () => {
    expect((await renderPdf(doc)).ok).toBe(true);
    expect(readdirSync(join(dir, "records"))).toHaveLength(1);
    expect(await lastRender(doc)).toMatchObject({ stale: false, sure: true });
  });
});
