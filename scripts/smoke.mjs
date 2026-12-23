/**
 * Launches the packaged app (release/*-unpacked or the .app) on the example
 * document with --smoke: it must open the window, load the editor and show the
 * document's blocks, then quit with 0. On Linux run it under xvfb-run.
 * On Windows the portable exe is launched too, and checked through its log.
 *
 * With YM_EXPECT_TOOLS=1 (CI, after `uv tool install ymprint`) the app's own
 * Settings check must also find ym and a Python that imports ymprint.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const release = resolve("release");
const expectTools = process.env.YM_EXPECT_TOOLS === "1";
// YM_EXPECT_APPS: the bundled apps the installer must carry and serve, by name
// ("ymdraw"), or "bundled" for every app bundled-apps.json names.
const expectApps = process.env.YM_EXPECT_APPS === "bundled"
  ? JSON.parse(readFileSync(new URL("../bundled-apps.json", import.meta.url), "utf8")).apps.map((a) => a.name)
  : (process.env.YM_EXPECT_APPS ?? "").split(/[\s,]+/).filter(Boolean);
// YM_EXPECT_UV=1: the app carries the uv bundled-tools.json pins, and it runs.
const expectUv = process.env.YM_EXPECT_UV === "1"
  ? JSON.parse(readFileSync(new URL("../bundled-tools.json", import.meta.url), "utf8")).tools.find((t) => t.name === "uv").version
  : null;
const candidates = {
  linux: [join(release, "linux-unpacked", "ymstudio")],
  win32: [join(release, "win-unpacked", "YmStudio.exe")],
  // The build for this machine's own chip first: the Intel build runs under
  // Rosetta on Apple Silicon, whose first launch can take minutes.
  darwin: (process.arch === "arm64" ? ["mac-arm64", "mac"] : ["mac", "mac-arm64"])
    .filter((d) => existsSync(join(release, d)))
    .map((d) => join(release, d, "YmStudio.app", "Contents", "MacOS", "YmStudio")),
}[process.platform] ?? [];
const exe = candidates.find((p) => existsSync(p));
if (!exe) {
  console.error("No packaged app found in", release, "tried:", candidates);
  process.exit(1);
}
// Windows ships an installer and a portable exe: both must have been built.
let portable = null;
if (process.platform === "win32") {
  const files = readdirSync(release);
  for (const want of [/-win-x64\.exe$/, /-win-x64-portable\.exe$/]) {
    if (!files.some((f) => want.test(f))) {
      console.error("Missing", want, "in", files);
      process.exit(1);
    }
  }
  portable = join(release, files.find((f) => /-win-x64-portable\.exe$/.test(f)));
}
const doc = resolve("examples/demo/report.yml");
const args = ["--smoke", doc, ...(process.platform === "linux" ? ["--no-sandbox"] : [])];
const logsDir = {
  win32: join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "YmStudio", "logs"),
  darwin: join(homedir(), "Library", "Logs", "YmStudio"),
  linux: join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "YmStudio", "logs"),
}[process.platform];

const newestLog = (after) => {
  if (!existsSync(logsDir)) return null;
  const logs = readdirSync(logsDir).map((f) => join(logsDir, f)).filter((f) => statSync(f).mtimeMs >= after);
  return logs.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
};

/** Checks a run's log: the header, the smoke line, and (if expected) the tools. */
function checkLog(logPath) {
  const log = logPath && existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  const problems = [];
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}  YmStudio /.test(log)) problems.push("no timestamped YmStudio header");
  if (!/\.\d{3}  Smoke test: /.test(log)) problems.push("no smoke test line");
  const tools = /Smoke tools: (\{.*\})/.exec(log)?.[1];
  if (tools) console.log("Settings check:", tools);
  if (expectTools) {
    const t = tools ? JSON.parse(tools) : null;
    if (!t?.version) problems.push(`ymprint wasn't found: ${t?.error ?? "no tools line"} (ym: ${t?.ym}, Python: ${t?.python})`);
  }
  const apps = JSON.parse(/Smoke apps: (\[.*\])/.exec(log)?.[1] ?? "[]");
  if (apps.length) console.log("Bundled apps:", JSON.stringify(apps));
  for (const name of expectApps) {
    const a = apps.find((x) => x.name === name);
    if (!a) problems.push(`bundled app ${name} isn't in the app`);
    else if (!a.served) problems.push(`bundled app ${name} ${a.version} isn't served`);
  }
  const uv = JSON.parse(/Smoke uv: (\{.*\})/.exec(log)?.[1] ?? "null");
  if (uv) console.log("Bundled uv:", JSON.stringify(uv));
  if (expectUv && !uv?.runs) problems.push(`the bundled uv didn't run: ${JSON.stringify(uv)}`);
  else if (expectUv && !uv.runs.includes(expectUv)) problems.push(`the bundled uv is ${uv.runs}, not ${expectUv}`);
  if (problems.length) console.log(`Log ${logPath}: ${problems.join("; ")}\n${log}`);
  else console.log(`Log file OK: ${logPath}`);
  return !problems.length;
}

function launch(path, { viaLog }) {
  return new Promise((done) => {
    const started = Date.now() - 1000;
    console.log("Launching", path, args.join(" "));
    const child = spawn(path, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; process.stdout.write(d); });
    child.stderr.on("data", (d) => process.stderr.write(d));
    const timer = setTimeout(() => { console.error("Smoke test timed out"); child.kill(); done(false); }, 180_000);
    child.on("exit", async (code) => {
      clearTimeout(timer);
      // The portable exe unpacks and starts the app itself: its output isn't ours, its log is.
      // It may return before that app is done, so wait for the log's last lines.
      if (viaLog) {
        for (let i = 0; i < 240; i++) {
          const l = newestLog(started);
          if (l && /Smoke tools: /.test(readFileSync(l, "utf8"))) break;
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      const ok = viaLog ? checkLog(newestLog(started)) : code === 0 && out.includes("SMOKE OK") && checkLog(out.match(/SMOKE LOG: (.+)/)?.[1]?.trim());
      console.log(ok ? `Smoke test passed: ${path}` : `Smoke test failed (exit ${code}): ${path}`);
      done(ok);
    });
  });
}

let ok = await launch(exe, { viaLog: false });
if (portable) ok = (await launch(portable, { viaLog: true })) && ok;
process.exit(ok ? 0 : 1);
