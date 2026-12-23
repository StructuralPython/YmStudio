/**
 * Render times on Windows: `ym live` against YmStudio, for the same document and
 * the same ymprint (YmStudio's own environment), on C: and on a drive mapped to
 * an SMB share (Q:, standing in for a network drive).
 *
 *   node demos/windows/bench.mjs <path to YmStudio.exe>
 *
 * Writes demos/windows/out/results.md and results.json. Temporary: on a bench
 * branch only, never on main.
 */
import { _electron as electron } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "out");
mkdirSync(out, { recursive: true });
const exe = process.argv[2];
const ROUNDS = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const lines = [];
const say = (s = "") => {
  console.log(s);
  lines.push(s);
  writeFileSync(join(out, "results.md"), lines.join("\n") + "\n");
};
const results = [];
const keep = (r) => {
  results.push(r);
  writeFileSync(join(out, "results.json"), JSON.stringify(results, null, 2));
};
const sh = (cmd, args, opts = {}) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
  } catch (e) {
    return `${e.stdout ?? ""}${e.stderr ?? ""}(exit ${e.status})`.trim();
  }
};
const ps = (command) => sh("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command]);

// --- The machine ---------------------------------------------------------------
say("# Render times on Windows: ym live and YmStudio");
say();
say(`- CPU: ${ps("(Get-CimInstance Win32_Processor).Name")}, ${ps("(Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors")} logical`);
say(`- Defender real-time protection: ${ps("try { (Get-MpComputerStatus).RealTimeProtectionEnabled } catch { 'unknown' }")}`);

// --- The documents, on C: and on Q: (an SMB share of another C: folder) ------------
const localRoot = "C:\\bench";
const shareRoot = "C:\\benchshare";
for (const root of [localRoot, shareRoot]) cpSync(join(here, "docs"), root, { recursive: true });
say(`- SMB share: ${ps(`New-SmbShare -Name bench -Path ${shareRoot} -FullAccess Everyone | Out-Null; 'made'`)}; ${sh("net.exe", ["use", "Q:", "\\\\localhost\\bench"])}`);
const where = { "C: (local disk)": localRoot, "Q: (SMB share)": "Q:\\" };
const docs = { "example (small)": ["example", "report.yml"], "calcs project (partials, handcalcs)": ["calcs", "level-2-framing.yml"] };

// --- YmStudio's own ymprint, set up through Settings as a new user would ------------
async function launch(doc) {
  const app = await electron.launch({ executablePath: exe, args: doc ? [doc] : [], timeout: 120_000 });
  const main = await app.firstWindow();
  await main.waitForLoadState("domcontentloaded");
  return { app, main };
}
async function settingsWindow(app) {
  for (let i = 0; i < 60; i++) {
    const w = app.windows().find((w) => w.url().includes("view=settings"));
    if (w) return w;
    await sleep(500);
  }
  return null;
}
{
  const { app } = await launch(join(localRoot, "example", "report.yml"));
  const s = await settingsWindow(app);
  await s.waitForSelector(".ym-source", { timeout: 30_000 });
  await s.getByRole("button", { name: "Set up ymprint" }).click();
  await sleep(1500);
  await s.waitForFunction(() => /Done: YmStudio now uses/.test(document.querySelector(".env-log")?.textContent ?? ""), null, { timeout: 900_000, polling: 1000 });
  await app.close();
  await sleep(2000);
}
const home = join(process.env.LOCALAPPDATA, "YmStudio", "python");
const env = JSON.parse(readFileSync(join(home, "current.json"), "utf8")).env;
const ym = join(home, "envs", env, "Scripts", "ym.exe");
const python = join(home, "envs", env, "Scripts", "python.exe");
say(`- ymprint: ${sh(python, ["-c", "import importlib.metadata as m; print(m.version('ymprint'))"])}, YmStudio's own environment (${ym})`);
say();

// --- Edits: the same one-word change for every tool ------------------------------------
let edits = 0;
function edit(file) {
  edits++;
  const text = readFileSync(file, "utf8").replace(/Edit \d+x*\./, `Edit ${edits}.`);
  writeFileSync(file, text);
}
async function changed(pdf, before, timeout = 120_000) {
  const t = Date.now();
  while (Date.now() - t < timeout) {
    try {
      const s = statSync(pdf);
      if (s.mtimeMs !== before && s.size > 0) return true;
    } catch {
      /* being written */
    }
    await sleep(10);
  }
  return false;
}
const mtime = (f) => (existsSync(f) ? statSync(f).mtimeMs : 0);

// --- 1. ym live: from saving the file to the PDF written ---------------------------
async function ymLive(folder, name) {
  const doc = join(folder, name);
  const pdf = doc.replace(/\.yml$/, ".pdf");
  const before = mtime(pdf);
  const child = spawn(ym, ["live", name, "--no-viewer"], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONUTF8: "1" } });
  let err = "";
  child.stdout.on("data", (d) => (err = (err + d).slice(-6000)));
  child.stderr.on("data", (d) => (err = (err + d).slice(-6000)));
  const t0 = Date.now();
  if (!(await changed(pdf, before, 180_000))) {
    child.kill();
    // Rich's live panel: keep the readable text.
    throw new Error(`ym live never wrote ${pdf}:\n${err.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split("\n").slice(-40).join("\n")}`);
  }
  const first = Date.now() - t0;
  await sleep(1500);
  const times = [];
  for (let i = 0; i < ROUNDS; i++) {
    const b = mtime(pdf);
    const t = Date.now();
    edit(doc);
    if (!(await changed(pdf, b))) throw new Error("ym live didn't re-render");
    times.push(Date.now() - t);
    await sleep(1200); // let the file settle, as between an author's saves
  }
  child.kill();
  await sleep(1000);
  return { first, times };
}

