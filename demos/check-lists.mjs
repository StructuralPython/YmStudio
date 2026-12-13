// Bullets: Tab moves one line; a block inserted under a bullet moves out of the list.
//   node demos/check-lists.mjs <folder for a scratch document>
import { chromium } from "@playwright/test";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2];
const doc = join(dir, "list.yml");
writeFileSync(doc, "Lists:\n  - _ul:\n      - A\n      - B:\n          - B1\n          - B2\n      - C\n");
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
p.on("pageerror", (e) => console.log("pageerror:", e.message));
await p.addInitScript(() => { localStorage.setItem("ym.live", "0"); });
await p.goto("http://127.0.0.1:5173/?doc=" + encodeURIComponent(doc)); await p.waitForSelector(".bn-block-content[data-content-type=bulletListItem]");
const yaml = async () => (await p.textContent("[data-testid=yaml]")).split("\n").slice(1).join("\n").trim();
const item = (t) => p.locator(".bn-block-content", { hasText: new RegExp(`^${t}$`) }).first();

await item("B").click(); await p.keyboard.press("End"); await p.keyboard.press("Tab"); await p.waitForTimeout(300);
console.log("Tab on B:\n" + await yaml());
await p.keyboard.type("!"); await p.waitForTimeout(200);
console.log("cursor stayed in B:", await item("B!").count() === 1);
await p.keyboard.press("Backspace"); await p.keyboard.press("Control+z"); await p.waitForTimeout(300);
console.log("typing undone:", await item("B").count() === 1);
await p.keyboard.press("Control+z"); await p.waitForTimeout(300);
console.log("undo:\n" + await yaml());

await item("B1").click(); await p.keyboard.press("End"); await p.keyboard.press("Enter");
await p.keyboard.type("/hc"); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(800);
await p.keyboard.type("x = 1"); await p.waitForTimeout(400);
console.log("/hc under B1:\n" + await yaml());
console.log("focus in the block:", await p.evaluate(() => Boolean(document.activeElement?.closest(".ym-card"))));
await b.close();
