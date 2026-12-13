// Checks that a failing block's traceback goes to the Traceback tab, not the PDF tab:
//   node demos/check-traceback.mjs <document with a _hc block> <shots dir>
import { chromium } from "@playwright/test";
const [doc, shots] = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
p.on("pageerror", (e) => console.log("pageerror:", e.message));
const ok = (c, m) => console.log(c ? "PASS" : "FAIL", m);
await p.addInitScript(() => { localStorage.setItem("ym.live", "1"); });
await p.goto("http://127.0.0.1:5173/?doc=" + encodeURIComponent(doc)); await p.waitForSelector(".ym-card");
await p.waitForSelector(".pages img", { timeout: 60000 });
ok(true, "first render shows pages");
// Break the calculation.
const code = p.locator(".ym-card .cm-content").first();
await code.click(); await p.keyboard.press("Control+End"); await p.keyboard.press("Enter"); await p.keyboard.type("c = undefined_name + 1");
await p.waitForSelector(".tab-badge", { timeout: 60000 });
await p.click(".side .tabs button:has-text('PDF')");
ok(!(await p.$(".pdf-error")) && !(await p.textContent(".pdf-panel")).includes("Traceback (most recent"), "no traceback on the PDF tab");
ok(await p.isVisible(".pdf-note"), "a quiet note instead: " + (await p.textContent(".pdf-note")));
ok((await p.$$(".pages img")).length > 0, "the last good pages stay");
ok((await p.textContent(".side .tabs")).includes("Traceback1"), "the Traceback tab counts it");
console.log("block shows:", JSON.stringify((await p.textContent(".ym-card .ym-error, .ym-card [class*=error]").catch(() => "")) ?? ""));
await p.screenshot({ path: shots + "/tb-pdf.png" });
await p.click(".pdf-note .link");
const pre = await p.textContent(".traceback-panel pre");
ok(pre.includes("undefined_name"), "the Traceback tab has the full log");
ok(!(await p.$(".tab-badge")), "looking at it clears the count");
console.log("summary:", (await p.textContent(".tb-entry summary")).trim());
await p.screenshot({ path: shots + "/tb-tab.png" });
if (await p.$(".tb-go")) {
  await p.click(".tb-go"); await p.waitForTimeout(300);
  ok(await p.evaluate(() => !!document.activeElement?.closest(".ym-card")), "Go to the block focuses it");
}
await b.close();
