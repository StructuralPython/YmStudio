// Checks the _include form in the running dev app, and records it:
//   node demos/check-include.mjs <document with _include blocks> <shots dir> [record]
import { chromium } from "@playwright/test";
const [doc, shots, record] = process.argv.slice(2);
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, ...(record ? { recordVideo: { dir: shots, size: { width: 1280, height: 800 } } } : {}) });
const p = await ctx.newPage();
p.on("pageerror", (e) => console.log("pageerror:", e.message));
const ok = (c, m) => console.log(c ? "PASS" : "FAIL", m);
const slow = (ms) => p.waitForTimeout(record ? ms : 50);
await p.addInitScript(() => { localStorage.setItem("ym.live", "1"); localStorage.setItem("ym.project", "0"); });
await p.goto("http://127.0.0.1:5173/?doc=" + encodeURIComponent(doc)); await p.waitForSelector(".ym-include");
await p.waitForSelector(".ym-include .inc-param", { timeout: 30000 });
const card = p.locator(".ym-include").first();
const params = await card.locator(".inc-param > span").allTextContents();
ok(["span", "w", "section", "caption", "F_y"].every((n) => params.includes(n)), "parameters and needs listed: " + params.join(", "));
ok((await card.locator(".inc-about").textContent()).includes("Bending check"), "the partial's opening comment describes it");
ok(await card.locator(".inc-param:has(> span:text-is('span')) input").inputValue() === "6", "with: span shows 6");
const fy = card.locator(".inc-param:has(> span:text-is('F_y')) .inc-note");
await p.waitForFunction(() => [...document.querySelectorAll(".ym-include .inc-note")].some((n) => n.textContent.startsWith("from the document")), null, { timeout: 30000 }).catch(() => {});
ok((await fy.textContent()).startsWith("from the document"), "F_y, which the partial needs, is found in the document's _vars: " + await fy.textContent());
ok((await card.locator(".inc-gives").first().textContent()).includes("b1.M_f"), "gives b1.M_f");
await card.scrollIntoViewIfNeeded(); await slow(1200);
await p.screenshot({ path: shots + "/include-form.png" });

// Type a section: the form writes the YAML.
const sec = card.locator(".inc-param:has(> span:text-is('section')) input");
await sec.click(); await slow(400);
await p.keyboard.type("W360x45", { delay: record ? 90 : 0 }); await slow(900);
await p.click(".side .tabs button:has-text('YAML')"); await slow(600);
ok((await p.textContent(".side .cm-content")).includes("section: W360x45"), "the YAML follows the form");
await slow(1500);

// Change the namespace: the names it gives follow.
const nsInput = card.locator("label:has(> span:text-is('Namespace')) input");
await nsInput.click(); await p.keyboard.press("End"); await p.keyboard.press("Backspace");
await p.keyboard.type("2", { delay: record ? 120 : 0 }); await slow(900);
ok((await card.locator(".inc-gives").first().textContent()).includes("b2.M_f"), "gives b2.M_f after renaming the namespace");
await slow(1200);

// The second include: pick a partial from the list.
const second = p.locator(".ym-include").nth(1);
await second.scrollIntoViewIfNeeded();
const pathIn = second.locator("input[data-ym-main=include]");
await pathIn.click(); await p.keyboard.press("Control+a"); await p.keyboard.press("Backspace"); await slow(500);
await p.keyboard.type("sign", { delay: record ? 120 : 0 }); await slow(300); await p.keyboard.type("_off", { delay: record ? 120 : 0 });
await second.locator(".inc-param > span:text-is('designer')").waitFor({ timeout: 20000 }); await slow(1500);
const sp = await second.locator(".inc-param > span").allTextContents();
ok(sp.includes("designer") && sp.includes("checker"), "sign_off's parameters: " + sp.join(", "));
const date = await second.locator(".inc-param:has(> span:text-is('date')) .inc-note").textContent().catch(() => "");
console.log("date:", date);
await p.screenshot({ path: shots + "/include-second.png" });
await slow(1500);
await ctx.close(); await b.close();
