/**
 * What a document's last render left behind, so opening it can show its PDF
 * without running it.
 *
 * The PDF is beside the document. What else the editor uses from a render (the
 * variables, the slide map, the page size) isn't in it, so each render keeps that
 * in a record of YmStudio's own, named by the document's path, with a hash of the
 * text it rendered. A PDF made some other way (`ym build`, a colleague's on a shared
 * drive) has no record, or one that isn't for it: its pages are still shown, but
 * nothing proves they are of the document as it is, so they are marked stale.
 *
 * A record names its PDF by size and a hash of its bytes, not by its time: synced
 * and network drives (Egnyte, SMB) can change a file's time without changing it.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";

const VERSION = 2;
const KEEP = 200;

let recordsDir = join(tmpdir(), "ymstudio-renders");
/** The desktop app keeps the records in its user-data folder. */
export function configureRenderRecords(dir: string) {
  recordsDir = dir;
}

/** What the editor takes from a render besides its pages. */
export interface RenderExtras {
  slides?: unknown;
  page?: unknown;
  nestedFrames?: boolean;
  report?: unknown;
}

export interface LastPdf {
  pdf: string;
  /** When the PDF was written, in ms since 1970 */
  renderedAt: number;
  /** The document has changed since, or nothing shows it hasn't */
  stale: boolean;
  /** Whether 'stale' is known: false for a PDF with no record of the render that made it, unless the document is plainly newer */
  sure: boolean;
  extras: RenderExtras;
}

/** The PDF a document renders to: beside it, under its name. */
export const pdfOf = (docPath: string) => join(dirname(resolve(docPath)), basename(docPath, extname(docPath)) + ".pdf");

const sha1 = (data: string | Buffer) => createHash("sha1").update(data).digest("hex");
const recordFile = (docPath: string) => {
  const path = resolve(docPath);
  return join(recordsDir, `${sha1(process.platform === "win32" ? path.toLowerCase() : path)}.json`);
};

/** A hash of the document as it is on disk; null if it can't be read. */
export const sourceHash = (docPath: string) => readFile(docPath).then(sha1, () => null);

/** Keeps what a render of the document (whose text hashed to 'source') gave. A failure to is no reason to fail the render. */
export async function keepRender(docPath: string, source: string | null, extras: RenderExtras): Promise<void> {
  try {
    const bytes = await readFile(pdfOf(docPath));
    await mkdir(recordsDir, { recursive: true });
    await writeFile(recordFile(docPath), JSON.stringify({ version: VERSION, source, pdf: { size: bytes.length, sha1: sha1(bytes) }, extras }), "utf8");
    await prune();
  } catch { /* opening it next time goes by the files' times */ }
}

/** Drops the record of the document's last render: its PDF beside it is no longer that render's. */
export async function forgetRender(docPath: string): Promise<void> {
  await rm(recordFile(docPath), { force: true }).catch(() => {});
}

async function prune() {
  const names = (await readdir(recordsDir)).filter((n) => /^[0-9a-f]{40}\.json$/.test(n));
  if (names.length <= KEEP) return;
  const dated = await Promise.all(names.map(async (n) => ({ n, at: (await stat(join(recordsDir, n))).mtimeMs })));
  dated.sort((a, b) => b.at - a.at);
  await Promise.all(dated.slice(KEEP).map(({ n }) => rm(join(recordsDir, n), { force: true })));
}

/** The document's PDF from an earlier render, or null when it has none. Runs nothing. */
export async function lastPdf(docPath: string): Promise<LastPdf | null> {
  const pdf = pdfOf(docPath);
  const s = await stat(pdf).catch(() => null);
  if (!s?.isFile() || !s.size) return null;
  const record = await readFile(recordFile(docPath), "utf8").then(JSON.parse, () => null).catch(() => null);
  // The size first: the hash means reading the PDF, and only a PDF of the same size can match.
  if (record?.version === VERSION && record.source && record.pdf?.size === s.size
      && record.pdf.sha1 === (await readFile(pdf).then(sha1, () => null))) {
    return { pdf, renderedAt: s.mtimeMs, stale: record.source !== (await sourceHash(docPath)), sure: true, extras: record.extras ?? {} };
  }
  // No record of it: an older time on the document proves nothing (a checkout or a sync sets it).
  const doc = await stat(docPath).catch(() => null);
  return { pdf, renderedAt: s.mtimeMs, stale: true, sure: !doc || doc.mtimeMs > s.mtimeMs, extras: {} };
}
