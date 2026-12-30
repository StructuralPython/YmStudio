/**
 * YmStudio, the desktop app: one window per document, the editor UI from dist/
 * (or the Vite dev server), and the host functions over IPC.
 *
 *   npm run electron -- path/to/report.yml
 *   YmStudio --smoke path/to/report.yml    (CI: open, check the editor loaded, quit)
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell } from "electron";
import { execFile } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { release as osRelease } from "node:os";
import { readFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as fsHost from "../host-node/fsHost";
import { configureRenderRecords } from "../host-node/lastRender";
import { bundledUv, bundledUvVersion, configureBundledTools } from "../host-node/bundledTools";
import * as ymEnv from "../host-node/ymEnv";
import { installedLauncher, installLauncher, launcherPath, removeLauncher } from "../host-node/launcher";
import { APP_MIME, appFile, HOST_PROTOCOLS, listApps } from "../host-node/apps";
import { logFile, startLog, stopLog } from "./log";

// Images and PDFs of the open document, without opening file:// to the page.
protocol.registerSchemesAsPrivileged([
  { scheme: "ymasset", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // Bundled apps (the drawing editor): ymapp://<name>/<file>, from resources/apps/<name>/.
  { scheme: "ymapp", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

/** The bundled apps' folder: the installers' resources/apps, or apps/ in the checkout (scripts/fetch-apps.mjs). */
const appsDir = () => (app.isPackaged ? join(process.resourcesPath, "apps") : join(__dirname, "../apps"));

const recentFile = () => join(app.getPath("userData"), "recent.json");
function recent(): string[] {
  try {
    return JSON.parse(readFileSync(recentFile(), "utf8"));
  } catch {
    return [];
  }
}
function remember(path: string) {
  const list = [path, ...recent().filter((p) => p !== path)].slice(0, 10);
  writeFileSync(recentFile(), JSON.stringify(list));
  app.addRecentDocument(path);
}

