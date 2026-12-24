// Opening a document runs nothing: it shows the last render's PDF, with a Stale badge once
// the document has changed. Needs `npm run dev` on a copy of a document that has no PDF:
//   YM_DOC=/tmp/demo/report.yml node demos/check-open.mjs [screenshots folder]
import { chromium } from "@playwright/test";
import { appendFileSync, existsSync, statSync, utimesSync } from "node:fs";
const out = process.argv[2] ?? "/tmp";
const pdf = process.env.YM_DOC.replace(/\.ya?ml$/, ".pdf");
const ok = (good, what) => { console.log(good ? "ok  " : "FAIL", what); if (!good) process.exitCode = 1; };
const b = await chromium.launch({ channel: process.env.YM_BROWSER }); // "chrome", or Playwright's own
const p = await b.newPage({ viewport: { width: 1500, height: 950 } });
p.on("pageerror", (e) => ok(false, `page error: ${e.message}`));
const renders = [];
p.on("request", (r) => { if (/\/api\/(render|vars)$/.test(new URL(r.url()).pathname)) renders.push(r.url()); });
const open = async () => {
  await p.goto("http://127.0.0.1:5173/");
  await p.waitForSelector(".ym-card", { timeout: 30000 });
  await p.waitForTimeout(2500);
};
const note = async () => (await p.locator(".pdf-note").allTextContents()).join(" ");
const badge = () => p.locator(".stale-badge").count();

await open();
ok((await p.textContent(".pdf-panel, .hint")).includes("Not rendered yet"), "never rendered: says so");
ok(renders.length === 0 && !existsSync(pdf), "opening ran nothing and wrote no PDF");

await p.locator(".bn-editor").click();
await p.keyboard.press("Control+Enter");
await p.waitForSelector(".pages img", { timeout: 40000 });
await p.waitForTimeout(1500);
ok(renders.length > 0 && existsSync(pdf), "Ctrl Enter renders");
ok((await badge()) === 0 && (await note()) === "", "after a render: no note");

const made = statSync(pdf).mtimeMs;
renders.length = 0;
await open();
ok((await p.locator(".pages img").count()) > 0, "reopened: the last PDF's pages are shown");
ok(/^\s*Rendered /.test(await note()) && (await badge()) === 0, `reopened: dated, not stale: "${await note()}"`);
await p.screenshot({ path: `${out}/open-current.png` });

await p.locator(".bn-editor p, .bn-inline-content").first().click();
await p.keyboard.press("End");
await p.keyboard.type(" edited");
await p.waitForSelector(".stale-badge", { timeout: 5000 });
ok(true, "an edit marks it stale");
await p.waitForTimeout(1500); // autosave
await open();
ok((await badge()) === 1 && (await p.locator(".pages img").count()) > 0, `reopened after the edit: "${await note()}"`);
ok(renders.length === 0 && statSync(pdf).mtimeMs === made, "still nothing ran, and the PDF is untouched");
await p.screenshot({ path: `${out}/open-stale.png` });

// A PDF YmStudio has no record of (ym build, a colleague's), beside an older-dated document: it may or may not match.
appendFileSync(pdf, "\n");
utimesSync(process.env.YM_DOC, 1_000_000, 1_000_000);
await open();
ok((await p.locator(".stale-badge").textContent()) === "May be stale", `no record of the PDF: "${await note()}"`);
ok((await note()).includes("appear after a render"), "no report kept: the note says when variables come");
ok(/blocks from/.test(await p.textContent(".status")), "the status bar still has the block count (the smoke test needs it)");
ok(renders.length === 0, "still nothing ran");
await p.screenshot({ path: `${out}/open-unsure.png` });
await b.close();
