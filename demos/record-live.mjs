/**
 * Records the v0.1.11 clips (live preview, errors on the block, the project sidebar):
 *
 *   YM=/path/to/ym node demos/record-live.mjs [live|errors|project]   (dev servers running)
 *
 * Each clip starts from a fresh small project in demos/out/work-live/, with its
 * schema from `ym schema`. The dev host must run ymprint 0.22 or later.
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "out");
const work = join(out, "work-live");
const only = process.argv.slice(2);
const SIZE = { width: 1440, height: 860 };
const YM = process.env.YM ?? "ym";

const head = "# yaml-language-server: $schema=../ym.schema.json\n";
const files = {
  "demo.ymprint.yml": "_data:\n_build:\n  documents:\n    - 1-intro/overview.yml\n    - 2-design/beam.yml\n    - 2-design/column.yml\n",
  "1-intro/overview.yml": head + "Overview:\n  - >\n    Design of the level 2 floor framing: one beam line and its supporting columns.\n",
  "2-design/column.yml": head + "Column C1:\n  - _hc: |-\n      P = 2 * 13.5\n      A = 0.2 * 0.2\n      sigma = P / A\n",
  "2-design/beam.yml": head + [
    "Beam B1:",
    "  - The beam spans between columns C1 and C2 and carries the floor.",
    "  - _hc: |-",
    "      L = 6",
    "      w = 4.5",
    "      M = w * L**2 / 8",
    "  - The design moment is {{ M }} kN·m.",
    "Checks:",
    "  - _hc: |-",
    "      phi = 0.9",
    "      M_r = phi * 75",
    "",
  ].join("\n"),
};

function freshProject() {
  rmSync(work, { recursive: true, force: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(work, name)), { recursive: true });
    writeFileSync(join(work, name), text);
  }
  writeFileSync(join(work, "ym.schema.json"), execFileSync(YM, ["schema"], { cwd: work }));
}

// A pointer and key captions, since a headless recording shows neither.
const overlay = () => {
  addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText = "position:fixed;z-index:99999;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(0,168,98,.35);border:2px solid #00a862;pointer-events:none;transition:transform .12s;left:-50px;top:-50px";
    document.body.appendChild(dot);
    addEventListener("mousemove", (e) => { dot.style.left = e.clientX + "px"; dot.style.top = e.clientY + "px"; }, true);
    addEventListener("mousedown", () => (dot.style.transform = "scale(.6)"), true);
    addEventListener("mouseup", () => (dot.style.transform = ""), true);
    const cap = document.createElement("div");
    cap.style.cssText = "position:fixed;z-index:99999;left:50%;bottom:28px;transform:translateX(-50%);background:#16181d;color:#fff;font:600 18px Inter,system-ui,sans-serif;padding:8px 16px;border-radius:8px;opacity:0;transition:opacity .2s;pointer-events:none;white-space:nowrap";
    document.body.appendChild(cap);
    // Shorten machine paths in tracebacks (venv and checkout folders) for a public page.
    const tidy = () => {
      for (const el of document.querySelectorAll(".pdf-error, .ym-render-error")) {
        const t = el.textContent, short = t.replace(/\/(?:tmp|home)\/[^\s]*?\/(site-packages|src)\//g, "…/$1/");
        if (t !== short) el.textContent = short;
      }
    };
    new MutationObserver(tidy).observe(document.body, { childList: true, subtree: true, characterData: true });
    window.__caption = (t, ms = 1400) => { cap.textContent = t; cap.style.opacity = "1"; clearTimeout(window.__capT); window.__capT = setTimeout(() => (cap.style.opacity = "0"), ms); };
  });
};

async function clip(name, run) {
  if (only.length && !only.includes(name)) return;
  freshProject();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: SIZE, recordVideo: { dir: out, size: SIZE }, deviceScaleFactor: 1 });
  await ctx.addInitScript(overlay);
  await ctx.addInitScript(() => { localStorage.setItem("ym.live", "1"); localStorage.setItem("ym.project", "1"); });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:5173/?doc=${encodeURIComponent(join(work, "2-design/beam.yml"))}`);
  await page.waitForSelector(".ym-card");
  await page.waitForFunction(() => /Rendered|failed/.test(document.querySelector(".bar .status")?.textContent ?? ""), null, { timeout: 60000 });
  await page.mouse.move(700, 420);
  await page.waitForTimeout(900);
  const h = helpers(page);
  await run(page, h);
  await page.waitForTimeout(1400);
  const video = page.video();
  await ctx.close();
  await browser.close();
  const file = join(out, `${name}.webm`);
  rmSync(file, { force: true });
  renameSync(await video.path(), file);
  console.log(name, "->", file, errors.length ? errors : "");
}

function helpers(page) {
  return {
    caption: (t, ms) => page.evaluate(([t, ms]) => window.__caption?.(t, ms), [t, ms]),
    status: (re) => page.waitForFunction((re) => new RegExp(re).test(document.querySelector(".bar .status")?.textContent ?? ""), re, { timeout: 30000 }),
    async moveTo(locator, dx = 0.5, dy = 0.5) {
      const box = await locator.boundingBox();
      await page.mouse.move(box.x + box.width * dx, box.y + box.height * dy, { steps: 18 });
      await page.waitForTimeout(150);
    },
    /** Clicks the code line holding 'text' in the n-th code card, at its end. */
    async codeLine(n, text) {
      const line = page.locator(".ym-card").nth(n).locator(".cm-line", { hasText: text }).first();
      await this.moveTo(line, 0.9);
      await line.click();
      await page.keyboard.press("End");
    },
    type: (text, delay = 70) => page.keyboard.type(text, { delay }),
  };
}