// --- 2. the daemon on its own: like ym live, and like YmStudio (with the report) ----------
function daemon(folder, name) {
  return sh(python, [join(here, "daemon_bench.py"), ym, join(folder, name), String(ROUNDS)], { cwd: folder, timeout: 600_000 });
}

// --- 3. YmStudio: from Ctrl Enter to "Rendered in", the status the author sees -------------
async function ymStudio(folder, name) {
  const doc = join(folder, name);
  const { app, main } = await launch(doc);
  await main.waitForSelector(".bn-editor", { timeout: 60_000 });
  await sleep(4000);
  const times = [];
  const statuses = [];
  for (let i = 0; i <= ROUNDS; i++) {
    const para = main.locator(".bn-editor .bn-inline-content", { hasText: /^Edit \d+x*\.$/ }).last();
    await para.click();
    await main.keyboard.press("End");
    await main.keyboard.press("ArrowLeft");
    await main.keyboard.type("x");
    await main.evaluate(() => { const s = document.querySelector(".status"); if (s) s.textContent = ""; });
    const t = Date.now();
    await main.keyboard.press("Control+Enter");
    await main.waitForFunction(() => /Rendered in|Render failed|Previewed in/.test(document.querySelector(".status")?.textContent ?? ""), null, { timeout: 300_000, polling: 10 });
    const ms = Date.now() - t;
    const status = (await main.locator(".status").textContent())?.trim();
    if (i > 0) { times.push(ms); statuses.push(status); } // the first render starts ymprint
    else statuses.push(`first: ${ms} ms, ${status}`);
    await sleep(1200);
  }
  await app.close();
  await sleep(2000);
  return { times, statuses };
}

const fmt = (a) => a.map((t) => `${t}`).join(", ");
try {
  for (const [docLabel, [dir, name]] of Object.entries(docs)) {
    for (const [whereLabel, root] of Object.entries(where)) {
      const folder = join(root, dir);
      say(`## ${docLabel}, on ${whereLabel}`);
      say();
      let live = null;
      try {
        live = await ymLive(folder, name);
        say(`- **ym live**, save to PDF written (ms): ${fmt(live.times)}. Median **${median(live.times)} ms**. (First render ${live.first} ms, with ymprint starting.)`);
      } catch (e) {
        say("- **ym live** failed:");
        say("");
        say("```");
        say(String(e?.message ?? e));
        say("```");
      }
      const studio = await ymStudio(folder, name);
      say(`- **YmStudio**, Ctrl Enter to "Rendered in" (ms): ${fmt(studio.times)}. Median **${median(studio.times)} ms**.`);
      say(`  - Its status lines: ${studio.statuses.join(" · ")}`);
      const d = daemon(folder, name);
      say("- The daemon alone (ms per warm render):");
      say("");
      say("```");
      say(d);
      say("```");
      say();
      keep({ doc: docLabel, where: whereLabel, live, studio, daemon: d });
    }
  }
} catch (e) {
  say(`**Stopped:** ${e?.stack ?? e}`);
  process.exitCode = 1;
}
process.exit();