// --- settings: where ymprint is ---------------------------------------------------
interface Settings extends fsHost.ToolSettings {
  /** Write stderr to a log file in the logs folder (default on). */
  logToFile?: boolean;
  /** YmStudio's own ymprint: packages added to every build of it. */
  envExtras?: string[];
  /** YmStudio's own ymprint: a firm's own package index, instead of PyPI. */
  envIndexUrl?: string;
  /** The YmStudio version whose tested set the author said "Later" to at start-up. */
  envOfferDeclined?: string;
}
const settingsFile = () => join(app.getPath("userData"), "settings.json");
function readSettings(): Settings {
  try {
    return JSON.parse(readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
}
function writeSettings(s: Settings) {
  writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
  fsHost.configureTools(s);
}

/**
 * The line of a failed command's output worth showing: "not found" for a
 * missing program, else the last line with words in it, without the borders
 * of rich/typer error panels or Python traceback noise.
 */
export function failure(err: any, stderr: string): string {
  if (err?.code === "ENOENT") return "not found.";
  if (err?.killed) return "it took too long to answer.";
  const lines = stderr.split("\n").map((l) => l.replace(/[\u2500-\u257f]/g, "").trim()).filter((l) => /\w/.test(l));
  return lines.pop() ?? String(err?.message ?? err);
}

/** Run a command and collect its result, for the Settings window's check. */
function run(cmd: string[], args: string[]): Promise<{ ok: boolean; out: string; error: string }> {
  return new Promise((done) =>
    execFile(cmd[0], [...cmd.slice(1), ...args], { timeout: 60_000, env: fsHost.toolEnv() }, (err, stdout, stderr) =>
      done({ ok: !err, out: String(stdout).trim(), error: err ? failure(err, String(stderr)) : "" }),
    ),
  );
}

/**
 * What the app would run, and whether it works: shown in the Settings window.
 * ym is checked with --help (it has no --version), and the Python by importing
 * ymprint, which is what the variable inspector needs; that also gives the version.
 * Jedi, for Python completions and parameter hints, is optional: its version or null.
 */
async function detect(): Promise<{ ym: string; python: string; version: string | null; error: string | null; jedi: string | null }> {
  const ym = fsHost.ymCommand();
  const python = fsHost.pythonCommand();
  const [y, p, j] = await Promise.all([
    run(ym, ["--help"]),
    run(python, ["-c", "import importlib.metadata as m, ymprint; print(m.version('ymprint'))"]),
    run(python, ["-c", "import jedi; print(jedi.__version__)"]),
  ]);
  const errors = [!y.ok && `ym didn't run: ${y.error}`, !p.ok && `The Python can't import ymprint: ${p.error}`].filter(Boolean);
  return {
    ym: ym.join(" "),
    python: python.join(" "),
    version: errors.length ? null : `ymprint ${p.out.split("\n").pop()}`,
    error: errors.length ? errors.join(" ") : null,
    jedi: j.ok ? j.out.split("\n").pop() || "installed" : null,
  };
}

// --- the log file ----------------------------------------------------------------
const logsDir = () => app.getPath("logs");
/** Start or stop the log to match the setting; the header says what's running. */
function applyLogSetting() {
  if (readSettings().logToFile === false) return stopLog();
  if (logFile()) return;
  startLog(logsDir(), [
    `YmStudio ${app.getVersion()} (Electron ${process.versions.electron}, ${process.platform} ${process.arch}, ${osRelease()})`,
    `ym: ${fsHost.ymCommand().join(" ")} (source: ${readSettings().ymSource ?? "not chosen"}${fsHost.missingYm() ? ", missing" : ""})`,
    `Python: ${fsHost.pythonCommand().join(" ")}`,
    `Bundled uv: ${bundledUv() ? `${bundledUvVersion()} (${bundledUv()})` : "none"}`,
    `Settings: ${settingsFile()}`,
  ]);
}
const logState = () => ({ enabled: readSettings().logToFile !== false, file: logFile(), dir: logsDir() });

// Crashes go to the log too, without changing how they're handled.
process.on("uncaughtExceptionMonitor", (e) => console.error(`Uncaught error in the app: ${e?.stack ?? e}`));
process.on("unhandledRejection", (e: any) => console.error(`Unhandled rejection in the app: ${e?.stack ?? e}`));

/** An editor window's warnings, errors and crashes, on stderr (and so in the log). */
function logWindow(win: BrowserWindow, name: string) {
  win.webContents.on("console-message", (e: any) => {
    const level = e.level ?? e.params?.level;
    const message = e.message ?? e.params?.message;
    const where = e.sourceId ? ` (${String(e.sourceId).split("/").pop()}:${e.lineNumber})` : "";
    if (level === "error" || level === 3) console.error(`[${name}] error: ${message}${where}`);
    else if (level === "warning" || level === 2) console.error(`[${name}] warning: ${message}${where}`);
  });
  win.webContents.on("render-process-gone", (_e, d) => console.error(`[${name}] crashed: ${d.reason} (exit ${d.exitCode})`));
  win.webContents.on("unresponsive", () => console.error(`[${name}] stopped responding`));
  win.webContents.on("responsive", () => console.error(`[${name}] responding again`));
  win.webContents.on("did-fail-load", (_e, code, desc, url) => console.error(`[${name}] failed to load ${url}: ${desc} (${code})`));
}

const smoke = process.argv.includes("--smoke");
const docArg = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => /\.ya?ml$/i.test(a));

function createWindow(doc?: string) {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    title: "YmStudio",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      plugins: true, // Chromium's PDF viewer
      additionalArguments: doc ? [`--ym-doc=${resolve(doc)}`] : [],
    },
  });
  // Links in documents open in the browser, not in the editor window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    // The editor's own views (the variables window) open as app windows.
    const own = url.startsWith("file://") || (process.env.YM_DEV_URL && url.startsWith(process.env.YM_DEV_URL));
    if (own) return { action: "allow", overrideBrowserWindowOptions: { width: 640, height: 760, title: "YmStudio" } };
    shell.openExternal(url);
    return { action: "deny" };
  });
  logWindow(win, doc ? basename(doc) : "window");
  win.webContents.on("did-create-window", (child) => logWindow(child, "variables window"));
  if (process.env.YM_DEV_URL) win.loadURL(process.env.YM_DEV_URL);
  else win.loadFile(join(__dirname, "../dist/index.html"));
  return win;
}

/**
 * The bundled example (a footbridge report with variables, a data table and a
 * hand calculation), copied to Documents the first time so it can be edited
 * and rendered: the install folder may be read-only.
 */
