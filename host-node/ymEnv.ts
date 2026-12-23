/**
 * YmStudio's own ymprint environment (uv_bundled.md, sections 3 and 11),
 * set up by the bundled uv in a folder of YmStudio's own:
 *
 *   <home>/pythons/        uv-managed CPython (UV_PYTHON_INSTALL_DIR)
 *   <home>/envs/<id>/      each environment: a plain venv
 *   <home>/current.json    which environment is in use, and the one before it
 *   <home>/build.lock      held while an environment is built or switched
 *
 * An environment is built beside the one in use, checked (ym renders a
 * document), and only then made current, so a failed or cancelled update
 * never breaks a working environment. Nothing here refers to the bundled uv's
 * path: once built, an environment needs only its Python, in <home>/pythons.
 *
 * Several YmStudio copies (an installer and a portable exe, two versions) can
 * share <home>: one builds at a time (build.lock), and an environment a
 * running copy uses (envs/<id>/.in-use-<pid>) is never deleted.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const isWin = process.platform === "win32";

/** The Python YmStudio's own environment runs on: 3.14 until a newer one is tested. */
export const ENV_PYTHON = "3.14";

/** What an environment was built from. */
export interface EnvSpec {
  /** "tested": this YmStudio's requirements.lock; "latest": requirements.in, newest of each. */
  mode: "tested" | "latest";
  /** Packages added to every build (`pandas`, `git+https://…`). */
  extras: string[];
  /** A firm's own package index (UV_DEFAULT_INDEX); unset for PyPI. */
  indexUrl?: string | null;
}

export interface EnvCurrent {
  env: string;
  previous: string | null;
  spec: EnvSpec;
  /** The YmStudio version that built it, and the sha256 of the lock it used (mode "tested"). */
  builtBy: string;
  lock: string | null;
  python: string;
  builtAt: string;
}

let homeOverride: string | null = null;

/** For tests: put <home> somewhere else. */
export function configureEnvHome(dir: string | null) {
  homeOverride = dir;
}

/** <home>: a local folder, never a roaming profile (an environment is about 650 MB). */
export function envHome(): string {
  if (homeOverride) return homeOverride;
  if (process.env.YMSTUDIO_ENV_HOME) return process.env.YMSTUDIO_ENV_HOME;
  const home = homedir();
  if (isWin) return join(process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "YmStudio", "python");
  if (process.platform === "darwin") return join(home, "Library", "Application Support", "YmStudio", "python");
  return join(process.env.XDG_DATA_HOME ?? join(home, ".local", "share"), "YmStudio", "python");
}

const currentFile = () => join(envHome(), "current.json");
const envsDir = () => join(envHome(), "envs");
const envDir = (id: string) => join(envsDir(), id);
const bin = (id: string, name: string) => join(envDir(id), isWin ? "Scripts" : "bin", name + (isWin ? ".exe" : ""));

/** The environment in use, or null when it isn't set up (or its folder has gone). */
export function readCurrent(): EnvCurrent | null {
  try {
    const c = JSON.parse(readFileSync(currentFile(), "utf8")) as EnvCurrent;
    return c?.env && existsSync(envDir(c.env)) ? c : null;
  } catch {
    return null;
  }
}