// 1. Live preview: typing re-renders the unsaved text; Ctrl S saves and renders the file.
await clip("live", async (page, h) => {
  await h.caption("Live is on: the PDF follows the unsaved text", 2200);
  await page.waitForTimeout(1800);
  await h.codeLine(0, "w = 4.5");
  await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace");
  await h.type("6.5", 160);
  await h.status("Previewed");
  await h.caption("Previewed from the editor, in tens of milliseconds", 2200);
  await page.waitForTimeout(2200);
  await h.codeLine(0, "L = 6");
  await page.keyboard.press("Backspace");
  await h.type("8", 160);
  await h.status("Previewed");
  await page.waitForTimeout(1400);
  await h.caption("Ctrl S saves and renders the real PDF", 2000);
  await page.waitForTimeout(500);
  await page.keyboard.press("Control+s");
  await h.status("Rendered");
  await page.waitForTimeout(1600);
});

// 2. Errors on the block: the second _hc fails; its card is marked, the old pages stay.
await clip("errors", async (page, h) => {
  await h.codeLine(1, "M_r = phi * 75");
  await page.keyboard.press("Enter");
  await h.type("ratio = M / M_rr", 80);
  await page.waitForSelector(".ym-card.ym-failed", { timeout: 30000 });
  await h.caption("The failing block is marked, with ymprint's message", 2600);
  await page.waitForTimeout(2600);
  await h.moveTo(page.locator(".pages"), 0.5, 0.35);
  await h.caption("The last good pages stay on screen, dimmed", 2200);
  await page.waitForTimeout(2200);
  await h.codeLine(1, "ratio = M / M_rr");
  await page.keyboard.press("Backspace");
  await page.waitForFunction(() => !document.querySelector(".ym-card.ym-failed"), null, { timeout: 30000 });
  await h.status("Previewed");
  await h.caption("Fixed: the mark clears and the preview catches up", 2200);
  await page.waitForTimeout(2200);
});

// 3. The project sidebar: statuses, Build with progress, + New.
await clip("project", async (page, h) => {
  await h.moveTo(page.locator(".project header"));
  await h.caption("The project's documents, with what needs building", 2400);
  await page.waitForTimeout(2400);
  const build = page.locator(".pj-actions button", { hasText: "Build" }).first();
  await h.moveTo(build);
  await build.click();
  await h.caption("Build runs ym build; each file updates as it finishes", 2400);
  await page.waitForSelector(".pj-build.ok, .pj-build.bad", { timeout: 60000 });
  await page.waitForTimeout(2200);
  const add = page.locator(".pj-actions button", { hasText: "+ New" });
  await h.moveTo(add);
  await add.click();
  await h.caption("+ New adds a document with the project's rules", 2200);
  await page.locator(".pj-add input").click();
  await h.type("2-design/slab", 90);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".bar .name")?.textContent?.includes("slab"), null, { timeout: 30000 });
  await h.caption("…and opens it", 1600);
  await page.waitForTimeout(1800);
});
