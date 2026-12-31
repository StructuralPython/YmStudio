/**
 * The editor's access to the machine: files, the schema, pasted images and
 * rendering. Electron's main process and the dev server both use these, so the
 * browser build and the desktop app behave the same.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Document, isMap, parseAllDocuments, parse as parseYaml } from "yaml";

const run = promisify(execFile);

export {
  configureTools, migrateToolSettings, missingYm, newYmCandidates, pythonCommand, toolEnv, upgradeHint, which, ymCandidates,
  ymCommand, ymInstall, type ToolSettings, type YmSource,
} from "./tools";
import { explainSpawnError, INSTALL_HINT, needsYmprint, pythonCommand, toolEnv, upgradeHint, ymCommand } from "./tools";
import { forgetRender, keepRender, lastPdf, pdfOf, sourceHash } from "./lastRender";
import { LineWorker, PAGES_SCRIPT, SLOW_REQUEST_MS, pythonChangedSince } from "./workers";

const here = typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));

export const GRAPHICS_DIR = "_graphics";
/** Drawings made in the drawing editor (ymdraw): SVG with the scene inside, so they open again. */
export const DRAWINGS_DIR = "_drawings";

export async function openDocument(path: string) {
  return { path: resolve(path), text: await readFile(path, "utf8"), untitled: isUntitled(path) };
}

// --- new documents, Save As, folders and new projects -------------------------------

/**
 * Untitled documents (File > New File) live here until Save As gives them a
 * place, like an editor's unsaved tabs: they autosave and render like any other
 * document, and come back after a restart. The desktop app keeps them in its
 * user-data folder.
 */
let untitledDir = join(tmpdir(), "ymstudio-untitled");
export function configureUntitled(dir: string) {
  untitledDir = dir;
}
export function isUntitled(path: string) {
  return dirname(resolve(path)) === resolve(untitledDir);
}

/**
 * Whether a path exists. Asynchronous: this runs in the app's main process, which
 * also passes on keyboard input, and on a network or cloud drive (Egnyte,
 * OneDrive, a mapped share) a synchronous check can stall for seconds.
 * Keep synchronous file access out of everything that runs while typing.
 */
export const exists = (p: string) => access(p).then(() => true, () => false);

/**
 * A new, empty document. With 'at', that file (which must not exist yet), its
 * folder made if needed; without, the next free Untitled-N.yml.
 */
export async function newDocument(at?: string): Promise<string> {
  if (at) {
    const path = resolve(/\.ya?ml$/i.test(at) ? at : `${at}.yml`);
    if (await exists(path)) throw new Error(`${basename(path)} already exists there`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, "", { encoding: "utf8", flag: "wx" });
    return path;
  }
  await mkdir(untitledDir, { recursive: true });
  for (let n = 1; ; n++) {
    const path = join(untitledDir, `Untitled-${n}.yml`);
    if (!(await exists(path))) {
      await writeFile(path, "", "utf8");
      return path;
    }
  }
}

/** The project config (`*.ymprint.yml`) nearest above 'dir', as ymprint finds it, or null. */
export async function projectConfigAbove(dir: string): Promise<string | null> {
  for (let d = resolve(dir); ; d = dirname(d)) {
    try {
      const hit = (await readdir(d)).find((f) => /\.ymprint\.ya?ml$/i.test(f));
      if (hit) return join(d, hit);
    } catch { /* unreadable: keep going up */ }
    if (dirname(d) === d) return null;
  }
}

const NEEDS_024 = (what: string) =>
  `${what} a file in a project needs ymprint 0.24 or later, so the project config is updated too: ${upgradeHint()}`;

/** What a rename or delete changed in the project config, and what to know. */
export interface FileChange { changes: string[]; notes: string[] }

/**
 * Renames a file in its folder, keeping its extension: 'stem' is the new name
 * without it. In a project, ymprint does it (as `ymproj rename`), so the project
 * config's entries follow the file. No folders, no clobbering.
 */
