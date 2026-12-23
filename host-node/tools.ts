/**
 * Finding ymprint on the user's machine: the `ym` command, and the Python it
 * runs on (the variable inspector runs a script in it).
 *
 * An app opened from the Finder, Start menu or a desktop launcher doesn't get
 * the shell's PATH, so `ym` installed with `uv tool install` or pip is often
 * not on it. Order of preference:
 *
 *   1. YM_CMD / YM_PYTHON in the environment (development)
 *   2. the user's settings (the Settings window), by `ymSource`:
 *      - "system": the `ym` found on this computer when it was chosen, by its
 *        path. If it goes, it is reported missing, never swapped for another
 *        one found later (see uv_bundled.md, case b).
 *      - "command": what the author typed (`des`, a path, `uv run … ym`).
 *      - "bundled": YmStudio's own environment, set up by the bundled uv
 *        (ymEnv.ts); if it isn't set up, that is reported, as for "system".
 *   3. no source chosen yet: `ym` on PATH, then in the usual install folders
 *      (migrateToolSettings() pins what it finds at the next start).
 *
 * Searching PATH and the install folders (ymCandidates) otherwise only finds
 * ymprints to offer, in Settings and in the "found a new ymprint" notice.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { isLauncher } from "./launcher";
import { envHome, envPython, envYm } from "./ymEnv";

/** Where ymprint comes from: one found on this computer, a command (an app, a command line), or YmStudio's own. */
export type YmSource = "system" | "command" | "bundled";

export interface ToolSettings {
  /** Where the ym command comes from; unset until chosen or migrated (migrateToolSettings). */
  ymSource?: YmSource;
  /** The ym command: a path to the executable, or a command line such as `uv run --project ~/ymprint ym` */
  ymCommand?: string;
  /** The Python ymprint is installed in */
  ymPython?: string;
  /** The ym paths found on this computer that have been offered already, so each is offered once. */
  seenYm?: string[];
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

/** Every executable called 'name' on PATH and in the usual install folders, in that order, each once. */
export function whichAll(name: string): string[] {
  const exts = isWin ? [".exe", ".cmd", ".bat", ""] : [""];
  const dirs = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), ...extraDirs()];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    for (const ext of exts) {
      const p = join(dir, name + ext);
      if (!existsSync(p)) continue;
      const key = sameFileKey(p);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(p);
      }
      break; // one per folder: ym.exe, not also ym
    }
  }
  return out;
}

/** A key that's the same for two spellings of one file (a symlink, or case on Windows). */
function sameFileKey(p: string): string {
  let real = p;
  try {
    real = realpathSync(p);
  } catch {
    /* keep it as given */
  }
  return isWin ? real.toLowerCase() : real;
}

/** The full path of an executable, searching PATH and the usual install folders. */
export function which(name: string): string | null {
  return whichAll(name)[0] ?? null;
}

/**
 * The `ym` commands found on this computer, to offer as "Installed on this
 * computer": not YmStudio's own launcher (launcher.ts), which runs its own ymprint.
 */
export function ymCandidates(): string[] {
  return whichAll("ym").filter((p) => !isLauncher(p));
}

/** Whether two ym paths are the same file. */
export function sameYm(a: string, b: string): boolean {
  return sameFileKey(a) === sameFileKey(b);
}

/**
 * Settings from before `ymSource` (YmStudio 0.5.x), or with none chosen yet:
 * a typed command stays a command; else the ym found now is pinned by its
 * path. Nothing found: left unchosen, to be found at a later start.
 * Every ym found is marked as seen, so none is offered as new afterwards.
 */
export function migrateToolSettings(s: ToolSettings, found: string[] = ymCandidates()): ToolSettings {
  if (s.ymSource) return s;
  const seenYm = [...new Set([...(s.seenYm ?? []), ...found])];
  if (s.ymCommand?.trim()) return { ...s, ymSource: "command", seenYm };
  if (found.length) return { ...s, ymSource: "system", ymCommand: found[0], seenYm };
  return s;
}

/**
 * The ym commands found on this computer that haven't been offered yet and
 * aren't the one in use: each is offered once ("use it instead?"), never
 * switched to on its own.
 */
export function newYmCandidates(s: ToolSettings, found: string[] = ymCandidates()): string[] {
  if (!s.ymSource) return [];
  const seen = s.seenYm ?? [];
  const current = s.ymSource === "system" ? s.ymCommand : undefined;
  return found.filter((p) => !seen.some((q) => sameYm(p, q)) && !(current && sameYm(p, current)));
}

/**
 * The ym command this setting names, if it is a file that has gone (an
 * uninstalled ymprint), or YmStudio's own folder when its ymprint isn't set up.
 */
