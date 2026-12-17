#!/usr/bin/env node
// Puts each app bundled-apps.json names in apps/<name>/, for the installers
// (resources/apps/) and the dev host. See host-node/apps.ts.
//
//   node scripts/fetch-apps.mjs              every app; fails if one can't be had
//   node scripts/fetch-apps.mjs --optional   warns instead (an app missing is hidden)
//
// Each app's payload is a .tar.gz with ymapp.json at its root. It comes from:
//   YMAPP_<NAME>_SOURCE   a local .tar.gz or folder (e.g. ymdraw's payload/ after
//                         `pnpm payload`): its version and sha256 aren't checked
//   else its "url", checked against "sha256". GITHUB_TOKEN (or YM_APPS_TOKEN), if
//   set, is used for a GitHub release asset, so a private repo's release works.
// A payload already in apps/<name>/ with the same sha256 isn't fetched again.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appsDir = join(root, "apps");
const optional = process.argv.includes("--optional");
const NAME = /^[a-z][a-z0-9-]{0,39}$/;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function download(url) {
  const token = process.env.YM_APPS_TOKEN || process.env.GITHUB_TOKEN;
  const gh = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/);
  if (gh && token) {
    // A private repo's asset: through the API (the browser URL won't take a token).
    const [, owner, repo, tag, file] = gh;
    const api = `https://api.github.com/repos/${owner}/${repo}`;
    const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "ymstudio-fetch-apps" };
    const rel = await fetch(`${api}/releases/tags/${encodeURIComponent(tag)}`, { headers });
    if (!rel.ok) throw new Error(`release ${tag} of ${owner}/${repo}: HTTP ${rel.status}`);
    const asset = (await rel.json()).assets?.find((a) => a.name === decodeURIComponent(file));
    if (!asset) throw new Error(`release ${tag} of ${owner}/${repo} has no ${file}`);
    const r = await fetch(`${api}/releases/assets/${asset.id}`, { headers: { ...headers, accept: "application/octet-stream" } });
    if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  const r = await fetch(url, { headers: { "user-agent": "ymstudio-fetch-apps" } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

function checkManifest(dir, app, exact) {
  const file = join(dir, "ymapp.json");
  if (!existsSync(file)) throw new Error("the payload has no ymapp.json at its root");
  const m = JSON.parse(readFileSync(file, "utf8"));
  if (m.format !== 1) throw new Error(`ymapp.json format ${m.format}; this YmStudio reads format 1`);
  if (m.name !== app.name) throw new Error(`the payload is ${m.name}, not ${app.name}`);
  if (m.protocol !== app.protocol) throw new Error(`the payload speaks ${m.protocol}; bundled-apps.json wants ${app.protocol}`);
  if (exact && m.version !== app.version) throw new Error(`the payload is version ${m.version}; bundled-apps.json says ${app.version}`);
  if (!existsSync(join(dir, m.entry ?? "index.html"))) throw new Error(`the payload has no ${m.entry ?? "index.html"}`);
  return m;
}

async function install(app) {
  if (!NAME.test(app.name)) throw new Error(`bad app name ${JSON.stringify(app.name)}`);
  const target = join(appsDir, app.name);
  const stamp = join(target, ".payload-sha256");
  const local = process.env[`YMAPP_${app.name.toUpperCase().replace(/-/g, "_")}_SOURCE`];
  let bytes = null;
  let from;
  if (local) {
    from = resolve(local);
    if (statSync(from).isDirectory()) {
      const tmp = `${target}.new`;
      rmSync(tmp, { recursive: true, force: true });
      cpSync(from, tmp, { recursive: true });
      const m = checkManifest(tmp, app, false);
      rmSync(target, { recursive: true, force: true });
      renameSync(tmp, target);
      return { ...m, from };
    }
    bytes = readFileSync(from);
  } else {
    if (!app.url || !/^[0-9a-f]{64}$/.test(app.sha256 ?? "")) throw new Error("bundled-apps.json needs its url and sha256");
    from = app.url;
    if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === app.sha256) {
      return { ...checkManifest(target, app, true), from: "(already here)" };
    }
    bytes = await download(app.url);
    const got = sha256(bytes);
    if (got !== app.sha256) throw new Error(`${basename(app.url)}'s sha256 is ${got}; bundled-apps.json says ${app.sha256}`);
  }
  const tmp = `${target}.new`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const archive = `${tmp}.tar.gz`;
  writeFileSync(archive, bytes);
  try {
    // bsdtar (Windows, macOS) and GNU tar both refuse absolute and ../ paths.
    execFileSync("tar", ["-xzf", archive, "-C", tmp]);
  } finally {
    rmSync(archive, { force: true });
  }
  const m = checkManifest(tmp, app, !local);
  writeFileSync(join(tmp, ".payload-sha256"), sha256(bytes) + "\n");
  rmSync(target, { recursive: true, force: true });
  renameSync(tmp, target);
  return { ...m, from };
}

const config = JSON.parse(readFileSync(join(root, "bundled-apps.json"), "utf8"));
mkdirSync(appsDir, { recursive: true });
let failed = 0;
for (const app of config.apps ?? []) {
  try {
    const m = await install(app);
    console.log(`${app.name} ${m.version} (${m.protocol}) from ${m.from}`);
  } catch (e) {
    failed++;
    rmSync(join(appsDir, `${app.name}.new`), { recursive: true, force: true });
    console[optional ? "warn" : "error"](`${app.name}: ${e.message}${optional ? " (left out: its features are hidden)" : ""}`);
  }
}
if (failed && !optional) process.exit(1);
