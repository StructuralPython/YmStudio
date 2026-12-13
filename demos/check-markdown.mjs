// Inline Markdown shown as written: markers stay visible, Ctrl I wraps in *, formatted paste.
//   node demos/check-markdown.mjs <folder for a scratch document>
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
const doc = join(process.argv[2], "md.yml");
writeFileSync(doc, "Notes:\n  - The **steel** is *Grade 350W*; see [CSA S16](https://csa.ca) and `phi`.\n");
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 700 } });
p.on("pageerror", (e) => console.log("pageerror:", e.message));
await b.contexts()[0].grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://127.0.0.1:5173" });
await p.addInitScript(() => { localStorage.setItem("ym.live", "0"); localStorage.setItem("ym.project", "0"); });
await p.goto("http://127.0.0.1:5173/?doc=" + encodeURIComponent(doc)); await p.waitForSelector(".bn-block-content[data-content-type=paragraph]");
const para = p.locator(".bn-block-content[data-content-type=paragraph]").first();
console.log("shown as:", await para.textContent());
console.log("styled:", await p.evaluate(() => ["mark", "bold", "italic", "code", "link", "url"].map((c) => `${c}=${document.querySelectorAll(".bn-editor .md-" + c).length}`).join(" ")));
await para.click(); await p.keyboard.press("End");
await p.keyboard.type(" Type **bold** and ");
await p.keyboard.type("word"); for (let i = 0; i < 4; i++) await p.keyboard.press("Shift+ArrowLeft");
await p.keyboard.press("Control+i"); await p.keyboard.press("End"); await p.keyboard.type(".");
await p.waitForTimeout(1500);
const yaml = await p.textContent("[data-testid=yaml]");
console.log("YAML:\n" + yaml);
console.log("bold typed stays literal:", yaml.includes("Type **bold** and *word*."), "| no escapes:", !yaml.includes("\\*"));
// Formatted paste: HTML with bold and a link becomes Markdown text.
await p.keyboard.press("Enter");
await p.evaluate(() => {
  const dt = new DataTransfer();
  dt.setData("text/html", '<p>Pasted <b>bold</b> and <a href="https://ex.org">a link</a></p>');
  dt.setData("text/plain", "Pasted bold and a link");
  document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
});
await p.waitForTimeout(800);
console.log("pasted:", await p.locator(".bn-block-content[data-content-type=paragraph]").last().textContent());
await para.screenshot({ path: process.argv[2] + "/md.png" });
await b.close();