export async function renameFile(path: string, stem: string): Promise<FileChange & { path: string }> {
  const from = resolve(path);
  const name = stem.trim();
  if (!name || /[\\/:*?"<>|]/.test(name) || name === "." || name === "..") throw new Error(`"${stem}" can't be a file name`);
  if (!(await stat(from)).isFile()) throw new Error(`${basename(from)} isn't a file`);
  const to = join(dirname(from), name + extname(from));
  if (to === from) return { path: from, changes: [], notes: [] };
  // A case-only change on a case-insensitive disk is the same file: allowed.
  if ((await exists(to)) && to.toLowerCase() !== from.toLowerCase()) throw new Error(`${basename(to)} already exists there`);
  if (await projectConfigAbove(dirname(from))) {
    const worker = await ymDaemon(dirname(from), true);
    if (!worker || !daemon?.features.has("rename")) throw new Error(NEEDS_024("Renaming"));
    const r = answer(await worker.request({ cmd: "rename", path: from, to }, 60_000, undefined, { keepOnTimeout: true }));
    return { path: String(r.path), changes: r.changes ?? [], notes: r.notes ?? [] };
  }
  await rename(from, to);
  return { path: to, changes: [], notes: [] };
}

/** Makes the folder 'path' (its parents too); an existing one is an error. */
export async function createFolder(path: string): Promise<{ path: string }> {
  const p = resolve(path);
  const name = basename(p);
  if (!name || /[*?"<>|]/.test(name) || name === "." || name === "..") throw new Error(`"${name}" can't be a folder name`);
  if (await exists(p)) throw new Error(`${name} already exists there`);
  await mkdir(p, { recursive: true });
  return { path: p };
}

/**
 * Renames or moves a file or folder to 'to', which must not exist. In a project,
 * ymprint does it (as `ymproj rename`), so the project config's entries follow:
 * for a folder, every entry under it (ymprint 0.45+).
 */
export async function movePath(path: string, to: string): Promise<FileChange & { path: string }> {
  const from = resolve(path);
  const target = resolve(to);
  const name = basename(target);
  if (!name || /[*?"<>|]/.test(name) || name === "." || name === "..") throw new Error(`"${name}" can't be a name`);
  const folder = (await stat(from)).isDirectory();
  if (target === from) return { path: from, changes: [], notes: [] };
  if (folder && (target + sep).startsWith(from + sep)) throw new Error(`${basename(from)} can't move into itself`);
  // A case-only change on a case-insensitive disk is the same file: allowed.
  if ((await exists(target)) && target.toLowerCase() !== from.toLowerCase()) throw new Error(`${name} already exists in ${basename(dirname(target))}`);
  const config = await projectConfigAbove(dirname(from));
  if (config && (!folder || !(resolve(config) + sep).startsWith(from + sep))) {
    const worker = await ymDaemon(dirname(from), true);
    if (!worker || !daemon?.features.has("rename")) throw new Error(NEEDS_024(folder ? "Renaming" : "Moving"));
    if (folder && !daemon.features.has("rename_folder")) {
      throw new Error(`Renaming or moving a folder in a project needs ymprint 0.45 or later, so the project config is updated too: ${upgradeHint()}`);
    }
    const r = answer(await worker.request({ cmd: "rename", path: from, to: target }, 60_000, undefined, { keepOnTimeout: true }));
    return { path: String(r.path), changes: r.changes ?? [], notes: r.notes ?? [] };
  }
  await mkdir(dirname(target), { recursive: true });
  await rename(from, target);
  return { path: target, changes: [], notes: [] };
}

/**
 * Makes the partial 'path' a block of its project named 'code' (`_beamcheck`), or with
 * 'remove' takes the block 'code' out, as `ymproj block` does (ymprint 0.46+).
 */
export async function blockPartial(path: string, code: string, remove = false): Promise<FileChange & { code: string; source: string; params: string[] }> {
  const p = resolve(path);
  const start = (await stat(p).then((s) => s.isDirectory(), () => false)) ? p : dirname(p);
  if (!(await projectConfigAbove(start))) throw new Error("A partial becomes a block in a project: make the folder a project first.");
  const worker = await ymDaemon(start, true);
  if (!worker || !daemon?.features.has("partial_blocks")) {
    throw new Error(`Blocks made from partials need ymprint 0.46 or later: ${upgradeHint()}`);
  }
  const r = answer(await worker.request(remove ? { cmd: "block", path: p, remove: code } : { cmd: "block", path: p, code }, 60_000));
  return { code: String(r.code), source: String(r.source), params: r.params ?? [], changes: r.changes ?? [], notes: r.notes ?? [] };
}

/** The values a field may take, each with the label to show. */
export interface FieldChoices { choices: { value: unknown; label: string }[]; note: string | null }

/**
 * The choices of each field of the block 'code' in the document 'doc', given the
 * fields set in 'value', from the block's choices function (ymprint 0.47+). Fields not
 * named are not narrowed. 'error' is a problem to show on the card.
 */
export async function blockChoices(doc: string, code: string, value: unknown): Promise<{ fields: Record<string, FieldChoices>; error: string | null }> {
  const d = resolve(doc);
  const worker = await ymDaemon(dirname(d), true);
  if (!worker) return { fields: {}, error: "ymprint isn't running, so this card's choices can't be worked out." };
  if (!daemon?.features.has("block_choices")) {
    return { fields: {}, error: `This block's choices need ymprint 0.47 or later: ${upgradeHint()}` };
  }
  const r = answer(await worker.request({ cmd: "choices", code, value: value ?? {}, doc: d }, 15_000));
  return { fields: (r.fields ?? {}) as Record<string, FieldChoices>, error: r.error ?? null };
}

/**
 * Deletes a file, as `ymproj remove --delete` does: in a project, ymprint first
 * takes it out of the project config (`_build`, `_data`, `from:` lists,
 * `_render`). Then to the system trash when 'trash' is given (the desktop app),
 * else for good (the dev server). Files only.
 */
export async function deleteFile(path: string, trash?: (path: string) => Promise<void>): Promise<FileChange & { trashed: boolean }> {
  const p = resolve(path);
  if (!(await stat(p)).isFile()) throw new Error(`${basename(p)} isn't a file`);
  const out: FileChange = { changes: [], notes: [] };
  if (await projectConfigAbove(dirname(p))) {
    const worker = await ymDaemon(dirname(p), true);
    if (!worker || !daemon?.features.has("remove")) throw new Error(NEEDS_024("Deleting"));
    const r = answer(await worker.request({ cmd: "remove", path: p }, 60_000, undefined, { keepOnTimeout: true }));
    out.changes = r.changes ?? [];
    out.notes = [...(r.notes ?? [])];
    if (r.readers?.length) out.notes.push(`These steps read data it provided, on their last build: ${r.readers.join("; ")}.`);
  }
  if (trash) {
    await trash(p);
    return { ...out, trashed: true };
  }
  await rm(p);
  return { ...out, trashed: false };
}

/**
 * The `_graphics/` files a document's text refers to (the images YmStudio saved
 * for it): every YAML value that is a path in `_graphics/`.
 */
export function graphicsIn(text: string): string[] {
  const found = new Set<string>();
  const visit = (v: unknown) => {
    if (typeof v === "string") {
      const t = v.trim().replace(/^\.\//, "");
      if (/^_graphics\/[^\n]+$/.test(t)) found.add(t);
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") Object.values(v).forEach(visit);
  };
  try {
    visit(parseYaml(text));
  } catch {
    // Not valid YAML: a path written plainly still counts.
    for (const m of text.matchAll(/(?:^|[\s"'\[{,:])((?:\.\/)?_graphics\/[^\s"'\]},#]+)/gm)) found.add(m[1].replace(/^\.\//, ""));
  }
  return [...found];
}

/**
 * Saves 'text' as 'to' (Save As). The images it uses from `_graphics/` beside
 * 'from' are copied to `_graphics/` beside 'to' (an existing file there is kept).
 * An untitled document is then removed, with the images only it used.
 */
export async function saveDocumentAs(from: string, to: string, text: string) {
  const target = resolve(/\.ya?ml$/i.test(to) ? to : `${to}.yml`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, text, "utf8");
  const src = dirname(resolve(from));
  const copied: string[] = [];
  if (src !== dirname(target)) {
    for (const rel of graphicsIn(text)) {
      const a = join(src, rel);
      const b = join(dirname(target), rel);
      if ((await exists(a)) && !(await exists(b))) {
        await mkdir(dirname(b), { recursive: true });
        await writeFile(b, await readFile(a));
        copied.push(rel);
      }
    }
  }
  if (isUntitled(from) && resolve(from) !== target) await discardUntitled(from, text);
  return { path: target, savedAt: new Date().toISOString(), copied };
}

/**
 * Removes an untitled document (left empty, or saved elsewhere) and the images
 * in the untitled folder that no other untitled document uses.
 */
export async function discardUntitled(path: string, text?: string) {
  if (!isUntitled(path) || !(await exists(path))) return;
  const own = graphicsIn(text ?? (await readFile(path, "utf8")));
  rmSync(path, { force: true });
  rmSync(path.replace(/\.ya?ml$/i, ".pdf"), { force: true }); // its preview
  const others = await Promise.all(
    readdirSync(untitledDir).filter((f) => /\.ya?ml$/i.test(f)).map((f) => readFile(join(untitledDir, f), "utf8").catch(() => "")),
  );
  const used = new Set(others.flatMap(graphicsIn));
  for (const rel of own) if (!used.has(rel)) rmSync(join(untitledDir, rel), { force: true });
}

/** Never walked: tools' folders, not the user's files */
const SKIP_DIRS = new Set(["node_modules", "__pycache__", "site-packages"]);
/** Walked for the folder tree, but their files aren't documents: build output, pasted images */
const NOT_DOCS = new Set(["_graphics", "build", "dist"]);
const MAX_FILES = 2000;

/**
 * What's in a folder and its subfolders (not hidden ones, tools' folders or virtual
 * environments), as paths relative to it with "/": 'files' are the documents (.yml,
 * not project configs, not under build output or _graphics) and Python files, for
 * the project pane's lists; 'others' are all the other files, for the folder tree.
 */
export async function listFolder(root: string): Promise<{ root: string; files: string[]; others: string[]; dirs: string[]; truncated: boolean }> {
  const top = resolve(root);
  const files: string[] = [];
  const others: string[] = [];
  /** Every folder walked (empty ones too), for the folder tree */
  const dirs: string[] = [];
  const full = () => files.length + others.length >= MAX_FILES;
  const walk = async (dir: string, depth: number, docs: boolean) => {
    if (full() || depth > 6) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    // A virtual environment (a folder with pyvenv.cfg) holds no documents.
    if (depth > 0 && entries.some((e) => e.name === "pyvenv.cfg" && !e.isDirectory())) return;
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const p = join(dir, e.name);
      const rel = relative(top, p).split(/[\\/]/).join("/");
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        const sub = await readdir(p).catch(() => [] as string[]);
        if (sub.includes("pyvenv.cfg")) continue;
        dirs.push(rel);
        await walk(p, depth + 1, docs && !NOT_DOCS.has(e.name));
      } else {
        const doc = docs && ((/\.ya?ml$/i.test(e.name) && !/\.ymprint\.ya?ml$/i.test(e.name)) || /\.py$/i.test(e.name));
        (doc ? files : others).push(rel);
      }
      if (full()) return;
    }
  };
  await walk(top, 0, true);
  return { root: top, files, others, dirs, truncated: full() };
}

const INIT_SCRIPT = [
  "import json, pathlib, sys",
  "from ymprint.scaffold import ScaffoldError, is_home, start_project",
  "from ymprint.app import default_app",
  "folder, command, helpers = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]",
  // The app behind the ym command (des for des.exe) starts its projects from its own
  // template, as `des init` would; plain ymprint's has none. Found as the inspector finds it.
  "sys.path.insert(0, helpers)",
  "sys.dont_write_bytecode = True  # no __pycache__ beside the app's own files",
  "from inspect_vars import app_of_command",
  "sys.dont_write_bytecode = False",
  "app = app_of_command(command) or default_app",
  "if is_home(folder):",
  "    print(json.dumps({'error': 'That is your home folder: a project there would hold everything under it. Choose or make a folder for the project.'})); sys.exit()",
  "try:",
  "    r = start_project(folder, template=getattr(app, 'project_template', None))",
  "except (ScaffoldError, OSError) as e:",
  "    print(json.dumps({'error': str(e)})); sys.exit()",
  "print(json.dumps({'config': str(r.config), 'copied': list(r.copied)}))",
].join("\n");

/** One of the Python helpers shipped beside this file (unpacked from app.asar in a packaged app, where Python can read it). */
function helperScript(name: string): string {
  return [
    join(here.replace(/app\.asar(?=[\\/]|$)/, "app.asar.unpacked"), name),
    join(here, name),
    join(here, "../host-node", name),
  ].find((p) => existsSync(p))!;
}

/**
 * Starts a ymprint project in 'folder' (made if needed), as `ymproj init FOLDER`
 * (or a custom app's `init`) does: a project config named after the folder, from
 * the app's project template if it has one. Refuses the home folder and a
 * folder already in a project.
 */
export async function initProject(folder: string): Promise<{ config: string; copied: string[] }> {
  await mkdir(resolve(folder), { recursive: true });
  // Through the ym command's own daemon (ymprint 0.39+): the app starts the project as its `init` would.
  const worker = await ymDaemon(resolve(folder), true);
  if (worker && daemon?.worker === worker && daemon.features.has("init")) {
    return answer(await worker.request({ cmd: "init", path: resolve(folder) }, 60_000, undefined, { keepOnTimeout: true }));
  }
  // An older ymprint: its Python, with the app found behind the command's name.
  toolOutput("new project", "this ymprint's daemon can't start a project (ymprint 0.39 can): using its Python");
  const [cmd, ...args] = pythonCommand();
  const { stdout } = await run(cmd, [...args, "-c", INIT_SCRIPT, resolve(folder), commandName(), dirname(helperScript("inspect_vars.py"))], { env: toolEnv(), cwd: resolve(folder) }).catch((e) => {
    toolOutput("new project", String(e?.stderr || e?.message || e));
    throw explainSpawnError(e, `ymprint's Python (${cmd})`);
  });
  const r = JSON.parse(stdout.trim().split("\n").pop() || "{}");
  if (r.error) throw new Error(r.error);
  return r;
}

export async function saveDocument(path: string, text: string) {
  await writeFile(path, text, "utf8");
  return { path: resolve(path), savedAt: new Date().toISOString() };
}

const MODELINE = /^#\s*yaml-language-server:\s*\$schema=(\S+)/m;

/**
 * The document's schema: the file its modeline names (what `ymproj add` sets up),
 * else the one `*.schema.json` in its project's folder (the folder of the project
 * config; the document's own folder outside a project), else a fresh `ym schema`.
 * Folders above the project aren't searched: a schema there belongs to something
 * else. Nor is the file's name required, so an app of any name works; with two
 * schema files in the folder, there is no telling which is meant.
 */
export async function loadSchema(docPath: string): Promise<{ schema: unknown; from: string }> {
  const text = await readFile(docPath, "utf8").catch(() => "");
  const m = MODELINE.exec(text.split("\n").slice(0, 5).join("\n"));
  const config = await projectConfigAbove(dirname(resolve(docPath)));
  // A project with blocks made from partials: their fields follow the partials' `_vars`,
  // which a schema file doesn't, so ask ymprint each time.
  if (config && /^_blocks\s*:/m.test(await readFile(config, "utf8").catch(() => ""))) {
    return freshSchema(docPath, dirname(config));
  }
  if (m && !/^https?:/.test(m[1])) {
    const file = resolve(dirname(docPath), m[1]);
    if (await exists(file)) return { schema: JSON.parse(await readFile(file, "utf8")), from: file };
  }
  const dir = config ? dirname(config) : dirname(resolve(docPath));
  const found = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".schema.json"));
  if (found.length === 1) return { schema: JSON.parse(await readFile(join(dir, found[0]), "utf8")), from: join(dir, found[0]) };
  return freshSchema(docPath, config ? dir : undefined);
}

/** `ym schema`, with the project's partials and blocks when 'project' is given. */
async function freshSchema(docPath: string, project?: string): Promise<{ schema: unknown; from: string }> {
  const [cmd, ...args] = ymCommand();
  const extra = project ? ["--project", project] : [];
  const { stdout } = await run(cmd, [...args, "schema", ...extra], { maxBuffer: 32 << 20, cwd: dirname(resolve(docPath)), env: toolEnv() }).catch((e) => {
    toolOutput("ym schema", `failed (${[cmd, ...args].join(" ")}):\n${e?.stderr || e?.message || e}`);
    throw explainSpawnError(e, "ymprint's `ym` command, needed to read the block schema,");
  });
  return { schema: JSON.parse(stdout), from: `${ymCommand().join(" ")} schema${project ? " --project" : ""}` };
}

/** The page, the first template's margins and the content box, in points (ymprint's render reports it). */
export interface PageBox {
  size: [number, number];
  margins: { top: number; right: number; bottom: number; left: number };
  content: { width: number; height: number };
}

/**
 * A slide deck's render, as ymprint 0.27+ reports it: the layouts the deck can use,
 * and where each slide and its frames landed (points from the page's top-left).
 */
export interface SlideMap {
  layouts: Record<string, { frames: { name: string; box: number[]; fraction: number[]; valign: string; overflow: string }[] }>;
  pages: {
    slide: number;
    page: number;
    title: string;
    layout: string;
    template: string;
    size: [number, number];
    frames: { name: string; box: [number, number, number, number]; scale: number; filled: boolean }[];
  }[];
}

/** A font family a document can name, as `ym fonts --json` lists it. */
export interface FontInfo {
  family: string;
  /** "project", "bundled", "PDF standard" or "system". */
  source: string;
  format: string;
}

/** `ym fonts` answers, by project folder: reading installed fonts can take seconds the first time. */
const fontLists = new Map<string, { at: number; fonts: Promise<FontInfo[]> }>();
const FONT_LIST_MS = 5 * 60_000;

/**
 * The font families a document can name (`ym fonts --json`, ymprint 0.26+): the
 * project's, ymprint's bundled ones, the standard PDF fonts and this computer's,
 * with only the usable ones. Asked once per project folder every few minutes; an
 * older ymprint, or a failure, gives none.
 */
export async function listFonts(docPath: string): Promise<FontInfo[]> {
  const dir = dirname(resolve(docPath));
  const config = await projectConfigAbove(dir);
  const key = folderKey(config ? dirname(config) : dir);
  const cached = fontLists.get(key);
  if (cached && Date.now() - cached.at < FONT_LIST_MS) return cached.fonts;
  const [cmd, ...args] = ymCommand();
  const asked = Date.now();
  const fonts = run(cmd, [...args, "fonts", "--json"], { maxBuffer: 16 << 20, cwd: dir, env: toolEnv(), timeout: 120_000 })
    .then(({ stdout }) => {
      const took = Date.now() - asked;
      if (took >= SLOW_REQUEST_MS) toolOutput("ym fonts", `listed in ${took} ms`);
      const list: any[] = JSON.parse(stdout)?.fonts ?? [];
      return list
        .filter((f) => f && f.usable !== false && typeof f.family === "string")
        .map((f) => ({ family: f.family, source: String(f.source ?? ""), format: String(f.format ?? "") }));
    })
    .catch((e) => {
      toolOutput("ym fonts", `no font list after ${Date.now() - asked} ms (${[cmd, ...args].join(" ")} fonts --json; ymprint 0.26 or later lists fonts):\n${e?.stderr || e?.message || e}`);
      return [] as FontInfo[];
    });
  fontLists.set(key, { at: Date.now(), fonts });
  return fonts;
}

const EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
};

/**
 * Saves a pasted or dropped image next to the document, in `_graphics/`, and
 * returns its path relative to the document: the `source` of an `_img` block.
 * Names are the document's name and a counter: `report-01.png`, `report-02.png`.
 * A file that was dropped keeps its own name, made unique.
 */
export async function saveImage(docPath: string, bytes: Uint8Array, mime: string, name?: string) {
  const dir = join(dirname(resolve(docPath)), GRAPHICS_DIR);
  await mkdir(dir, { recursive: true });
  const ext = (name && extname(name).toLowerCase()) || EXT[mime] || ".png";
  const stem = name
    ? basename(name, extname(name)).replace(/[^\w.-]+/g, "-")
    : basename(docPath, extname(docPath));
  const file = await freeName(dir, stem, ext, !!name);
  await writeFile(join(dir, file), bytes);
  return { source: `${GRAPHICS_DIR}/${file}`, bytes: bytes.length };
}

/** A file name in 'dir' not yet taken: stem.ext (when 'plain'), then stem-01.ext, stem-02.ext, … */
async function freeName(dir: string, stem: string, ext: string, plain: boolean): Promise<string> {
  const taken = new Set(await readdir(dir));
  for (let n = plain ? 0 : 1; ; n++) {
    const file = n === 0 ? `${stem}${ext}` : `${stem}-${String(n).padStart(2, "0")}${ext}`;
    if (!taken.has(file)) return file;
  }
}

function drawingFile(docPath: string, source: string): string {
  const path = assetPath(docPath, source);
  if (extname(path).toLowerCase() !== ".svg") throw new Error(`A drawing is an SVG file: ${source} is not.`);
  return path;
}

/** A drawing's SVG text, for `source` relative to the document or absolute; null when there's no file yet. */
export async function readDrawing(docPath: string, source: string): Promise<string | null> {
  try {
    return await readFile(drawingFile(docPath, source), "utf8");
  } catch (e: any) {
    if (e?.code === "ENOENT") return null;
    throw e;
  }
}

/**
 * Writes a drawing: over `source` when given, otherwise as a new file in
 * _drawings/ named after the document (report-01.svg, …). Returns its source.
 */
export async function saveDrawing(docPath: string, svg: string, source?: string): Promise<{ source: string }> {
  if (source) {
    const path = drawingFile(docPath, source);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, svg, "utf8");
    return { source };
  }
  const dir = join(dirname(resolve(docPath)), DRAWINGS_DIR);
  await mkdir(dir, { recursive: true });
  const file = await freeName(dir, basename(docPath, extname(docPath)).replace(/[^\w.-]+/g, "-"), ".svg", false);
  await writeFile(join(dir, file), svg, "utf8");
  return { source: `${DRAWINGS_DIR}/${file}` };
}

// ---- A PDF page under a drawing (ymprint 0.36+: the daemon's "underlay") ----

const NEEDS_UNDERLAY = () => needsYmprint("Drawing over a PDF", "0.36");
const MAX_PDFS = 500;

/** The folder a drawing's own paths are relative to: its file's, or _drawings/ for a drawing not saved yet. */
function drawingDir(docPath: string, source: string | null): string {
  return source ? dirname(drawingFile(docPath, source)) : join(dirname(resolve(docPath)), DRAWINGS_DIR);
}

/**
 * Where to look for PDFs: the project's folder (where its *.ymprint.yml is, up
 * to five folders up); outside a project, the folder above the document's, as
 * the drawings are often in a folder beside the calculations.
 */
async function searchRoot(docPath: string): Promise<string> {
  let dir = dirname(resolve(docPath));
  for (let i = 0; i < 6; i++) {
    const names = await readdir(dir).catch(() => [] as string[]);
    if (names.some((n) => /\.ymprint\.ya?ml$/i.test(n))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return dirname(dirname(resolve(docPath)));
}

/**
 * The PDFs in the document's project (or folder) and the folders in it, but not
 * documents' own PDFs (x.pdf beside x.yml): {pdf} as the drawing names it,
 * relative to its folder, and {label} relative to the project.
 */
export async function listPdfs(docPath: string, source: string | null): Promise<{ files: { pdf: string; label: string }[] }> {
  const root = await searchRoot(docPath);
  const from = drawingDir(docPath, source);
  const found: string[] = [];
  const walk = async (dir: string, depth: number) => {
    if (found.length >= MAX_PDFS || depth > 6) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    if (depth > 0 && entries.some((e) => e.name === "pyvenv.cfg" && !e.isDirectory())) return;
    const names = new Set(entries.map((e) => e.name.toLowerCase()));
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(p, depth + 1);
      } else if (/\.pdf$/i.test(e.name) && !/\.tmp\.pdf$/i.test(e.name)) {
        const stem = e.name.slice(0, -4).toLowerCase();
        if (names.has(`${stem}.yml`) || names.has(`${stem}.yaml`)) continue; // a document's own
        found.push(p);
        if (found.length >= MAX_PDFS) return;
      }
    }
  };
  await walk(root, 0);
  const slash = (p: string) => p.split(/[\\/]/).join("/");
  return { files: found.map((p) => ({ pdf: slash(relative(from, p)), label: slash(relative(root, p)) })) };
}

/** The daemon, when it reads PDFs for drawings. */
async function underlayDaemon(docPath: string): Promise<LineWorker> {
  const worker = await ymDaemon(dirname(resolve(docPath)), true);
  if (!worker || !daemon?.features.has("underlay")) throw new Error(NEEDS_UNDERLAY());
  return worker;
}

/**
 * What the drawing editor asks of YmStudio for a drawing ('source': its file, or
 * null for a new one), as ymdraw's src/host.ts describes: "pdfs", "pages", "underlay".
 */
export async function drawingRequest(docPath: string, source: string | null, what: string, args: Record<string, unknown>): Promise<unknown> {
  if (what === "pdfs") return listPdfs(docPath, source);
  if (what !== "pages" && what !== "underlay") throw new Error(`The drawing editor asked for ${JSON.stringify(what)}, which this YmStudio doesn't know.`);
  const pdf = typeof args.pdf === "string" ? args.pdf : "";
  if (!/\.pdf$/i.test(pdf)) throw new Error("That isn't a PDF.");
  const path = resolve(drawingDir(docPath, source), pdf);
  const request =
    what === "pages"
      ? { cmd: "pdf", path, thumbs: typeof args.thumbs === "number" ? args.thumbs : 0 }
      : {
          cmd: "underlay", path, page: args.page,
          ...(Array.isArray(args.clip) ? { clip: args.clip } : {}),
          ...(typeof args.image_px === "number" ? { image_px: Math.round(args.image_px) } : {}),
          ...(args.lines === false ? { lines: false } : {}),
        };
  const ask = async () => answer(await (await underlayDaemon(docPath)).request(request, 60_000, undefined, { keepOnTimeout: true }));
  try {
    return await ask();
  } catch (e: any) {
    // Its helper was replaced (a render needed another, or the settings changed): ask the new one.
    if (!/helper (was|has) stopped/.test(String(e?.message))) throw e;
    return ask();
  }
}

const MAX_DOWNLOAD = 25 * 1024 * 1024;

/**
 * Downloads an image from an http(s) URL into _graphics/, named after the URL's
 * file. Anything that isn't an image (by Content-Type), or is over 25 MB, or
 * takes more than 20 s, is refused.
 */
export async function saveImageFromUrl(docPath: string, url: string) {
  const u = new URL(url);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only http and https images can be downloaded.");
  const res = await fetch(u, { signal: AbortSignal.timeout(20_000), redirect: "follow" });
  if (!res.ok) throw new Error(`The image could not be downloaded (HTTP ${res.status}).`);
  const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!mime.startsWith("image/")) throw new Error(`That URL is not an image (${mime || "no type"}).`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_DOWNLOAD) throw new Error("The image is over 25 MB.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_DOWNLOAD) throw new Error("The image is over 25 MB.");
  const name = decodeURIComponent(u.pathname.split("/").pop() || "") || undefined;
  return saveImage(docPath, bytes, mime, name && /\.\w+$/.test(name) ? name : undefined);
}

/** An image's file, for `source` relative to the document or absolute. */
/**
 * A tool's stderr, on the app's stderr with a label so the log says which run
 * it came from: "[ym convert report.yml] …".
 */
export function toolOutput(label: string, text: string) {
  const t = text.replace(/\s+$/, "");
  if (!t) return;
  process.stderr.write(t.split("\n").map((l) => `[${label}] ${l}`).join("\n") + "\n");
}

export function assetPath(docPath: string, source: string) {
  return isAbsolute(source) ? source : resolve(dirname(resolve(docPath)), source);
}

// ---- Rendering --------------------------------------------------------------

/**
 * A new folder under 'root' for one render's page images. Older ones are
 * removed, except the newest, which may still be on screen: live preview
 * renders often, and each render gets new file names so nothing shows a
 * cached page.
 */
export function freshPagesDir(root: string): string {
  mkdirSync(root, { recursive: true });
  const names = readdirSync(root).filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(a) - Number(b));
  for (const old of names.slice(0, -1)) rmSync(join(root, old), { recursive: true, force: true });
  let n = Date.now();
  while (existsSync(join(root, String(n)))) n++;
  return join(root, String(n));
}

/** Where a render of the unsaved text goes: a temp copy per document. */
export function previewPdf(docPath: string) {
  const digest = createHash("sha1").update(resolve(docPath)).digest("hex").slice(0, 12);
  return join(tmpdir(), "ymstudio-preview", digest, basename(docPath, extname(docPath)) + ".pdf");
}

/** The ym command's daemon, when it has one (ymprint 0.21+), for the document's folder. */
let daemon: { command: string; dir: string; cwd: string; worker: LineWorker; features: Set<string> } | null = null;
/** ym commands found to have no `daemon` (older ymprint): they use `ym convert`. */
const noDaemon = new Set<string>();
/** ym commands whose daemon must start in the document's folder: it can't serve another ("any_folder", ymprint 0.25.2+). */
const needsFolder = new Set<string>();
/**
 * Where a daemon that serves any folder starts: a local folder. Starting a process
 * is synchronous, so with its folder on a network or cloud drive (Egnyte, say)
 * Windows could hold up the whole app while it reached it: a log showed stalls of
 * 85 s and 41 s while the daemon started in a folder on such a drive. Until a
 * command's daemon has said whether it serves any folder, it starts here too.
 */
const localFolder = () => tmpdir();
/** The Python that makes page images, and whether it has PyMuPDF. */
let pagesWorker: { key: string; worker: LineWorker } | null = null;

const DAEMON_START_MS = 120_000;
const RENDER_MS = 300_000;

/**
 * Stops the helper processes (they also stop by themselves when the app exits)
 * and forgets which commands had no daemon: the next render looks again, e.g.
 * after Settings change or ymprint is upgraded.
 */
export function stopWorkers() {
  daemon?.worker.close();
  pagesWorker?.worker.close();
  completer?.worker.close();
  daemon = pagesWorker = null;
  completer = null;
  noDaemon.clear();
  needsFolder.clear();
}

/** What the running daemon can do ("text", "project", …: ymprint 0.22+), or null with no daemon. */
/** The ymprint version its Python has (and that Python's own), for About YmStudio; null when it can't say. */
export async function toolVersions(): Promise<{ ymprint: string | null; python: string | null; error: string | null }> {
  const [cmd, ...args] = pythonCommand();
  try {
    // The module's own version: what runs, even where an editable install's metadata is stale.
    const script = "import importlib.metadata as m, platform, ymprint; print(getattr(ymprint, '__version__', None) or m.version('ymprint')); print(platform.python_version())";
    const { stdout } = await run(cmd, [...args, "-c", script], { env: toolEnv(), timeout: 30_000 });
    const [ymprint, python] = stdout.trim().split("\n").slice(-2).map((l) => l.trim());
    return { ymprint: ymprint || null, python: python || null, error: null };
  } catch (e: any) {
    return { ymprint: null, python: null, error: String(e?.stderr || e?.message || e).trim().split("\n").pop() ?? null };
  }
}

export async function daemonFeatures(dir: string): Promise<Set<string> | null> {
  return (await ymDaemon(dir)) ? daemon!.features : null;
}

/** One spelling per folder: resolved, and on Windows in one case (its paths ignore case). */
const folderKey = (dir: string) => (process.platform === "win32" ? resolve(dir).toLowerCase() : resolve(dir));

/**
 * The ym command's daemon, started in 'dir' if it isn't running there. A render
 * needs it in the document's folder, which a document's Python reads relative
 * files from. With 'anyFolder' (the project pane, build, add, rename, delete:
 * requests that carry full paths), the running daemon serves wherever it was
 * started. Those once restarted it in the project's folder, and the next render
 * restarted it back, so with a project open every save paid for a fresh start.
 */
async function ymDaemon(dir: string, anyFolder = false): Promise<LineWorker | null> {
  const [cmd, ...args] = ymCommand();
  const command = JSON.stringify([cmd, ...args]);
  if (noDaemon.has(command)) return null;
  dir = resolve(dir);
  // A daemon still starting: wait for it, so its features say whether it can serve
  // this folder too, rather than stop it (at launch the pane and the first render
  // both ask for one at once).
  if (daemon && !anyFolder && daemon.command === command && !daemon.worker.closed && daemon.dir !== folderKey(dir)) {
    const starting = daemon.worker;
    await starting.ready.catch(() => {});
    if (daemon?.worker !== starting) return ymDaemon(dir, anyFolder);
  }
  const stale = daemon && (
    daemon.command !== command || daemon.worker.closed ||
    (!anyFolder && (
      // ymprint 0.25.2+ renders each document in its own folder: one daemon serves all.
      (daemon.dir !== folderKey(dir) && !daemon.features.has("any_folder")) ||
      (await pythonChangedSince(dir, daemon.worker.started))
    ))
  );
  if (daemon && stale) {
    daemon.worker.close();
    daemon = null;
  }
  if (!daemon) {
    const label = `${basename(cmd)} daemon`;
    const cwd = needsFolder.has(command) ? dir : localFolder();
    const worker = new LineWorker(cmd, [...args, "daemon", "--no-watch"], {
      cwd,
      env: toolEnv(),
      readyTimeoutMs: DAEMON_START_MS,
      log: (t) => toolOutput(label, t),
      logSlowStart: false,
    });
    daemon = { command, dir: folderKey(cwd), cwd, worker, features: new Set() };
  }
  const { worker } = daemon;
  try {
    const ready = await worker.ready;
    if (ready.protocol !== 1) throw new Error(`speaks protocol ${ready.protocol}, not 1`);
    if (daemon?.worker === worker && !daemon.features.size) {
      daemon.features = new Set(ready.features ?? []);
      if (!daemon.features.has("any_folder")) needsFolder.add(command);
      toolOutput(`${basename(cmd)} daemon`, `ready: ${ready.app ?? "ymprint"} with ymprint ${ready.ymprint ?? "?"}, in ${daemon.cwd} (${startTimes(worker)})`);
    }
    // A daemon for one folder, started away from this document's before that was known: start it again there.
    if (!anyFolder && daemon?.worker === worker && !daemon.features.has("any_folder") && daemon.dir !== folderKey(dir)) {
      return ymDaemon(dir, anyFolder);
    }
    return worker;
  } catch (e: any) {
    const why = String(e?.message ?? e);
    // An older ymprint: Typer says "No such command 'daemon'".
    if (/no such command|ENOENT/i.test(why)) noDaemon.add(command);
    toolOutput("render", `no daemon (${why.split("\n").pop()}); using convert`);
    if (daemon?.worker === worker) daemon = null;
    worker.close(true);
    return null;
  }
}

/** How long a helper took to start, for the log: the whole start, and the part that held up this thread. */
function startTimes(worker: LineWorker): string {
  return `started in ${worker.readyMs ?? Date.now() - worker.started} ms, of which starting the process held up the app ${worker.spawnMs} ms`;
}

/** Where a failed render went wrong, as the daemon reports it. */
export interface RenderErrorAt {
  kind?: string;
  type?: string;
  block?: string;
  occurrence?: number;
  /** Set when the error is in a partial: its files, the document first */
  include_chain?: string[];
  line?: number;
  column?: number;
}

type Rendered =
  | { ok: true; pdf: string; log: string; via: "daemon" | "convert"; slides?: SlideMap; page?: PageBox; report?: unknown }
  | { ok: false; log: string; error?: RenderErrorAt; unsupported?: boolean; page?: PageBox; report?: unknown };

async function renderWithDaemon(docPath: string, dest: string, text?: string): Promise<Rendered | null> {
  const worker = await ymDaemon(dirname(resolve(docPath)));
  if (!worker) return null;
  if (text != null && !daemon?.features.has("text")) return null;
  let m;
  try {
    // ymprint 0.35+: the same render also reports the variables and `_py` outputs, so the
    // document runs once per render, not again for an inspection.
    const report = !!daemon?.features.has("render_report");
    m = await worker.request({ cmd: "render", source: resolve(docPath), dest, ...(text != null ? { text } : {}), ...(report ? { report: true } : {}) }, RENDER_MS);
  } catch (e: any) {
    // The daemon stopped mid-render: start afresh next time, and use convert now.
    toolOutput("render", `the daemon stopped (${String(e?.message ?? e).split("\n").pop()}); using convert`);
    if (daemon?.worker === worker) daemon = null;
    worker.close(true);
    return null;
  }
  if (m.event === "error") return { ok: false, log: String(m.message) };
  if (!m.ok) {
    const { text: _t, message: _m, ...at } = m.error ?? {};
    return { ok: false, log: String(m.error?.text || m.error?.message || "Render failed"), error: at, ...(m.page ? { page: m.page as PageBox } : {}), ...(m.report ? { report: m.report } : {}) };
  }
  const warnings: string[] = m.warnings ?? [];
  const locked = m.locked ? [`${basename(dest)} is open in another program; showing a copy: ${m.pdf}`] : [];
  return { ok: true, pdf: String(m.pdf), log: [...warnings, ...locked].join("\n"), via: "daemon", ...(m.slides ? { slides: m.slides as SlideMap } : {}), ...(m.page ? { page: m.page as PageBox } : {}), ...(m.report ? { report: m.report } : {}) };
}

async function renderWithConvert(docPath: string, dest: string): Promise<Rendered> {
  const [cmd, ...args] = ymCommand();
  const started = Date.now();
  try {
    const r = await run(cmd, [...args, "convert", resolve(docPath), "--dest", dest], {
      cwd: dirname(resolve(docPath)),
      maxBuffer: 16 << 20,
      env: toolEnv(),
    });
    toolOutput(`ym convert ${basename(docPath)}`, r.stderr);
    return { ok: true, pdf: dest, log: (r.stdout + r.stderr).trim(), via: "convert" };
  } catch (e: any) {
    toolOutput(`ym convert ${basename(docPath)}`, `failed (${[cmd, ...args].join(" ")}):\n${e?.stderr || e?.stdout || e?.message || e}`);
    const log = e?.code === "ENOENT" ? `ymprint's \`ym\` command wasn't found (tried: ${cmd}).\n\n${INSTALL_HINT}` : String(e.stderr || e.stdout || e.message).trim();
    return { ok: false, log };
  } finally {
    // A one-off Python for this render: its own time, apart from any wait for the daemon before it.
    toolOutput("render", `convert took ${Date.now() - started} ms`);
  }
}

async function pageImages(pdf: string, pagesDir: string): Promise<string[]> {
  const py = pythonCommand();
  const key = JSON.stringify(py);
  if (!pagesWorker || pagesWorker.key !== key || pagesWorker.worker.closed) {
    pagesWorker?.worker.close();
    pagesWorker = {
      key,
      worker: new LineWorker(py[0], [...py.slice(1), "-c", PAGES_SCRIPT], {
        env: toolEnv(),
        readyTimeoutMs: 60_000,
        log: (t) => toolOutput("page previews", t),
      }),
    };
  }
  const { worker } = pagesWorker;
  try {
    const ready = await worker.ready;
    if (!ready.fitz) {
      toolOutput("page previews", `none: ${ready.why ?? "no PyMuPDF"}`);
      return [];
    }
    await mkdir(pagesDir, { recursive: true });
    const m = await worker.request({ pdf, dir: pagesDir, dpi: 110 }, 120_000);
    if (m.error) throw new Error(m.error);
    return Array.from({ length: Number(m.pages) }, (_, i) => join(pagesDir, `page-${i + 1}.png`));
  } catch (e: any) {
    /* no page images: the PDF itself is still there */
    toolOutput("page previews", `none: ${String(e?.message || e).trim().split("\n").pop()}`);
    if (pagesWorker?.worker === worker) pagesWorker = null;
    worker.close(true);
    return [];
  }
}

/**
 * Renders the document and returns the PDF's path, plus PNGs of its pages when
 * PyMuPDF is at hand (for a preview that needs no PDF viewer). Uses the ym
 * command's daemon when it has one, which stays loaded between renders, and
 * `ym convert` otherwise.
 */
export async function renderPdf(docPath: string, pagesDir?: string, opts: { text?: string } = {}) {
  const started = Date.now();
  let r: Rendered;
  // Read before rendering: an edit saved meanwhile then makes the PDF stale, as it should.
  const source = opts.text == null ? await sourceHash(docPath) : null;
  if (opts.text != null) {
    // Unsaved text: only the daemon can render it (ymprint 0.22+), to a preview
    // copy, so the document's own PDF always matches the saved file.
    const dest = previewPdf(docPath);
    await mkdir(dirname(dest), { recursive: true });
    r = (await renderWithDaemon(docPath, dest, opts.text)) ?? {
      ok: false, unsupported: true,
      log: `Previewing unsaved changes needs ymprint 0.22 or later (${upgradeHint()}). Save to render.`,
    };
  } else {
    const dest = pdfOf(docPath);
    r = (await renderWithDaemon(docPath, dest)) ?? (await renderWithConvert(docPath, dest));
  }
  const rendered = Date.now() - started;
  if (!r.ok) return { ok: false as const, log: r.log, ms: rendered, error: r.error, unsupported: r.unsupported, page: r.page, report: r.report };
  const pages = pagesDir ? await pageImages(r.pdf, pagesDir) : [];
  const ms = Date.now() - started;
  toolOutput(`render ${basename(docPath)}`, `rendered in ${rendered} ms by ${r.via}, ${ms} ms with page images`);
  // Whether a render of unsaved text would work: tells the editor it can preview as you type.
  const canRenderText = r.via === "daemon" && !!daemon?.features.has("text");
  // Whether `_frame` works anywhere in a slide (ymprint 0.28+): the editor then has no frame rules of its own.
  const nestedFrames = r.via === "daemon" && !!daemon?.features.has("nested_frame");
  if (opts.text == null) {
    // With the PDF open elsewhere (locked), the daemon writes a copy: the PDF beside the document is still the old one.
    if (samePath(r.pdf, pdfOf(docPath))) await keepRender(docPath, source, { slides: r.slides, page: r.page, nestedFrames, report: r.report });
    else await forgetRender(docPath);
  }
  return { ok: true as const, pdf: r.pdf, pages, log: r.log, ms, via: r.via, canRenderText, nestedFrames, size: (await stat(r.pdf)).size, slides: r.slides, page: r.page, report: r.report };
}

const samePath = (a: string, b: string) =>
  process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

/**
 * The PDF an earlier render left beside the document, with images of its pages and
 * what else that render gave, or null when there is none. The document isn't run.
 */
export async function lastRender(docPath: string, pagesDir?: string) {
  const last = await lastPdf(docPath);
  if (!last) return null;
  const pages = pagesDir ? await pageImages(last.pdf, pagesDir) : [];
  const { slides, page, nestedFrames, report } = last.extras as { slides?: SlideMap; page?: PageBox; nestedFrames?: boolean; report?: unknown };
  return { pdf: last.pdf, pages, renderedAt: last.renderedAt, stale: last.stale, sure: last.sure, slides, page, nestedFrames, report };
}

// ---- Projects (through the daemon, ymprint 0.22+) ----------------------------

export interface ProjectStep {
  id: string;
  path: string;
  kind: string;
  origin: string;
  status: string;
  reasons: string[];
}
/** A block made from a partial (`_blocks` in the project config, ymprint 0.46+). */
export interface ProjectBlock {
  code: string | null;
  source: string | null;
  path: string | null;
  params: string[];
  problem: string | null;
}
export type ProjectInfo =
  | { root: string; config: string; name: string; problem: string | null; steps: ProjectStep[]; sources: { name: string; origin: string; produced: boolean; exists: boolean; partial?: boolean }[]; blocks?: ProjectBlock[] }
  | { root: null; unsupported?: string };

const NEEDS_022 = () => needsYmprint("Projects", "0.22");
const NEEDS_PARTIAL = () => needsYmprint("Adding a partial", "0.34");

async function projectDaemon(path: string, feature: string): Promise<LineWorker> {
  const dir = (await stat(path).then((s) => s.isDirectory(), () => false)) ? path : dirname(resolve(path));
  const worker = await ymDaemon(dir, true);
  if (!worker || !daemon?.features.has(feature)) throw new Error(NEEDS_022());
  return worker;
}

const answer = (m: any) => {
  if (m.event === "error") throw new Error(String(m.message));
  const { event: _e, id: _i, ...rest } = m;
  return rest;
};

/** The project around a document: its documents and scripts with their build status. */
export async function projectInfo(docPath: string): Promise<ProjectInfo> {
  let worker: LineWorker;
  try {
    worker = await projectDaemon(docPath, "project");
  } catch (e: any) {
    return { root: null, unsupported: String(e?.message ?? e) };
  }
  try {
    return answer(await worker.request({ cmd: "project", path: resolve(docPath) }, 60_000, undefined, { keepOnTimeout: true }));
  } catch (e: any) {
    // Its helper was replaced (a render needed another, or the settings changed): ask the new one.
    if (!/helper (was|has) stopped/.test(String(e?.message))) throw e;
    worker = await projectDaemon(docPath, "project");
    return answer(await worker.request({ cmd: "project", path: resolve(docPath) }, 60_000, undefined, { keepOnTimeout: true }));
  }
}

/**
 * Creates and registers a document in the project, as `ymproj add` does; returns its path.
 * With 'partial', a partial, as `ymproj add --partial NAME`; with 'data', a data file, as
 * `ymproj add --data NAME`; NAME from the file's name.
 */
export async function addToProject(
  path: string, opts: { partial?: boolean; data?: boolean } = {},
): Promise<{ path: string; registered: string[]; notes: string[]; existing: boolean }> {
  const worker = await projectDaemon(dirname(resolve(path)), "add");
  if (opts.partial && !daemon?.features.has("add_partial")) throw new Error(NEEDS_PARTIAL());
  if (opts.data && !daemon?.features.has("add_data")) throw new Error(`Adding a data file needs ymprint 0.41 or later (${upgradeHint()}).`);
  const request = { cmd: "add", path: resolve(path), ...(opts.partial ? { partial: true } : {}), ...(opts.data ? { data: true } : {}) };
  return answer(await worker.request(request, 60_000, undefined, { keepOnTimeout: true }));
}

export interface BuildStep {
  step: string;
  path: string;
  kind: string;
  status: string;
  reasons: string[];
  seconds: number;
  detail: string;
  failures: string[];
  error?: { text?: string; message?: string };
}
export interface BuildResult {
  ok: boolean;
  seconds: number | null;
  counts?: Record<string, number>;
  steps: BuildStep[];
  error?: { text?: string; message?: string };
}

/** Runs `ym build` on the project around 'path', calling 'onStep' as each step finishes. */
export async function buildProject(path: string, onStep?: (s: BuildStep) => void, all = false): Promise<BuildResult> {
  const worker = await projectDaemon(path, "build");
  const m = await worker.request({ cmd: "build", path: resolve(path), all }, 3_600_000, (p) => {
    const { event: _e, id: _i, ...step } = p;
    onStep?.(step as BuildStep);
  });
  return answer(m);
}

export function relativeTo(docPath: string, file: string) {
  return relative(dirname(resolve(docPath)), file).split("\\").join("/");
}

/**
 * Renders the document's current text once and reports its variables: values,
 * types, where each came from, and which exist before each block. See
 * inspect_vars.py.
 */
export async function inspectVars(docPath: string, text: string): Promise<unknown> {
  // ymprint 0.25.2+: the running daemon inspects, in the app that renders (a custom
  // app's blocks, fonts and hooks), without starting Python again.
  const worker = await ymDaemon(dirname(resolve(docPath)), true);
  if (worker && daemon?.worker === worker && daemon.features.has("inspect")) {
    return answer(await worker.request({ cmd: "inspect", source: resolve(docPath), text }, RENDER_MS));
  }
  return inspectWithScript(docPath, text);
}

/** The ym command's name (des for des.exe), whose console script the inspector finds the app behind. */
export function commandName(): string {
  const parts = ymCommand();
  return parts[parts.length - 1].split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat)$/i, "");
}

function inspectWithScript(docPath: string, text: string): Promise<unknown> {
  // In a packaged app the script is unpacked beside app.asar, where Python can read it.
  const script = [
    join(here.replace(/app\.asar(?=[\\/]|$)/, "app.asar.unpacked"), "inspect_vars.py"),
    join(here, "inspect_vars.py"),
    join(here, "../host-node/inspect_vars.py"),
  ].find((p) => existsSync(p))!;
  const [cmd, ...args] = pythonCommand();
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, [...args, script, resolve(docPath), "--stdin", "--command", commandName()], { cwd: dirname(resolve(docPath)), env: toolEnv() });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      toolOutput("variables", `couldn't start ${cmd}: ${e.message}`);
      reject(explainSpawnError(e, `ymprint's Python (${cmd})`));
    });
    child.on("close", (code) => {
      toolOutput(`variables ${basename(docPath)}`, err);
      try {
        resolvePromise(JSON.parse(out));
      } catch {
        toolOutput(`variables ${basename(docPath)}`, `no report (exit ${code})`);
        reject(new Error(`Variables could not be read (exit ${code}): ${err.trim().split("\n").slice(-3).join(" ")}`));
      }
    });
    child.stdin.end(text);
  });
}