export function missingYm(s: ToolSettings = settings): string | null {
  if (process.env.YM_CMD) return null;
  if (s.ymSource === "bundled") return envYm() ? null : envHome();
  if (s.ymSource !== "system" || !s.ymCommand?.trim()) return null;
  return existsSync(s.ymCommand.trim()) ? null : s.ymCommand.trim();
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
  // The ym chosen from this computer, by its path: if it has gone, that path is
  // what fails (and is reported), not some other ym found in its place.
  if (settings.ymSource === "system" && settings.ymCommand?.trim()) return [settings.ymCommand.trim()];
  // YmStudio's own: its environment's ym (or app), or a path that fails as "not set up".
  if (settings.ymSource === "bundled") return [envYm() ?? join(envHome(), "not-set-up", isWin ? "ym.exe" : "ym")];
  if (settings.ymCommand?.trim()) return resolved(argv(settings.ymCommand));
  const found = which("ym");
  return found ? [found] : ["ym"];
}

/** How the ym command was installed, for saying how to upgrade it. */
export type YmInstall =
  | { kind: "bundled" }
  | { kind: "uv-tool"; tool: string }
  | { kind: "pipx" }
  | { kind: "venv"; python: string }
  | { kind: "app"; command: string }
  | { kind: "unknown" };

/** What installed the ym command in use: a uv tool, pipx, a virtual environment, or an app's own. */
export function ymInstall(): YmInstall {
  if (settings.ymSource === "bundled" && !process.env.YM_CMD) return { kind: "bundled" };
  const cmd = ymCommand();
  const name = commandName(cmd);
  if (cmd.length > 1) return name === "ym" ? { kind: "unknown" } : { kind: "app", command: name };
  if (name !== "ym") return { kind: "app", command: name };
  let real = cmd[0];
  try {
    real = realpathSync(cmd[0]);
  } catch {
    /* not there */
  }
  // A uv tool's ym: the tool's own (a symlink to it, on macOS and Linux), or
  // uv's launcher for it in uv's bin folder (a copy, on Windows).
  const tool = uvToolOf(name);
  const uvBin = [process.env.UV_TOOL_BIN_DIR, join(homedir(), ".local", "bin")].filter(Boolean) as string[];
  if (tool && (sameFileKey(dirname(real)) === sameFileKey(tool.dir) || uvBin.some((d) => sameFileKey(dirname(cmd[0])) === sameFileKey(d)))) {
    return { kind: "uv-tool", tool: tool.tool };
  }
  if (/[\\/]pipx[\\/]/i.test(real)) return { kind: "pipx" };
  const python = pythonCommand();
  if (python.length === 1 && existsSync(join(dirname(dirname(python[0])), "pyvenv.cfg"))) return { kind: "venv", python: python[0] };
  return { kind: "unknown" };
}

/** How to upgrade ymprint as installed, e.g. `uv tool upgrade ymprint`. */
export function upgradeHint(install: YmInstall = ymInstall()): string {
  switch (install.kind) {
    case "bundled":
      return "update YmStudio's own ymprint in File → Settings";
    case "uv-tool":
      return `uv tool upgrade ${install.tool}`;
    case "pipx":
      return "pipx upgrade ymprint";
    case "venv":
      return `"${install.python}" -m pip install -U ymprint`;
    case "app":
      return `update ${install.command}, the app YmStudio is set to use (ymprint comes with it)`;
    default:
      return "upgrade ymprint the way it was installed";
  }
}

/** "ymprint 0.24 or later is needed…: <how to upgrade>". */
export function needsYmprint(what: string, version: string): string {
  return `${what} needs ymprint ${version} or later: ${upgradeHint()}`;
}

/** The command's own name: `ym`, or an app's (`des`), without folder or .exe. */
function commandName(cmd: string[]): string {
  return (cmd.at(-1) ?? "ym").split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat)$/i, "");
}

/**
 * The Python ymprint runs on. For a ym script, its shebang names it (uv tool,
 * pipx and venv installs all write one); on Windows, a venv's or uv tool's
 * Scripts folder has python.exe next to ym.exe. A `… ym` command line becomes
 * `… python`.
 */
export function pythonCommand(): string[] {
  if (process.env.YM_PYTHON) return argv(process.env.YM_PYTHON);
  if (settings.ymSource === "bundled" && !process.env.YM_CMD) {
    return [envPython() ?? join(envHome(), "not-set-up", isWin ? "python.exe" : "python")];
  }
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
  return uvToolOf(commandName(ymCommand()))?.python ?? null;
}

/** The uv tool whose Scripts (bin) holds the command 'name': the tool's name and its Python. */
function uvToolOf(name: string): { tool: string; python: string; dir: string } | null {
  const scripts = isWin ? "Scripts" : "bin";
  const inRoot = (root: string): { tool: string; python: string; dir: string } | null => {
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
        if (existsSync(py)) return { tool, python: py, dir };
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
  const gone = e?.code === "ENOENT" ? missingYm() : null;
  if (gone && settings.ymSource === "bundled") {
    return new Error("YmStudio's own ymprint isn't set up. Set it up in File → Settings, or choose another ymprint there.");
  }
  if (gone) return new Error(`YmStudio is set to use the ymprint at ${gone}, which is no longer there. Choose another in Settings.`);
  if (e?.code === "ENOENT") return new Error(`${what} wasn't found. ${INSTALL_HINT}`);
  return e instanceof Error ? e : new Error(String(e));
}
