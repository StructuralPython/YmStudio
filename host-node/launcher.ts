/**
 * The optional `ym` command for terminals (uv_bundled.md, section 8): a small
 * launcher that runs YmStudio's own ymprint, so `ym build` in a terminal uses
 * the same ymprint as YmStudio. It reads <home>/current-env at each run, so
 * it follows updates, undo and repair.
 *
 *   macOS, Linux: ~/.local/bin/ym, a shell script
 *   Windows:      %LOCALAPPDATA%\YmStudio\bin\ym.cmd, with that folder added
 *                 to the user's PATH
 *
 * A `ym` already there that isn't YmStudio's launcher is never replaced.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { envHome } from "./ymEnv";

const isWin = process.platform === "win32";
/** Every launcher says this, so YmStudio knows its own from someone else's `ym`. */
export const LAUNCHER_MARK = "YmStudio launcher for its own ymprint";

let dirOverride: string | null = null;
/** For tests: put the launcher somewhere else. */
export function configureLauncherDir(dir: string | null) {
  dirOverride = dir;
}

export function launcherDir(): string {
  if (dirOverride) return dirOverride;
  if (isWin) return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "YmStudio", "bin");
  return join(homedir(), ".local", "bin");
}

export function launcherPath(): string {
  return join(launcherDir(), isWin ? "ym.cmd" : "ym");
}

/** The launcher's text for this platform. */
export function launcherText(home = envHome(), win = isWin): string {
  if (win) {
    return [
      "@echo off",
      `rem ${LAUNCHER_MARK}. Remove it in YmStudio: File > Settings.`,
      // setlocal: nothing leaks into the terminal. PYTHONUTF8: ymprint's emoji survive output piped or
      // redirected to a file, where Windows Python would otherwise write cp1252 and stop at the first one.
      "setlocal",
      'set "PYTHONUTF8=1"',
      `set "YMSTUDIO_HOME=${home}"`,
      'if not exist "%YMSTUDIO_HOME%\\current-env" (echo YmStudio\'s own ymprint isn\'t set up: set it up in YmStudio, File ^> Settings. 1>&2 & exit /b 1)',
      'set /p YMSTUDIO_ENV=< "%YMSTUDIO_HOME%\\current-env"',
      '"%YMSTUDIO_HOME%\\envs\\%YMSTUDIO_ENV%\\Scripts\\ym.exe" %*',
      "exit /b %ERRORLEVEL%",
      "",
    ].join("\r\n");
  }
  const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;
  return [
    "#!/bin/sh",
    `# ${LAUNCHER_MARK}. Remove it in YmStudio: File > Settings.`,
    `home=${q(home)}`,
    'if [ ! -f "$home/current-env" ]; then',
    '  echo "YmStudio\'s own ymprint isn\'t set up: set it up in YmStudio, File > Settings." >&2',
    "  exit 1",
    "fi",
    'read -r env < "$home/current-env"',
    'exec "$home/envs/$env/bin/ym" "$@"',
    "",
  ].join("\n");
}

/** Whether the file at 'p' is a YmStudio launcher. */
export function isLauncher(p: string): boolean {
  try {
    return readFileSync(p, "utf8").slice(0, 400).includes(LAUNCHER_MARK);
  } catch {
    return false;
  }
}

/** The launcher, if installed. */
export function installedLauncher(): string | null {
  return isLauncher(launcherPath()) ? launcherPath() : null;
}

/** Installs the launcher. Refuses if another `ym` is there. Returns its path and whether its folder is on PATH. */
export function installLauncher(): { path: string; onPath: boolean } {
  const p = launcherPath();
  if (existsSync(p) && !isLauncher(p)) throw new Error(`There's already a ym at ${p}, not YmStudio's; it was left as it is.`);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, launcherText());
  if (!isWin) chmodSync(p, 0o755);
  let onPath = pathHas(launcherDir());
  if (isWin && !onPath && !dirOverride) {
    setUserPath((parts) => [...parts, launcherDir()]);
    onPath = true;
  }
  return { path: p, onPath };
}

/** Removes the launcher (only YmStudio's own), and its folder from the user's PATH on Windows. */
export function removeLauncher() {
  const p = launcherPath();
  if (!isLauncher(p)) return;
  rmSync(p, { force: true });
  if (isWin && !dirOverride) setUserPath((parts) => parts.filter((d) => d.toLowerCase() !== launcherDir().toLowerCase()));
}

function pathHas(dir: string): boolean {
  const norm = (d: string) => (isWin ? d.toLowerCase() : d).replace(/[\\/]+$/, "");
  return (process.env.PATH ?? "").split(isWin ? ";" : ":").some((d) => norm(d) === norm(dir));
}

/** Changes the user's PATH (Windows), read and written through .NET, so it isn't truncated as setx would. */
function setUserPath(change: (parts: string[]) => string[]) {
  const read = execFileSync("powershell.exe", ["-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('Path','User')"], { encoding: "utf8", windowsHide: true }).trim();
  const parts = read ? read.split(";").filter(Boolean) : [];
  const next = [...new Set(change(parts))].join(";");
  if (next === parts.join(";")) return;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", "[Environment]::SetEnvironmentVariable('Path', $env:YMSTUDIO_NEW_PATH, 'User')"], {
    env: { ...process.env, YMSTUDIO_NEW_PATH: next },
    windowsHide: true,
  });
}