/** What a partial takes and gives, read without running it: by ymprint when it can (partial_info.py). */
export interface PartialInfo {
  path?: string;
  about?: string | null;
  /** 'text': the default as the partial writes it (`6.0`, not the 6 that JSON makes of it) */
  params?: { name: string; default: unknown; note: string | null; text?: string }[];
  needs?: { name: string; where: string }[];
  creates?: { name: string; where: string }[];
  headings?: string[];
  includes?: string[];
  /** The document's data names that are partials, to offer as `path` */
  partials: string[];
  error: string | null;
  /** Who read it: the installed ymprint (ymprint.partials, 0.23+), or YmStudio's own reader */
  reader?: "ymprint" | "own";
}

export interface PyCompletion { name: string; complete: string; type: string; description: string }

/** The Python helper for completions (py_complete.py), one per ymprint Python. */
let completer: { key: string; worker: LineWorker; jedi: boolean } | null = null;

/**
 * Completions at 'line' (from 1) and 'column' (from 0) of 'source': Jedi's when
 * it is installed in ymprint's Python, else the names the source defines, the
 * keywords and builtins. 'source' is the document's earlier Python, then the block.
 */
export async function completePython(docPath: string, source: string, line: number, column: number): Promise<{ jedi: boolean; items: PyCompletion[] }> {
  const m = await askCompleter({ source, line, column, path: resolve(docPath) });
  return { jedi: !!m.jedi, items: m.items ?? [] };
}

