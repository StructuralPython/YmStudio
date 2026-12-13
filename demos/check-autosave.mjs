// Autosave and kept comments, in the running dev app:
//   node demos/check-autosave.mjs <project folder with 2-design/beam.yml and column.yml>
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const root = process.argv[2];
const beam = join(root, "2-design/beam.yml");
writeFileSync(beam, `# yaml-language-server: $schema=../ym.schema.json
_vars:
  w: 4.5 # kN/m, from the floor load sheet
# Beam B1 carries the level 2 floor.
Beam B1:
  - The beam spans between columns C1 and C2. # checked by DC
  # Moment at midspan
  - _hc: |-
      L = 6
      M = w * L**2 / 8
`);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
const dialogs = []; p.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
p.on("pageerror", (e) => console.log("pageerror:", e.message));
await p.addInitScript(() => { localStorage.setItem("ym.project", "1"); localStorage.setItem("ym.live", "1"); });
await p.goto("http://127.0.0.1:5173/?doc=" + encodeURIComponent(beam)); await p.waitForSelector(".ym-card");
await p.waitForFunction(() => /Rendered|failed/.test(document.querySelector(".bar .status")?.textContent ?? ""), null, { timeout: 30000 });
console.log("Save button gone:", await p.locator(".actions button", { hasText: /^Save/ }).count() === 0);
console.log("file untouched by opening:", readFileSync(beam, "utf8").includes("# Moment at midspan"));

const line = p.locator(".ym-card .cm-line", { hasText: /^L = / }).first();
await line.click(); await p.keyboard.press("End"); await p.keyboard.press("Backspace"); await p.keyboard.type("8");
await p.waitForTimeout(400);
console.log("dot while pending:", await p.locator(".dot.on").count());
await p.waitForFunction(() => /Rendered/.test(document.querySelector(".bar .status")?.textContent ?? "") && !document.querySelector(".dot.on"), null, { timeout: 15000 });
let text = readFileSync(beam, "utf8");
console.log("autosaved:", text.includes("L = 8"), "| status:", await p.textContent(".bar .status"));
console.log("comments kept:", ["# kN/m, from the floor load sheet", "# Beam B1 carries", "# checked by DC", "# Moment at midspan"].map((c) => text.includes(c)));
console.log("---\n" + text + "---");

// Type, then switch documents at once: saved first, no question asked.
await line.click(); await p.keyboard.press("End"); await p.keyboard.press("Backspace"); await p.keyboard.type("7");
await p.locator(".pj-file", { hasText: "column.yml" }).click();
await p.waitForFunction(() => document.querySelector(".bar .name")?.textContent?.includes("column"), null, { timeout: 15000 });
console.log("switched; beam saved first:", readFileSync(beam, "utf8").includes("L = 7"), "| dialogs:", dialogs);
await b.close();
