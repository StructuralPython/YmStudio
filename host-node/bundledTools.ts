/**
 * The programs YmStudio carries (bundled-tools.json): uv, for setting up
 * YmStudio's own ymprint environment (uv_bundled.md).
 *
 * In an installer they are in resources/<name>/; in development, in
 * tools/<name>/<os>-<arch>/ after `npm run tools`. The bundled uv is always
 * run by its full path and never put on PATH, and its path is looked up each
 * time: a portable YmStudio unpacks itself somewhere new at every launch.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const isWin = process.platform === "win32";
const OS: Record<string, string> = { win32: "win", darwin: "mac", linux: "linux" };

let roots: string[] = [];

/**
 * Where to look for bundled programs: the packaged app's resources folder,
 * and/or the source checkout's tools/ folder (development).
 */
export function configureBundledTools(opts: { resourcesDir?: string; checkoutDir?: string }) {
  roots = [];
  if (opts.resourcesDir) roots.push(opts.resourcesDir);
  if (opts.checkoutDir) roots.push(join(opts.checkoutDir, "tools", "{name}", `${OS[process.platform]}-${process.arch}`));
}

/** The folder holding bundled program 'name', or null when YmStudio doesn't carry it. */
function toolDir(name: string): string | null {
  for (const root of roots) {
    const dir = root.includes("{name}") ? root.replace("{name}", name) : join(root, name);
    if (existsSync(join(dir, name + (isWin ? ".exe" : "")))) return dir;
  }
  return null;
}

/** The bundled uv's full path, or null. */
export function bundledUv(): string | null {
  const dir = toolDir("uv");
  return dir ? join(dir, isWin ? "uv.exe" : "uv") : null;
}

/** The bundled uv's version (from the VERSION file fetch-tools.mjs writes), or null. */
export function bundledUvVersion(): string | null {
  const dir = toolDir("uv");
  if (!dir) return null;
  try {
    return readFileSync(join(dir, "VERSION"), "utf8").trim() || null;
  } catch {
    return null;
  }
}
