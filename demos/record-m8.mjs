/**
 * Records the progress page's milestone 8 clips (dev servers running):
 *
 *   YM=/path/to/ym node demos/record-m8.mjs [files|config|traceback]
 *
 * files: the start page, New File, Save As, Open Project, Quick Open, Commands,
 * all by keyboard. config: the Front matter tab and the project config, with
 * completion and a typo flagged. traceback: a failing block, the quiet PDF note
 * and the Traceback tab. Work goes in demos/out/work-m8/.
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { overlay } from "./overlay.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "out");
const work = join(out, "work-m8");
const only = process.argv.slice(2);
const SIZE = { width: 1440, height: 860 };
const YM = process.env.YM ?? "ym";

const files = {
  "plain/notes.yml": "Site notes:\n  - Footings bear on dense till, 150 kPa allowable.\n",
  "plain/calcs/beam.yml": "Beam B1:\n  - _hc: |-\n      L = 6\n      w = 4.5\n      M = w * L**2 / 8\n",
  "proj/demo.ymprint.yml": "_data:\n_build:\n  documents:\n    - beam.yml\n",
  "proj/beam.yml": "# yaml-language-server: $schema=ym.schema.json\nBeam B1:\n  - The beam spans between columns C1 and C2.\n  - _hc: |-\n      L = 6\n      w = 4.5\n      M = w * L**2 / 8\n  - The design moment is {{ M }} kN·m.\n",
};

function fresh() {
  rmSync(work, { recursive: true, force: true });
  rmSync(join(tmpdir(), "ymstudio-untitled"), { recursive: true, force: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(work, name)), { recursive: true });
    writeFileSync(join(work, name), text);
  }
  writeFileSync(join(work, "proj/ym.schema.json"), execFileSync(YM, ["schema"], { cwd: join(work, "proj") }));
}

async function clip(name, start, run) {
  if (only.length && !only.includes(name)) return;
  fresh();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: SIZE, recordVideo: { dir: out, size: SIZE }, deviceScaleFactor: 1 });
  await ctx.addInitScript(overlay);
  await ctx.addInitScript(() => {
    if (sessionStorage.getItem("m8")) return;
    sessionStorage.setItem("m8", "1");
    for (const k of ["ym.folder", "ym.recent"]) localStorage.removeItem(k);
    localStorage.setItem("ym.live", "1");
    localStorage.setItem("ym.project", "1");
  });
  const page = await ctx.newPage();
  const answers = [];
  page.on("dialog", (d) => d.accept(answers.shift() ?? ""));
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(start);
  await page.waitForTimeout(1200);
  const h = {
    answers,
    caption: (t, ms) => page.evaluate(([t, ms]) => window.__caption?.(t, ms), [t, ms]),
    type: (text, delay = 70) => page.keyboard.type(text, { delay }),
    key: async (k, ms = 700) => { await page.keyboard.press(k); await page.waitForTimeout(ms); },
    wait: (ms) => page.waitForTimeout(ms),
  };
  await run(page, h);
  await page.waitForTimeout(1500);
  const video = page.video();
  await ctx.close();
  await browser.close();
  const file = join(out, `${name}.webm`);
  rmSync(file, { force: true });
  renameSync(await video.path(), file);
  console.log(name, "->", file, errors.length ? errors : "");
}

const app = "http://127.0.0.1:5173/";

await clip("files", app, async (page, h) => {
  await page.waitForSelector(".welcome");
  await h.caption("Nothing open: the start page, by keyboard", 2200); await h.wait(1200);
  await h.key("ArrowDown", 500); await h.key("ArrowDown", 500); await h.key("ArrowUp", 600);
  await h.caption("Ctrl N: a new document, before it has a name", 2400);
  await h.key("Control+n", 1400);
  await page.locator(".bn-editor").click(); await h.wait(300);
  await h.type("# Footing F1"); await h.key("Enter", 300);
  await h.type("Bearing on dense till: 150 kPa allowable.", 40); await h.wait(1600);
  await h.caption("Ctrl S: Save As gives it a place", 2200); await h.wait(600);
  h.answers.push(join(work, "plain", "footing.yml"));
  await h.key("Control+s", 2200);
  await h.caption("Ctrl K Ctrl O: open a folder as a project", 2400); await h.wait(500);
  h.answers.push(join(work, "plain"));
  await h.key("Control+k", 250); await h.key("Control+o", 1800);
  await h.caption("Its documents, ↑ ↓ and Enter", 2000);
  await h.key("ArrowDown", 600); await h.key("ArrowDown", 600); await h.key("Enter", 2000);
  await h.caption("Ctrl P: find a document by name", 2200);
  await h.key("Control+p", 600); await h.type("foot", 140); await h.wait(700); await h.key("Enter", 1800);
  await h.caption("Ctrl Shift P: every command, with its keys", 2400);
  await h.key("Control+Shift+P", 900); await h.type("pro", 160); await h.wait(1800); await h.key("Escape", 800);
});

await clip("config", `${app}?doc=${encodeURIComponent(join(work, "proj/beam.yml"))}`, async (page, h) => {
  await page.waitForSelector(".ym-card");
  await page.click(".side .tabs button:has-text('Front matter')"); await h.wait(700);
  await h.caption("Front matter: keys from the installed ymprint", 2400);
  await page.locator(".front .cm-content").click(); await h.wait(300);
  await h.key("Control+Space", 1300);
  await h.type("_do", 160); await h.wait(500); await h.key("Enter", 1300);
  await h.caption("A typo ymprint would silently ignore is flagged", 2600);
  await h.key("Escape", 200); await h.type("landscpe: true", 110); await h.wait(2200);
  await page.keyboard.press("Home"); await page.keyboard.press("Shift+End"); await h.wait(300);
  await h.type("landscape: true", 60); await h.key("Escape", 1600);
  await h.caption("Config: the project file, with _build, _add, _render", 2600);
  await page.click("#project-pane button:has-text('Config')"); await page.waitForSelector(".config-page .cm-content"); await h.wait(900);
  await page.locator(".config-page .cm-content").click(); await page.keyboard.press("Control+End"); await h.key("Enter", 300);
  await h.type("_ad", 160); await h.wait(500); await h.key("Enter", 900); await h.key("Enter", 1100);
  await h.type("nmae: ", 160); await h.key("Escape", 300); await h.type('"DN{n:02d}-{name}"', 50); await h.wait(2600);
});

await clip("traceback", `${app}?doc=${encodeURIComponent(join(work, "proj/beam.yml"))}`, async (page, h) => {
  await page.waitForSelector(".pages img", { timeout: 60000 }); await h.wait(600);
  await h.caption("A mistake in a calculation", 2000);
  const line = page.locator(".ym-card").first().locator(".cm-line", { hasText: "M = w" });
  await line.click(); await page.keyboard.press("End"); await h.wait(300);
  await h.type(" * phi_b", 110);
  await page.waitForSelector(".tab-badge", { timeout: 60000 }); await h.wait(900);
  await h.caption("The block says what's wrong; the PDF keeps its last good pages", 3000); await h.wait(2600);
  await h.caption("The full traceback is in its own tab", 2200);
  await page.click(".side .tabs button:has-text('Traceback')"); await h.wait(3000);
  await page.click(".tb-go"); await h.wait(400);
  await h.caption("Fixed: the mark clears", 2200);
  await line.click(); await page.keyboard.press("End");
  for (let i = 0; i < 8; i++) await h.key("Backspace", 90);
  await h.wait(2600);
});