function writeCurrent(c: EnvCurrent) {
  mkdirSync(envHome(), { recursive: true });
  const tmp = `${currentFile()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(c, null, 2));
  renameSync(tmp, currentFile());
  // The id alone, for the `ym` launcher (launcher.ts), which can't read JSON.
  const plain = join(envHome(), "current-env");
  const eol = isWin ? "\r\n" : "\n"; // cmd's `set /p` reads a line up to CRLF
  writeFileSync(`${plain}.${process.pid}.tmp`, `${c.env}${eol}`);
  renameSync(`${plain}.${process.pid}.tmp`, plain);
}

/** The environment's `ym`. Null when not set up. */
export function envYm(c: EnvCurrent | null = readCurrent()): string | null {
  if (!c) return null;
  const p = bin(c.env, "ym");
  return existsSync(p) ? p : null;
}

/** The environment's Python. */
export function envPython(c: EnvCurrent | null = readCurrent()): string | null {
  if (!c) return null;
  const p = bin(c.env, "python");
  return existsSync(p) ? p : null;
}

/** The ymprint version installed in the environment in use (from its dist-info), or null. */
export function envYmprintVersion(c: EnvCurrent | null = readCurrent()): string | null {
  if (!c) return null;
  const libs = isWin ? [join(envDir(c.env), "Lib", "site-packages")] : (() => {
    try {
      return readdirSync(join(envDir(c.env), "lib")).map((d) => join(envDir(c.env), "lib", d, "site-packages"));
    } catch {
      return [];
    }
  })();
  for (const lib of libs) {
    try {
      const d = readdirSync(lib).find((n) => /^ymprint-[^-]+\.dist-info$/i.test(n));
      if (d) return d.slice("ymprint-".length, -".dist-info".length);
    } catch {
      /* not there */
    }
  }
  return null;
}

/** The sha256 of a lock file's text, to tell whether a YmStudio's tested set differs. */
export function lockHash(lockFile: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(lockFile)).digest("hex");
  } catch {
    return null;
  }
}

/** "0.6.1" > "0.6.0": numeric, part by part. */
export function newerVersion(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

/**
 * Whether this YmStudio should offer its tested set: the environment was
 * built from another lock by an older YmStudio. A newer YmStudio's environment
 * is never "updated" back to an older set (two copies would undo each other).
 */
export function offerTested(c: EnvCurrent | null, ymstudioVersion: string, lock: string | null): boolean {
  if (!c || !lock || c.spec.mode !== "tested") return false;
  return c.lock !== lock && newerVersion(ymstudioVersion, c.builtBy);
}

// --- the uv environment ---------------------------------------------------------

/** Proxy and certificate settings pass through; nothing else of the author's uv or Python does. */
const KEEP = /^(HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|REQUESTS_CA_BUNDLE)$/i;
const DROP = /^(UV_|VIRTUAL_ENV|CONDA_|PYTHONHOME$|PYTHONPATH$|PIP_)/i;

/** The environment every bundled-uv call gets (uv_bundled.md, section 3). */
export function uvEnv(spec?: Pick<EnvSpec, "indexUrl">): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (KEEP.test(k) || !DROP.test(k)) env[k] = v;
  Object.assign(env, {
    UV_PYTHON_INSTALL_DIR: join(envHome(), "pythons"),
    UV_PYTHON_PREFERENCE: "only-managed",
    UV_NO_CONFIG: "1",
    UV_NATIVE_TLS: "1",
    UV_NO_PROGRESS: "1",
    PYTHONUTF8: "1",
  });
  if (spec?.indexUrl?.trim()) env.UV_DEFAULT_INDEX = spec.indexUrl.trim();
  return env;
}

// --- several copies of YmStudio ---------------------------------------------------

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === "EPERM";
  }
}

/** Who holds build.lock, if anyone alive does (a lock whose process has gone is cleared). */
export function buildLockHolder(): { pid: number; since: string } | null {
  const file = join(envHome(), "build.lock");
  try {
    const h = JSON.parse(readFileSync(file, "utf8"));
    if (alive(h.pid) && h.pid !== process.pid) return h;
    if (h.pid === process.pid) return h;
    unlinkSync(file);
  } catch {
    /* none */
  }
  return null;
}

function takeBuildLock(): boolean {
  mkdirSync(envHome(), { recursive: true });
  const file = join(envHome(), "build.lock");
  const holder = buildLockHolder();
  if (holder && holder.pid !== process.pid) return false;
  try {
    writeFileSync(file, JSON.stringify({ pid: process.pid, since: new Date().toISOString() }), { flag: holder ? "w" : "wx" });
    return true;
  } catch {
    return false; // another copy took it first
  }
}

function dropBuildLock() {
  const file = join(envHome(), "build.lock");
  try {
    if (JSON.parse(readFileSync(file, "utf8")).pid === process.pid) unlinkSync(file);
  } catch {
    /* gone */
  }
}

let inUse: string | null = null;
/** The environment this copy is building, kept from clean-up. */
let building: string | null = null;

/** Mark the environment this YmStudio runs on, so another copy doesn't delete it. */
export function markInUse(c: EnvCurrent | null = readCurrent()) {
  releaseInUse();
  if (!c) return;
  try {
    const marker = join(envDir(c.env), `.in-use-${process.pid}`);
    writeFileSync(marker, new Date().toISOString());
    inUse = marker;
  } catch {
    /* read-only: nothing to protect */
  }
}

export function releaseInUse() {
  if (!inUse) return;
  try {
    unlinkSync(inUse);
  } catch {
    /* gone */
  }
  inUse = null;
}

/** Whether a running YmStudio (another, or this one) uses environment 'id'. */
function usedByAnyone(id: string): boolean {
  try {
    return readdirSync(envDir(id)).some((n) => {
      const m = /^\.in-use-(\d+)$/.exec(n);
      if (!m) return false;
      if (alive(Number(m[1]))) return true;
      rmSync(join(envDir(id), n), { force: true }); // left by a copy that has gone
      return false;
    });
  } catch {
    return false;
  }
}

/**
 * Delete environments other than the current and previous ones that no
 * running YmStudio uses. Skipped while another copy is building (its new
 * environment isn't current yet).
 */
export function cleanUp(c: EnvCurrent | null = readCurrent()) {
  const holder = buildLockHolder();
  if (holder && holder.pid !== process.pid) return;
  let ids: string[] = [];
  try {
    ids = readdirSync(envsDir());
  } catch {
    return;
  }
  for (const id of ids) {
    if (id === c?.env || id === c?.previous || (building && id === building)) continue;
    if (usedByAnyone(id)) continue;
    try {
      rmSync(envDir(id), { recursive: true, force: true });
    } catch {
      /* files open on Windows: tried again at the next start */
    }
  }
}

// --- building ----------------------------------------------------------------------

export interface BuildOptions {
  uv: string;
  /** ymstudio-env/requirements.in and requirements.lock, as shipped. */
  requirementsIn: string;
  requirementsLock: string;
  spec: EnvSpec;
  ymstudioVersion: string;
  /** Each line of uv's and the check's output, as it comes. */
  onLine?: (line: string) => void;
  signal?: AbortSignal;
}

export class EnvBuildError extends Error {
  constructor(message: string, readonly step: string) {
    super(message);
  }
}

function runStep(cmd: string, args: string[], env: NodeJS.ProcessEnv, step: string, opts: BuildOptions, cwd?: string): Promise<string> {
  return new Promise((done, fail) => {
    if (opts.signal?.aborted) return fail(new EnvBuildError("cancelled", step));
    opts.onLine?.(`$ ${[cmd.split(/[\\/]/).pop(), ...args].join(" ")}`);
    const child = spawn(cmd, args, { env, cwd, windowsHide: true });
    let out = "";
    let tail = "";
    // Output arrives in chunks that can end mid-line: pass on whole lines only.
    const partial = { stdout: "", stderr: "" };
    const take = (from: "stdout" | "stderr") => (d: Buffer) => {
      const text = d.toString();
      out += text;
      tail = (tail + text).slice(-4000);
      const lines = (partial[from] + text).split(/\r?\n/);
      partial[from] = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) opts.onLine?.(line);
    };
    const flush = () => {
      for (const from of ["stdout", "stderr"] as const) {
        if (partial[from].trim()) opts.onLine?.(partial[from]);
        partial[from] = "";
      }
    };
    child.stdout.on("data", take("stdout"));
    child.stderr.on("data", take("stderr"));
    // Cancel gives up at once: a child of uv's may hold the output open a while longer.
    let settled = false;
    const abort = () => {
      child.kill();
      if (!settled) {
        settled = true;
        fail(new EnvBuildError("cancelled", step));
      }
    };
    opts.signal?.addEventListener("abort", abort, { once: true });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      fail(new EnvBuildError(`${step}: ${e.message}`, step));
    });
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", abort);
      if (settled) return;
      flush();
      settled = true;
      if (opts.signal?.aborted) return fail(new EnvBuildError("cancelled", step));
      if (code === 0) return done(out);
      const last = tail.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join(" ");
      fail(new EnvBuildError(`${step} failed: ${last || `exit code ${code}`}`, step));
    });
  });
}

/** A new environment id: the date and time, plus a counter if two builds land in one second. */
function newId(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const base = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  let id = base;
  for (let i = 2; existsSync(envDir(id)); i++) id = `${base}-${i}`;
  return id;
}

/**
 * Builds an environment from 'spec', checks it, and makes it current. Throws
 * EnvBuildError (with `step`) on failure or cancel, leaving current.json as
 * it was. Another copy building at the same time: throws with step "busy".
 */
export async function buildEnv(opts: BuildOptions): Promise<EnvCurrent> {
  if (!takeBuildLock()) {
    const h = buildLockHolder();
    throw new EnvBuildError(`Another YmStudio (process ${h?.pid}) is setting up ymprint; try again when it's done.`, "busy");
  }
  const id = newId();
  building = id;
  try {
    const env = uvEnv(opts.spec);
    const say = (s: string) => opts.onLine?.(s);
    mkdirSync(envsDir(), { recursive: true });
    say(`Setting up ymprint in ${envHome()}`);
    await runStep(opts.uv, ["python", "install", ENV_PYTHON], env, "Installing Python", opts);
    // Built in place: a venv's scripts name its folder, so it can't be moved after.
    await runStep(opts.uv, ["venv", envDir(id), "--python", ENV_PYTHON, "--no-project"], env, "Making the environment", opts);
    const python = bin(id, "python");
    const reqs = opts.spec.mode === "tested" ? ["-r", opts.requirementsLock] : ["-r", opts.requirementsIn];
    const extra = opts.spec.extras.map((e) => e.trim()).filter(Boolean);
    await runStep(opts.uv, ["pip", "install", "--python", python, ...reqs, ...extra, "--compile-bytecode"], env, "Installing ymprint", opts);
    const ym = bin(id, "ym");
    if (!existsSync(ym)) throw new EnvBuildError("Checking it: there's no ym command in the environment", "Checking it");
    await check(id, ym, env, opts);
    const before = readCurrent();
    const current: EnvCurrent = {
      env: id,
      previous: before?.env ?? null,
      spec: opts.spec,
      builtBy: opts.ymstudioVersion,
      lock: opts.spec.mode === "tested" ? lockHash(opts.requirementsLock) : null,
      python: ENV_PYTHON,
      builtAt: new Date().toISOString(),
    };
    // Each environment keeps its own record, so Undo restores what it was built from.
    writeFileSync(join(envDir(id), ".ymstudio-env.json"), JSON.stringify({ ...current, previous: null }, null, 2));
    writeCurrent(current);
    say(`Done: YmStudio now uses ${ym}`);
    cleanUp(current);
    return current;
  } catch (e) {
    if (readCurrent()?.env !== id) {
      try {
        rmSync(envDir(id), { recursive: true, force: true });
      } catch {
        /* cleaned up at the next start */
      }
    }
    throw e instanceof EnvBuildError ? e : new EnvBuildError(String((e as Error)?.message ?? e), "Setting up");
  } finally {
    building = null;
    dropBuildLock();
  }
}