export interface PySignature { name: string; params: string[]; active: number | null; doc: string }

/** The call the cursor is in (Jedi's signatures, or the fallback's): its parameters, and which one the cursor is at. */
export async function signaturePython(docPath: string, source: string, line: number, column: number): Promise<{ jedi: boolean; items: PySignature[] }> {
  const m = await askCompleter({ kind: "signatures", source, line, column, path: resolve(docPath) });
  return { jedi: !!m.jedi, items: m.items ?? [] };
}

async function askCompleter(request: Record<string, unknown>) {
  const [cmd, ...args] = pythonCommand();
  const key = JSON.stringify([cmd, ...args]);
  if (completer && (completer.key !== key || completer.worker.closed)) {
    completer.worker.close();
    completer = null;
  }
  if (!completer) {
    const script = [
      join(here.replace(/app\.asar(?=[\\/]|$)/, "app.asar.unpacked"), "py_complete.py"),
      join(here, "py_complete.py"),
      join(here, "../host-node/py_complete.py"),
    ].find((p) => existsSync(p))!;
    const worker = new LineWorker(cmd, [...args, script], { env: toolEnv(), readyTimeoutMs: 60_000, log: (t) => toolOutput("completions", t) });
    completer = { key, worker, jedi: false };
  }
  const c = completer;
  const ready = await c.worker.ready;
  c.jedi = !!ready.jedi;
  const m = await c.worker.request(request, 20_000);
  if (m.event === "error") throw new Error(String(m.message));
  return m;
}