function openExample() {
  const source = app.isPackaged ? join(process.resourcesPath, "examples", "demo") : join(__dirname, "..", "examples", "demo");
  const dest = join(app.getPath("documents"), "YmStudio example");
  if (!existsSync(join(dest, "report.yml"))) cpSync(source, dest, { recursive: true });
  createWindow(join(dest, "report.yml"));
}

let settingsWin: BrowserWindow | null = null;
/** The Settings window; 'first' opens it as the first-run screen (no ymprint chosen yet). */
function openSettings(opts: { first?: boolean; update?: "tested" } = {}) {
  if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 680,
    height: 520,
    title: "YmStudio settings",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  logWindow(settingsWin, "settings window");
  const query: Record<string, string> = { view: "settings", ...(opts.first ? { first: "1" } : {}), ...(opts.update ? { update: opts.update } : {}) };
  if (process.env.YM_DEV_URL) settingsWin.loadURL(`${process.env.YM_DEV_URL}?${new URLSearchParams(query)}`);
  else settingsWin.loadFile(join(__dirname, "../dist/index.html"), { query });
}

/**
 * CI's check that a packaged app works: the window opens, the page and the
 * preload load, the document opens over IPC and the editor shows its blocks.
 */
function runSmoke(win: BrowserWindow) {
  const fail = (why: string) => {
    console.error(`SMOKE FAIL: ${why}`);
    app.exit(1);
  };
  const timer = setTimeout(() => fail("timed out after 90 s"), 90_000);
  win.webContents.on("render-process-gone", (_e, d) => fail(`renderer gone: ${d.reason}`));
  win.webContents.once("did-finish-load", async () => {
    // The document is open when its block cards show and the status has moved
    // past "Opening…" (to the schema's block count, or an error to report).
    let state: any = {};
    for (let i = 0; i < 120; i++) {
      state = await win.webContents.executeJavaScript(
        `({ bridge: !!window.ymBridge, blocks: document.querySelectorAll(".bn-block-content").length,
            cards: document.querySelectorAll(".ym-card").length, status: document.querySelector(".status")?.textContent ?? "",
            name: document.querySelector(".doc .name")?.textContent ?? "" })`,
      );
      if (state.status && state.status !== "Opening…") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    clearTimeout(timer);
    const summary = `${state.name}: ${state.blocks} blocks, ${state.cards} block cards; status "${state.status}"`;
    if (state.bridge && state.cards > 0 && /blocks from/.test(state.status)) {
      console.error(`Smoke test: ${summary}`); // into the log, which smoke.mjs checks
      // What the Settings window would say about ym and its Python.
      const tools = JSON.stringify(await detect());
      console.error(`Smoke tools: ${tools}`);
      // The bundled uv: there, and it runs.
      const uvPath = bundledUv();
      const uvRun = uvPath ? await run([uvPath], ["--version"]) : null;
      console.error(`Smoke uv: ${JSON.stringify({ path: uvPath, version: bundledUvVersion(), runs: uvRun?.ok ? uvRun.out : null, error: uvRun?.error ?? null })}`);
      console.log(`SMOKE TOOLS: ${tools}`);
      // Each bundled app, as the page loads it: its ymapp.json and its entry page.
      const apps = JSON.stringify(await win.webContents.executeJavaScript(
        `window.ymBridge.apps().then((list) => Promise.all(list.map(async (a) => {
           const ok = async (u) => { try { return (await fetch(u)).ok; } catch { return false; } };
           return { name: a.name, version: a.version, protocol: a.protocol,
                    served: (await ok(new URL("ymapp.json", a.url).href)) && (await ok(a.url)) };
         })))`,
      ));
      console.error(`Smoke apps: ${apps}`);
      console.log(`SMOKE OK: ${summary}`);
      console.log(`SMOKE LOG: ${logFile()}`);
      app.exit(0);
    } else fail(`the document didn't open: ${summary}`);
  });
}

/** A File menu command, for the focused window's page to carry out. */
/**
 * The ymprint in use changed (Settings, set up, undo, remove): restart the helpers
 * and tell the editor windows, so they drop notes and errors from the old one.
 */
function ymChanged() {
  fsHost.stopWorkers();
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("ym:changed");
}
const menu = (action: string) => BrowserWindow.getFocusedWindow()?.webContents.send("ym:menu", action);

/** The requests from the window being answered now, for the stall log below. */
const running = new Map<number, string>();
let requestSeq = 0;

function handle<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R> | R) {
  ipcMain.handle(`ym:${name}`, async (_e, ...args) => {
    const id = ++requestSeq;
    running.set(id, name);
    try {
      return await fn(...(args as A));
    } finally {
      running.delete(id);
    }
  });
}

