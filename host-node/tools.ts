/**
 * Finding ymprint on the user's machine: the `ym` command, and the Python it
 * runs on (the variable inspector runs a script in it).
 *
 * An app opened from the Finder, Start menu or a desktop launcher doesn't get
 * the shell's PATH, so `ym` installed with `uv tool install` or pip is often
 * not on it. Order of preference:
 *
 *   1. YM_CMD / YM_PYTHON in the environment (development)
 *   2. the user's settings (the Settings window)
 *   3. `ym` on PATH, then in the usual install folders
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

export interface ToolSettings {
  /** The ym command: a path to the executable, or a command line such as `uv run --project ~/ymprint ym` */
  ymCommand?: string;
  /** The Python ymprint is installed in */
  ymPython?: string;
}

let settings: ToolSettings = {};
export function configureTools(s: ToolSettings) {
  settings = { ...s };
}

const isWin = process.platform === "win32";

/** Where `uv tool install`, pip --user, Homebrew and pipx put commands. */
function extraDirs(): string[] {
  const home = homedir();
  const dirs = [join(home, ".local", "bin")];
  if (isWin) {
    const appdata = process.env.APPDATA ?? join(home, "AppData", "Roaming");
    dirs.push(
      join(appdata, "uv", "data", "tools", "ymprint", "Scripts"),
      join(appdata, "uv", "tools", "ymprint", "Scripts"),
      join(appdata, "Python", "Scripts"),
    );
  } else {
    dirs.push("/opt/homebrew/bin", "/usr/local/bin", join(home, ".cargo", "bin"));
  }
  return dirs;
}

