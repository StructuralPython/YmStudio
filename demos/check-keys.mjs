// Checks the v0.1.12 keyboard and layout items in the running dev app:
//   node demos/check-keys.mjs <document in a project>
import { chromium } from "@playwright/test";
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
p.on("pageerror", (e) => console.log("pageerror:", e.message));
await p.addInitScript(() => { localStorage.setItem("ym.project", "1"); });
await p.goto("http://127.0.0.1:5173/?doc=" + encodeURIComponent(process.argv[2])); await p.waitForSelector(".ym-card");
await p.waitForSelector("#project-pane .pj-file", { timeout: 20000 });
const active = () => p.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName}.${[...a.classList].join(".")}${a.closest("#project-pane") ? " (project)" : ""}${a.closest(".side") ? " (side)" : ""}${a.closest(".page") ? " (editor)" : ""}` : "none"; });

console.log("window scrolls:", await p.evaluate(() => document.scrollingElement.scrollHeight > innerHeight || getComputedStyle(document.body).overflow !== "hidden"));

// The selected block: an outline, no fill.
const card = p.locator(".ym-card").nth(1);
await card.locator(".cm-content").click();
await p.keyboard.press("Escape"); await p.keyboard.press("ArrowUp"); await p.waitForTimeout(200);
console.log("selected block fill:", await p.evaluate(() => {
  const el = document.querySelector(".ProseMirror-selectednode .ym-card, .ProseMirror-selectednode > .bn-block-content > *");
  return el ? getComputedStyle(el, "::after").backgroundColor : "no block selected";
}));

// Python fields indent by 4.
await card.locator(".cm-line").last().click(); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.press("Tab");
console.log("python Tab:", JSON.stringify(await card.locator(".cm-line").last().textContent()));
await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Backspace");

// Ctrl 0 to the side pane (YAML), Tab indents there by 2; Ctrl 0 again cycles to the PDF.
await p.keyboard.press("Control+0"); await p.waitForTimeout(200);
console.log("after Ctrl 0:", await active(), "| tab:", await p.textContent(".tabs button.on"));
for (let i = 0; i < 5 && (await p.textContent(".tabs button.on")) !== "YAML"; i++) { await p.keyboard.press("Control+0"); await p.waitForTimeout(250); }
console.log("cycled to:", await p.textContent(".tabs button.on"), await active());
await p.keyboard.press("Control+End"); await p.keyboard.press("Enter"); await p.keyboard.press("Tab");
console.log("YAML Tab:", JSON.stringify(await p.locator(".side .cm-line").last().textContent()));
await p.keyboard.press("Shift+Tab");
console.log("YAML Shift Tab:", JSON.stringify(await p.locator(".side .cm-line").last().textContent()));
await p.keyboard.press("Backspace");
await p.keyboard.press("Control+0"); await p.waitForTimeout(200);
console.log("after Ctrl 0 again:", await active(), "| tab:", await p.textContent(".tabs button.on"));
await p.keyboard.press("Control+9"); await p.waitForTimeout(200);
console.log("after Ctrl 9:", await active());

// Ctrl 8 and the pane's letter keys; Ctrl B hides and shows it, and doesn't bold text.
await p.keyboard.press("Control+8"); await p.waitForTimeout(200);
console.log("after Ctrl 8:", await active());
await p.keyboard.press("n"); await p.waitForTimeout(200);
console.log("n opens add:", await p.locator(".pj-add input").count(), await active());
await p.keyboard.press("Escape");
const para = p.locator(".bn-block-content[data-content-type=paragraph]").first();
await para.click(); await p.keyboard.press("End"); await p.keyboard.down("Shift"); for (let i = 0; i < 5; i++) await p.keyboard.press("ArrowLeft"); await p.keyboard.up("Shift");
await p.keyboard.press("Control+b"); await p.waitForTimeout(200);
console.log("Ctrl B hides pane:", await p.locator("#project-pane").count() === 0, "| bolded:", await para.locator("strong").count());
await p.keyboard.press("Control+b"); await p.waitForTimeout(200);
console.log("Ctrl B shows pane:", await p.locator("#project-pane").count() === 1);

// Variables: Add variable and Enter put the cursor in a new Name.
await p.locator(".tabs button", { hasText: "Variables" }).click();
await p.locator(".vars-editor .ym-add").click(); await p.waitForTimeout(100);
const names = () => p.locator(".vars-editor tbody tr td:first-child input");
console.log("Add variable focus is new Name:", await p.evaluate(() => { const r = [...document.querySelectorAll(".vars-editor tbody tr td:first-child input")]; return document.activeElement === r[r.length - 1]; }));
await p.keyboard.type("q"); await p.keyboard.press("Tab"); await p.keyboard.type("1.5"); await p.keyboard.press("Enter"); await p.waitForTimeout(100);
console.log("Enter adds a row:", await names().count(), "| focus in its Name:", await p.evaluate(() => { const r = [...document.querySelectorAll(".vars-editor tbody tr td:first-child input")]; return document.activeElement === r[r.length - 1] && r[r.length - 1].value === ""; }));
await b.close();