/** The check before an environment is used: it imports ymprint and renders a document. */
async function check(id: string, ym: string, env: NodeJS.ProcessEnv, opts: BuildOptions) {
  const python = bin(id, "python");
  const v = await runStep(python, ["-c", "import importlib.metadata as m, ymprint; print('ymprint', m.version('ymprint'))"], env, "Checking it", opts);
  const dir = mkdtempSync(join(tmpdir(), "ymstudio-check-"));
  try {
    writeFileSync(join(dir, "check.yml"), "Check:\n  - YmStudio set up this ymprint.\n");
    await runStep(ym, ["convert", "check.yml", "--dest", "check.pdf"], env, "Checking it", opts, dir);
    if (!existsSync(join(dir, "check.pdf")) || statSync(join(dir, "check.pdf")).size === 0) {
      throw new EnvBuildError("Checking it: the test document didn't render", "Checking it");
    }
    opts.onLine?.(`Checked: ${v.trim().split("\n").pop()} renders`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Switch back to the environment before the last update. */
export function undoUpdate(): EnvCurrent {
  const c = readCurrent();
  if (!c?.previous || !existsSync(envDir(c.previous))) throw new Error("There's no earlier environment to go back to.");
  if (!takeBuildLock()) throw new Error("Another YmStudio is setting up ymprint; try again when it's done.");
  try {
    let record: Partial<EnvCurrent> = {};
    try {
      record = JSON.parse(readFileSync(join(envDir(c.previous), ".ymstudio-env.json"), "utf8"));
    } catch {
      /* not recorded: keep the rest as it is */
    }
    const back: EnvCurrent = { ...c, ...record, env: c.previous, previous: c.env };
    writeCurrent(back);
    return back;
  } finally {
    dropBuildLock();
  }
}

/** The size of <home> in bytes (for Settings, before Remove). */
export function envSize(dir = envHome()): number {
  let total = 0;
  const walk = (d: string) => {
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(d, n);
      try {
        const s = lstatSync(p); // a venv's python links to <home>/pythons: counted there, once
        if (s.isDirectory()) walk(p);
        else total += s.size;
      } catch {
        /* skip */
      }
    }
  };
  walk(dir);
  return total;
}

/** Delete YmStudio's own ymprint entirely. Refuses while another YmStudio builds or uses it. */
export function removeEnv() {
  if (!takeBuildLock()) throw new Error("Another YmStudio is setting up ymprint; try again when it's done.");
  try {
    const c = readCurrent();
    for (const id of [c?.env, c?.previous].filter(Boolean) as string[]) {
      const others = (() => {
        try {
          return readdirSync(envDir(id)).filter((n) => /^\.in-use-\d+$/.test(n) && n !== `.in-use-${process.pid}` && alive(Number(n.slice(8))));
        } catch {
          return [];
        }
      })();
      if (others.length) throw new Error("Another YmStudio window is using it; close it first.");
    }
    releaseInUse();
    rmSync(currentFile(), { force: true });
    rmSync(join(envHome(), "current-env"), { force: true });
    rmSync(envsDir(), { recursive: true, force: true });
    rmSync(join(envHome(), "pythons"), { recursive: true, force: true });
  } finally {
    dropBuildLock();
  }
}