/**
 * The main process passes the window its keyboard input: while its thread is
 * busy (a synchronous file access on a slow drive, say), typing waits. Such a
 * stall is written to the log, with the requests that were under way, so it
 * can be traced.
 */
const STALL_MS = 500;
let tick = Date.now();
setInterval(() => {
  const now = Date.now();
  const late = now - tick - 250;
  tick = now;
  if (late >= STALL_MS) {
    const during = [...new Set(running.values())].join(", ") || "no request";
    console.error(`[stall] the main process was busy for ${late} ms (during: ${during})`);
  }
}, 250).unref();

handle("initial", (fromArg?: string) => {
  const last = recent().find((p) => existsSync(p));
  return fromArg ?? last ?? null;
});
handle("pick", async () => {
  const r = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: [{ name: "ymprint documents", extensions: ["yml", "yaml"] }],
  });
  return r.canceled ? null : r.filePaths[0];
});
handle("open", async (path: string) => {
  const doc = await fsHost.openDocument(path);
  remember(doc.path);
  return doc;
});
handle("save", (path: string, text: string) => fsHost.saveDocument(path, text));
handle("schema", (doc: string) => fsHost.loadSchema(doc));
handle("fonts", (doc: string) => fsHost.listFonts(doc));
handle("image", (doc: string, bytes: Uint8Array, mime: string, name?: string) =>
  fsHost.saveImage(doc, bytes, mime, name),
);
handle("image-url", (doc: string, url: string) => fsHost.saveImageFromUrl(doc, url));
handle("apps", () => listApps(appsDir(), (m) => `ymapp://${m.name}/${m.entry}`, HOST_PROTOCOLS));
handle("drawing", (doc: string, source: string) => fsHost.readDrawing(doc, source));
handle("save-drawing", (doc: string, svg: string, source?: string) => fsHost.saveDrawing(doc, svg, source));
handle("drawing-request", (doc: string, source: string | null, what: string, args: Record<string, unknown>) =>
  fsHost.drawingRequest(doc, source, what, args),
);
handle("vars", (doc: string, text: string) => fsHost.inspectVars(doc, text));
handle("partial", (doc: string, ref: string) => fsHost.partialInfo(doc, ref));
const settingsState = async () => {
  const detected = await detect();
  if (detected.error) console.error(`Settings check: ${detected.error}`);
  return {
    settings: readSettings(),
    detected,
    log: logState(),
    candidates: fsHost.ymCandidates(),
    missing: fsHost.missingYm(),
    upgrade: detected.version ? fsHost.upgradeHint() : null,
    bundledUv: bundledUv() ? { path: bundledUv()!, version: bundledUvVersion() } : null,
  };
};
handle("settings-get", settingsState);
handle("settings-set", async (s: fsHost.ToolSettings) => {
  const source: fsHost.YmSource | undefined = s.ymSource === "system" || s.ymSource === "command" || s.ymSource === "bundled" ? s.ymSource : undefined;
  // The ym in use and every one listed count as seen: none of them is offered as new.
  const seenYm = [...new Set([...(readSettings().seenYm ?? []), ...fsHost.ymCandidates()])];
  writeSettings({ ...readSettings(), ymSource: source, ymCommand: s.ymCommand, ymPython: s.ymPython, seenYm });
  if (source === "bundled") ymEnv.markInUse();
  else ymEnv.releaseInUse();
  ymChanged();
  return settingsState();
});
handle("log-set", (enabled: boolean) => {
  writeSettings({ ...readSettings(), logToFile: enabled });
  applyLogSetting();
  return logState();
});
handle("log-open", () => shell.openPath(logsDir()));
handle("render", async (doc: string, text?: string) => {
  const pagesDir = fsHost.freshPagesDir(join(app.getPath("temp"), "ymstudio-pages"));
  const r = await fsHost.renderPdf(doc, pagesDir, { text });
  if (!r.ok) return r;
  // The PDF's file is rewritten in place: a query keeps the viewer from showing a cached copy.
  const url = (p: string) => `ymasset://file/?path=${encodeURIComponent(p)}&v=${Date.now()}`;
  return { ok: true, log: r.log, ms: r.ms, via: r.via, canRenderText: r.canRenderText, nestedFrames: r.nestedFrames, slides: r.slides, page: r.page, report: r.report, pdfUrl: url(r.pdf), pageUrls: r.pages.map(url) };
});
handle("last-render", async (doc: string) => {
  // Pages of its own: freshPagesDir clears older folders, and a render may be writing one under ymstudio-pages.
  const r = await fsHost.lastRender(doc, fsHost.freshPagesDir(join(app.getPath("temp"), "ymstudio-pages-last")));
  if (!r) return null;
  const { pdf, pages, renderedAt, stale, sure, ...extras } = r;
  const url = (p: string) => `ymasset://file/?path=${encodeURIComponent(p)}&v=${Date.now()}`;
  return { ok: true, log: "", ms: 0, ...extras, pdfUrl: url(pdf), pageUrls: pages.map(url), earlier: { renderedAt, stale, sure } };
});
handle("pick-folder", async (purpose?: string) => {
  const r = purpose === "new-project"
    ? await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory", "promptToCreate"], title: "Choose or make a folder for the new project", buttonLabel: "Start project here" })
    : await dialog.showOpenDialog({ properties: ["openDirectory"], title: "Open a project (its folder)", buttonLabel: "Open project" });
  return r.canceled ? null : r.filePaths[0];
});
handle("new", (at?: string) => fsHost.newDocument(at));
handle("pick-save-as", async (from: string, folder?: string | null) => {
  const untitled = fsHost.isUntitled(from);
  const dir = untitled ? folder ?? app.getPath("documents") : dirname(from);
  const r = await dialog.showSaveDialog({
    title: "Save the document as",
    defaultPath: join(dir, basename(from)),
    filters: [{ name: "ymprint documents", extensions: ["yml", "yaml"] }],
    properties: ["createDirectory", "showOverwriteConfirmation"],
  });
  return r.canceled || !r.filePath ? null : r.filePath;
});
handle("save-as", async (from: string, to: string, text: string) => {
  const r = await fsHost.saveDocumentAs(from, to, text);
  remember(r.path);
  return r;
});
handle("discard", (path: string) => fsHost.discardUntitled(path));
handle("list-folder", (path: string) => fsHost.listFolder(path));
handle("complete-python", (doc: string, source: string, line: number, column: number) => fsHost.completePython(doc, source, line, column));
handle("signature-python", (doc: string, source: string, line: number, column: number) => fsHost.signaturePython(doc, source, line, column));
handle("rename-file", (path: string, stem: string) => fsHost.renameFile(path, stem));
handle("delete-file", (path: string) => fsHost.deleteFile(path, (p) => shell.trashItem(p)));
handle("create-folder", (path: string) => fsHost.createFolder(path));
handle("move-path", (path: string, to: string) => fsHost.movePath(path, to));
handle("block-choices", (doc: string, code: string, value: unknown) => fsHost.blockChoices(doc, code, value));
handle("block-partial", (path: string, code: string, remove: boolean) => fsHost.blockPartial(path, code, remove));
handle("init-project", (folder: string) => fsHost.initProject(folder));
handle("recent", () => recent().filter((p) => existsSync(p)));
handle("about", async () => {
  const v = await fsHost.toolVersions();
  const source = readSettings().ymSource;
  return {
    ymstudio: app.getVersion(),
    ymprint: v.ymprint,
    error: v.error,
    details: [
      `Python ${v.python ?? "?"}`,
      `Electron ${process.versions.electron}`,
      `${process.platform} ${process.arch} ${osRelease()}`,
      `ymprint from: ${process.env.YM_CMD ? "YM_CMD" : source === "bundled" ? "YmStudio's own" : source ?? "not chosen"}`,
    ],
  };
});
handle("project", (path: string) => fsHost.projectInfo(path));
handle("project-add", (path: string, partial?: boolean, data?: boolean) => fsHost.addToProject(path, { partial: !!partial, data: !!data }));
ipcMain.handle("ym:project-build", (e, path: string, all: boolean, token: string) =>
  fsHost.buildProject(path, (step) => !e.sender.isDestroyed() && e.sender.send("ym:build-step", token, step), all),
);