/** 'ref' is an `_include` path: a data name or an absolute path; "" lists the partials only. */
export async function partialInfo(docPath: string, ref: string): Promise<PartialInfo> {
  // Through the ym command's own daemon (ymprint 0.39+), which reads partials as it renders them.
  const worker = await ymDaemon(dirname(resolve(docPath)), true);
  const info = worker && daemon?.worker === worker && daemon.features.has("partial")
    ? answer(await worker.request({ cmd: "partial", doc: resolve(docPath), name: ref }, 30_000, undefined, { keepOnTimeout: true })) as PartialInfo
    : await partialInfoWithScript(docPath, ref);
  return withDefaultTexts(info);
}

/** Each parameter's default as the partial's `_vars` writes it, so a copy of it keeps `6.0` a float. */
async function withDefaultTexts(info: PartialInfo): Promise<PartialInfo> {
  if (!info.path || !info.params?.length) return info;
  try {
    for (const d of parseAllDocuments(await readFile(info.path, "utf8"))) {
      if (!("contents" in d) || !isMap(d.contents)) continue;
      const vars = d.contents.get("_vars", true);
      if (!isMap(vars)) continue;
      for (const pair of vars.items) {
        const p = info.params.find((x) => x.name === String((pair.key as any)?.value ?? pair.key));
        const v = pair.value as any;
        if (!p || !v) continue;
        const bare = v.clone();
        bare.comment = bare.commentBefore = undefined; // the note travels on its own
        p.text = new Document(bare).toString({ lineWidth: 0 }).trimEnd();
      }
      break;
    }
  } catch { /* the defaults as JSON have them */ }
  return info;
}

/** An older ymprint: YmStudio's own reader, run on its Python (it uses ymprint.partials when there is one). */
function partialInfoWithScript(docPath: string, ref: string): Promise<PartialInfo> {
  const script = [
    join(here.replace(/app\.asar(?=[\\/]|$)/, "app.asar.unpacked"), "partial_info.py"),
    join(here, "partial_info.py"),
    join(here, "../host-node/partial_info.py"),
  ].find((p) => existsSync(p))!;
  const [cmd, ...args] = pythonCommand();
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, [...args, script, "--doc", resolve(docPath), ref], { cwd: dirname(resolve(docPath)), env: toolEnv() });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => reject(explainSpawnError(e, `ymprint's Python (${cmd})`)));
    child.on("close", (code) => {
      try {
        resolvePromise(JSON.parse(out));
      } catch {
        reject(new Error(`The partial could not be read (exit ${code}): ${err.trim().split("\n").slice(-2).join(" ")}`));
      }
    });
  });
}
