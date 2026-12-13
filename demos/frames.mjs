// Grabs frames from the demo videos (and a poster for each), using Chromium's own decoder.
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
const [, , file, ...times] = process.argv;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
const b64 = readFileSync(file).toString("base64");
await p.setContent(`<body style="margin:0;background:#000"><video id=v muted style="width:1440px;height:860px" src="data:video/webm;base64,${b64}"></video></body>`);
await p.waitForFunction(() => document.getElementById("v").readyState >= 1);
const dur = await p.evaluate(() => new Promise((r) => { const v = document.getElementById("v"); if (isFinite(v.duration)) return r(v.duration); v.currentTime = 1e6; v.ontimeupdate = () => { v.ontimeupdate = null; r(v.duration); }; }));
console.log("duration", dur);
for (const t of times) {
  const at = t.endsWith("%") ? (dur * parseFloat(t)) / 100 : Number(t);
  await p.evaluate((at) => new Promise((r) => { const v = document.getElementById("v"); v.onseeked = () => r(); v.currentTime = at; }), at);
  await p.waitForTimeout(150);
  const out = file.replace(/\.webm$/, `-${t.replace("%", "pct")}.png`);
  await p.screenshot({ path: out });
  console.log(out);
}
await b.close();