// --- YmStudio's own ymprint (host-node/ymEnv.ts) ------------------------------------
/** ymstudio-env/: what YmStudio's own ymprint is built from (the tested lock). */
const envFiles = () => {
  const dir = app.isPackaged ? join(process.resourcesPath, "ymstudio-env") : join(app.getAppPath(), "ymstudio-env");
  return { requirementsIn: join(dir, "requirements.in"), requirementsLock: join(dir, "requirements.lock") };
};
let envBuild: AbortController | null = null;

/** What Settings shows about YmStudio's own ymprint. */
function envStatus() {
  const c = ymEnv.readCurrent();
  const holder = ymEnv.buildLockHolder();
  const s = readSettings();
  return {
    home: ymEnv.envHome(),
    uv: bundledUv() ? { path: bundledUv()!, version: bundledUvVersion() } : null,
    current: c ? {
      env: c.env, ym: ymEnv.envYm(c), ymprint: ymEnv.envYmprintVersion(c), mode: c.spec.mode, builtBy: c.builtBy,
      builtAt: c.builtAt, previous: c.previous, extras: c.spec.extras, indexUrl: c.spec.indexUrl ?? null,
    } : null,
    building: !!envBuild,
    busyElsewhere: holder && holder.pid !== process.pid ? holder.pid : null,
    offerTested: ymEnv.offerTested(c, app.getVersion(), ymEnv.lockHash(envFiles().requirementsLock)),
    extras: s.envExtras ?? [],
    indexUrl: s.envIndexUrl ?? "",
    launcher: { installed: installedLauncher(), path: launcherPath() },
  };
}

