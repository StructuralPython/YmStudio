/**
 * Bundled web apps: separate apps YmStudio shows in an <iframe> and talks to by
 * postMessage (the drawing editor, ymdraw, is the first). YmStudio knows each
 * one only by its name and the messages it speaks: the app itself is a payload,
 * built and released in its own repo.
 *
 * bundled-apps.json (in the repo) names the payload of each; scripts/fetch-apps.mjs
 * puts them in apps/<name>/, which the installers carry as resources/apps/.
 * Each payload's root has a ymapp.json:
 *
 *   {"format": 1, "name": "ymdraw", "version": "0.1.0", "entry": "index.html", "protocol": "ymdraw/1", ...}
 *
 * The desktop app serves apps/<name>/ at ymapp://<name>/; the dev host at
 * /api/apps/<name>/. YMAPP_<NAME>_URL (e.g. YMAPP_YMDRAW_URL=http://localhost:5180/,
 * ymdraw's dev server) points an app elsewhere, while working on it.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";

/** An app as its ymapp.json describes it. */
export interface AppManifest {
  format: number;
  name: string;
  version: string;
  entry: string;
  protocol: string;
}

/** An app the editor can open: where it's served and what it speaks. */
export interface BundledApp {
  name: string;
  version: string;
  protocol: string;
  url: string;
}

const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** The app in 'dir' (its ymapp.json), or null if there's none or it's malformed. */
export function readManifest(dir: string): AppManifest | null {
  try {
    const m = JSON.parse(readFileSync(join(dir, "ymapp.json"), "utf8"));
    if (m.format !== 1 || !NAME.test(m.name) || typeof m.version !== "string" || typeof m.protocol !== "string") return null;
    const entry = typeof m.entry === "string" ? m.entry : "index.html";
    if (!appFile(join(dir, ".."), m.name, entry)) return null;
    return { format: 1, name: m.name, version: m.version, entry, protocol: m.protocol };
  } catch {
    return null;
  }
}

/** The apps installed in 'appsDir' (one folder each, named as the app). */
export function installedApps(appsDir: string): AppManifest[] {
  if (!existsSync(appsDir)) return [];
  const apps: AppManifest[] = [];
  for (const name of readdirSync(appsDir).sort()) {
    if (!NAME.test(name)) continue;
    const m = readManifest(join(appsDir, name));
    if (m && m.name === name) apps.push(m);
  }
  return apps;
}

/** YMAPP_<NAME>_URL: serve the app from there instead (its dev server). */
export function overrideUrl(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  return env[`YMAPP_${name.toUpperCase().replace(/-/g, "_")}_URL`] || null;
}

/**
 * The apps the editor can open. 'urlFor' says where an installed app is served.
 * An app with only a YMAPP_<NAME>_URL is listed too, for 'known' names, with the
 * protocol the host expects (it's being developed against this host).
 */
export function listApps(appsDir: string, urlFor: (m: AppManifest) => string, known: Record<string, string> = {}, env: NodeJS.ProcessEnv = process.env): BundledApp[] {
  const out = new Map<string, BundledApp>();
  for (const m of installedApps(appsDir)) out.set(m.name, { name: m.name, version: m.version, protocol: m.protocol, url: overrideUrl(m.name, env) ?? urlFor(m) });
  for (const [name, protocol] of Object.entries(known)) {
    const url = overrideUrl(name, env);
    if (url && !out.has(name)) out.set(name, { name, version: "dev", protocol, url });
  }
  return [...out.values()];
}

/** The file for 'path' (URL path, decoded) in app 'name', or null if it isn't one of the app's files. */
export function appFile(appsDir: string, name: string, path: string): string | null {
  if (!NAME.test(name)) return null;
  const root = resolve(appsDir, name);
  const rel = path.replace(/^\/+/, "") || "index.html";
  const file = resolve(root, rel);
  if (!file.startsWith(root + sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

/** Content types for an app's files. */
export const APP_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};

/** The messages this YmStudio speaks with each app it knows: an app speaking another protocol isn't opened. */
export const HOST_PROTOCOLS: Record<string, string> = { ymdraw: "ymdraw/1" };