/** The full path of an executable, searching PATH and the usual install folders. */
export function which(name: string): string | null {
  const exts = isWin ? [".exe", ".cmd", ".bat", ""] : [""];
  const dirs = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), ...extraDirs()];
  for (const dir of dirs) {
    for (const ext of exts) {
      const p = join(dir, name + ext);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

/** A command line as argv: a whole string naming a file stays one word (paths with spaces). */
function argv(command: string): string[] {
  const c = command.trim();
  if (existsSync(c)) return [c];
  return c.split(/\s+/).filter(Boolean).map((w) => w.replace(/^~(?=[/\\]|$)/, homedir()));
}

/**
 * A bare command name (`des`, an application built on ymprint) as the full path
 * of its executable, found like `ym` is: its Python is read from that file.
 */
function resolved(cmd: string[]): string[] {
  if (cmd.length !== 1 || /[\\/]/.test(cmd[0]) || existsSync(cmd[0])) return cmd;
  return [which(cmd[0]) ?? cmd[0]];
}

/** The command that runs ymprint, e.g. ["/home/me/.local/bin/ym"] or ["uv", "run", "--project", "…", "ym"]. */
export function ymCommand(): string[] {
  if (process.env.YM_CMD) return resolved(argv(process.env.YM_CMD));
  if (settings.ymCommand?.trim()) return resolved(argv(settings.ymCommand));
  const found = which("ym");
  return found ? [found] : ["ym"];
}

/**
 * The Python ymprint runs on. For a ym script, its shebang names it (uv tool,
 * pipx and venv installs all write one); on Windows, a venv's or uv tool's
 * Scripts folder has python.exe next to ym.exe. A `… ym` command line becomes
 * `… python`.
 */
export function pythonCommand(): string[] {
  if (process.env.YM_PYTHON) return argv(process.env.YM_PYTHON);
  if (settings.ymPython?.trim()) return argv(settings.ymPython);
  const ym = ymCommand();
  if (ym.length === 1 && existsSync(ym[0])) {
    const fromYm = pythonOf(ym[0]);
    if (fromYm) return [fromYm];
  }
  const tool = uvToolPython();
  if (tool) return [tool];
  if (ym.length > 1) return [...ym.slice(0, -1), "python"];
  return [isWin ? "python" : "python3"];
}

function pythonOf(ymPath: string): string | null {
  if (isWin) {
    const p = join(dirname(ymPath), "python.exe");
    if (existsSync(p)) return p;
    // uv's ~/.local/bin/ym.exe is a launcher that keeps its Python's path inside
    // the exe (a UV_PYTHON_PATH resource); pip's launchers keep a #! line there.
    try {
      const found = pythonsInLauncher(readFileSync(ymPath)).find((c) => existsSync(c));
      if (found) return found;
    } catch {
      /* unreadable */
    }
    return null;
  }
  try {
    const first = readFileSync(ymPath, "utf8").slice(0, 400).split("\n")[0];
    const m = /^#!\s*(\S+python[\d.]*)\s*$/.exec(first);
    if (m && existsSync(m[1])) return m[1];
  } catch {
    /* a binary or unreadable: no shebang */
  }
  return null;
}

/**
 * Windows python.exe paths stored in a launcher exe's bytes (UTF-8 or UTF-16),
 * most likely first: the payload sits at the end, after the launcher's own strings.
 */
export function pythonsInLauncher(bytes: Uint8Array): string[] {
  const PATH = /[A-Za-z]:[\\/][^\x00-\x1f"<>|?*]{0,400}?[\\/]pythonw?(?:\d+(?:\.\d+)?)?\.exe/gi;
  const buf = Buffer.from(bytes);
  const decoded: [string, (t: string) => string][] = [
    [buf.toString("latin1"), (t) => Buffer.from(t, "latin1").toString("utf8")],
    [buf.toString("utf16le"), (t) => t],
    [buf.subarray(1).toString("utf16le"), (t) => t],
  ];
  const out: string[] = [];
  for (const [text, fix] of decoded) {
    for (const m of [...text.matchAll(PATH)].reverse()) {
      // Junk before the real path can look like a drive letter: try each "X:\" start.
      const starts = [...m[0].matchAll(/[A-Za-z]:[\\/]/g)].map((d) => d.index!).reverse();
      for (const i of starts) out.push(fix(m[0].slice(i)));
    }
  }
  return [...new Set(out)];
}

/** Where `uv tool install` keeps its tools: UV_TOOL_DIR, the usual folders, then `uv tool dir`. */
function uvToolRoots(): string[] {
  const home = homedir();
  const appdata = process.env.APPDATA ?? join(home, "AppData", "Roaming");
  const roots = [
    process.env.UV_TOOL_DIR,
    ...(isWin
      ? [join(appdata, "uv", "data", "tools"), join(appdata, "uv", "tools")]
      : [join(process.env.XDG_DATA_HOME ?? join(home, ".local", "share"), "uv", "tools"), join(home, "Library", "Application Support", "uv", "tools")]),
  ].filter(Boolean) as string[];
  return roots;
}

/**
 * The Python of the uv tool whose command the ym command is: the tool folder
 * whose Scripts (bin) holds that command, so a custom app's (`des`, installed
 * as `aspect-ymp`, say) is found as plain ymprint's is, by its own name.
 */
function uvToolPython(): string | null {
  const name = (ymCommand().at(-1) ?? "ym").split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat)$/i, "");
  const scripts = isWin ? "Scripts" : "bin";
  const inRoot = (root: string): string | null => {
    let tools: string[];
    try {
      tools = readdirSync(root);
    } catch {
      return null;
    }
    for (const tool of tools) {
      const dir = join(root, tool, scripts);
      if (existsSync(join(dir, isWin ? `${name}.exe` : name))) {
        const py = join(dir, isWin ? "python.exe" : "python");
        if (existsSync(py)) return py;
      }
    }
    return null;
  };
  for (const r of uvToolRoots()) {
    const found = inRoot(r);
    if (found) return found;
  }
  // Ask uv itself, if it can be found.
  const uv = which("uv");
  if (uv) {
    try {
      const r = execFileSync(uv, ["tool", "dir"], { encoding: "utf8", timeout: 5000, windowsHide: true }).trim();
      if (r) return inRoot(r);
    } catch {
      /* no uv, or it failed */
    }
  }
  return null;
}

/**
 * The environment ym and its Python run in: UTF-8 for their output. On Windows,
 * Python writes to a pipe in the ANSI code page (cp1252), which can't encode
 * ymprint's "✍️ … PDF created" line, so a render that worked ended in a
 * UnicodeEncodeError. A terminal is UTF-8, so `ym live` there never met it.
 */
export function toolEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" };
}

export const INSTALL_HINT = 'Install ymprint with: uv tool install "ymprint[hc]"  (or set where it is in Settings).';

/** A friendlier error when ym (or its Python) can't be started. */
export function explainSpawnError(e: any, what: string): Error {
  if (e?.code === "ENOENT") return new Error(`${what} wasn't found. ${INSTALL_HINT}`);
  return e instanceof Error ? e : new Error(String(e));
}