/** Builds YmStudio's own ymprint ("tested", "latest", or "repair": again from what the current one was built from). */
async function buildOwnEnv(how: "tested" | "latest" | "repair", onLine: (line: string) => void) {
  const uv = bundledUv();
  if (!uv) throw new Error("This YmStudio doesn't carry uv, so it can't set up its own ymprint.");
  if (envBuild) throw new Error("YmStudio is already setting up ymprint.");
  const s = readSettings();
  const c = ymEnv.readCurrent();
  const spec: ymEnv.EnvSpec = {
    mode: how === "repair" ? (c?.spec.mode ?? "tested") : how,
    extras: s.envExtras ?? [],
    indexUrl: s.envIndexUrl?.trim() || null,
  };
  envBuild = new AbortController();
  const started = Date.now();
  try {
    const line = (l: string) => {
      console.error(`[own ymprint] ${l}`);
      onLine(l);
    };
    const built = await ymEnv.buildEnv({ uv, ...envFiles(), spec, ymstudioVersion: app.getVersion(), onLine: line, signal: envBuild.signal });
    // Built and checked: YmStudio uses it from now on.
    writeSettings({ ...readSettings(), ymSource: "bundled" });
    ymChanged();
    ymEnv.markInUse(built);
    console.error(`Own ymprint: ${built.env} ready in ${Math.round((Date.now() - started) / 1000)} s`);
  } finally {
    envBuild = null;
  }
  // Read after the build is over: a status taken inside it says "building" and leaves every button disabled.
  return envStatus();
}

ipcMain.handle("ym:env-status", () => envStatus());
ipcMain.handle("ym:env-build", (e, how: "tested" | "latest" | "repair", token: string) =>
  buildOwnEnv(how, (line) => !e.sender.isDestroyed() && e.sender.send("ym:env-line", token, line)).catch((err) => {
    console.error(`Own ymprint: ${err?.message ?? err}`);
    return { error: String(err?.message ?? err), status: envStatus() };
  }),
);
handle("env-cancel", () => {
  envBuild?.abort();
  return true;
});
handle("env-options", (o: { extras: string[]; indexUrl: string }) => {
  const extras = (o.extras ?? []).map((e) => e.trim()).filter(Boolean);
  writeSettings({ ...readSettings(), envExtras: extras, envIndexUrl: o.indexUrl?.trim() || undefined });
  return envStatus();
});
handle("launcher-install", () => {
  const r = installLauncher();
  console.error(`ym launcher: installed at ${r.path}${r.onPath ? "" : " (its folder isn't on PATH)"}`);
  // Never offered as a newly found ymprint.
  writeSettings({ ...readSettings(), seenYm: [...new Set([...(readSettings().seenYm ?? []), r.path])] });
  return { ...envStatus(), launcherOnPath: r.onPath };
});
handle("launcher-remove", () => {
  removeLauncher();
  return envStatus();
});
handle("env-undo", () => {
  const back = ymEnv.undoUpdate();
  ymChanged();
  if (readSettings().ymSource === "bundled") ymEnv.markInUse(back);
  console.error(`Own ymprint: back to ${back.env}`);
  return envStatus();
});
handle("env-remove", async () => {
  const size = ymEnv.envSize();
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: "Remove YmStudio's own ymprint",
    message: "Remove YmStudio's own ymprint?",
    detail: `${ymEnv.envHome()} (${Math.round(size / 1048576)} MB) will be deleted. Your documents aren't affected. You can set it up again at any time.`,
    buttons: ["Cancel", "Remove"],
    defaultId: 0,
    cancelId: 0,
  });
  if (response !== 1) return envStatus();
  ymChanged();
  ymEnv.removeEnv();
  // Nothing chosen now: Settings (open) lets the author choose another, or set it up again.
  if (readSettings().ymSource === "bundled") writeSettings({ ...readSettings(), ymSource: undefined });
  console.error("Own ymprint: removed");
  return envStatus();
});

/**
 * At start-up: this YmStudio carries newer tested versions than the ones its
 * own ymprint was built from. Asked once per YmStudio version.
 */
async function offerTestedUpdate(parent: BrowserWindow): Promise<boolean> {
  const s = readSettings();
  if (s.ymSource !== "bundled" || s.envOfferDeclined === app.getVersion()) return false;
  if (!envStatus().offerTested) return false;
  const { response } = await dialog.showMessageBox(parent, {
    type: "question",
    title: "Update ymprint",
    message: `Update ymprint to the versions tested with YmStudio ${app.getVersion()}?`,
    detail: "YmStudio's own ymprint was set up by an earlier YmStudio. The update is checked before it's used; until then, the one in use stays.",
    buttons: ["Later", "Update now"],
    defaultId: 1,
    cancelId: 0,
  });
  if (response === 1) openSettings({ update: "tested" });
  else writeSettings({ ...readSettings(), envOfferDeclined: app.getVersion() });
  return true;
}

// macOS: a document opened from the Finder or dropped on the Dock icon.
let pendingOpen: string | null = null;
app.on("open-file", (e, path) => {
  e.preventDefault();
  if (app.isReady()) createWindow(path);
  else pendingOpen = path;
});

/**
 * Settings from YmStudio 0.5.x, or with no ymprint chosen yet: pin the one in
 * use, so a ymprint installed later is offered, never switched to (uv_bundled.md).
 */
function migrateSettings(): Settings {
  const before = readSettings();
  const after = fsHost.migrateToolSettings(before);
  if (after !== before) {
    writeSettings(after);
    console.error(`Settings: ymprint source ${after.ymSource ?? "not chosen"} (${after.ymCommand ?? "none found"})`);
  }
  return after;
}

/**
 * A ymprint found on this computer that wasn't there before: offered once,
 * with the one in use kept unless the author chooses the new one.
 */
async function offerNewYm(parent: BrowserWindow) {
  const s = readSettings();
  const found = fsHost.newYmCandidates(s);
  if (!found.length) return;
  writeSettings({ ...s, seenYm: [...(s.seenYm ?? []), ...found] });
  const current = fsHost.ymCommand().join(" ");
  for (const path of found) {
    const { response } = await dialog.showMessageBox(parent, {
      type: "question",
      title: "A ymprint was found",
      message: "A ymprint was found on this computer",
      detail: `${path}\n\nYmStudio uses ${current}. Use the one found instead? You can change this at any time in Settings.`,
      buttons: ["Keep the one in use", "Use the one found"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 1) {
      writeSettings({ ...readSettings(), ymSource: "system", ymCommand: path, ymPython: undefined });
      ymChanged();
      console.error(`Settings: switched to the ymprint found at ${path}`);
      return;
    }
  }
}

app.whenReady().then(() => {
  configureBundledTools(app.isPackaged ? { resourcesDir: process.resourcesPath } : { checkoutDir: app.getAppPath() });
  fsHost.configureTools(migrateSettings());
  // YmStudio's own ymprint, if it's the one in use: mark it so another copy
  // of YmStudio doesn't delete it, and clear out old environments.
  if (readSettings().ymSource === "bundled") ymEnv.markInUse();
  ymEnv.cleanUp();
  fsHost.configureUntitled(join(app.getPath("userData"), "Untitled"));
  configureRenderRecords(join(app.getPath("userData"), "Renders"));
  applyLogSetting();
  protocol.handle("ymasset", (req) => {
    const u = new URL(req.url);
    const path = u.searchParams.get("path") ?? fsHost.assetPath(u.searchParams.get("doc")!, u.searchParams.get("source")!);
    return net.fetch(pathToFileURL(path).toString());
  });
  protocol.handle("ymapp", async (req) => {
    const u = new URL(req.url);
    const file = appFile(appsDir(), u.hostname, decodeURIComponent(u.pathname));
    if (!file) return new Response("Not found", { status: 404 });
    const type = APP_MIME[extname(file).toLowerCase()] ?? "application/octet-stream";
    // Static, public files: the page (another origin) may fetch them too.
    return new Response(await readFile(file), { headers: { "content-type": type, "access-control-allow-origin": "*" } });
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
      {
        label: "File",
        submenu: [
          { label: "New File", accelerator: "CmdOrCtrl+N", click: () => menu("new") },
          { label: "New Project…", click: () => menu("new-project") },
          { label: "New Window", accelerator: "CmdOrCtrl+Shift+N", click: () => createWindow() },
          { type: "separator" },
          { label: "Open File…", accelerator: "CmdOrCtrl+O", click: () => menu("open") },
          // Also Ctrl K Ctrl O, as in VS Code (the page handles the chord).
          { label: "Open Project…", accelerator: "CmdOrCtrl+Shift+O", click: () => menu("open-folder") },
          { label: "Quick Open…", accelerator: "CmdOrCtrl+P", click: () => menu("quick-open") },
          { label: "Commands…", accelerator: "CmdOrCtrl+Shift+P", click: () => menu("commands") },
          { type: "separator" },
          { label: "Save", accelerator: "CmdOrCtrl+S", click: () => menu("save") },
          { label: "Save As…", accelerator: "CmdOrCtrl+Shift+S", click: () => menu("save-as") },
          { type: "separator" },
          { label: "Close Project", click: () => menu("close-folder") },
          { type: "separator" },
          { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => openSettings() },
          { type: "separator" },
          { role: process.platform === "darwin" ? "close" : "quit" },
        ],
      },
      { role: "editMenu" },
      // The usual View menu without Reset Zoom: Ctrl 0 moves focus to the side pane.
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
      {
        role: "help",
        submenu: [
          { label: "Open example document", click: openExample },
          { label: "Open log folder", click: () => shell.openPath(logsDir()) },
          { type: "separator" },
          { label: "YmStudio on GitHub", click: () => shell.openExternal("https://github.com/StructuralPython/YmStudio") },
          { label: "ymprint documentation", click: () => shell.openExternal("https://github.com/StructuralPython/ymprint") },
          { type: "separator" },
          { label: "About YmStudio", click: () => menu("about") },
        ],
      },
    ]),
  );
  const win = createWindow(pendingOpen ?? docArg);
  if (smoke) runSmoke(win);
  else win.webContents.once("did-finish-load", () => {
    // No ymprint chosen yet (none found): the first-run screen. The chosen one
    // gone, or YmStudio's own not set up: Settings, which says so.
    const s = readSettings();
    if (!process.env.YM_CMD && (!s.ymSource || fsHost.missingYm())) openSettings({ first: !s.ymSource });
    else void offerTestedUpdate(win).then((asked) => { if (!asked) return offerNewYm(win); });
  });
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
app.on("will-quit", () => {
  fsHost.stopWorkers();
  envBuild?.abort();
  ymEnv.releaseInUse();
});
