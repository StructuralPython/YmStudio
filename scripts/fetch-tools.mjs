#!/usr/bin/env node
// Puts each program bundled-tools.json names in tools/<name>/<os>-<arch>/, for
// the installers (electron-builder copies tools/<name>/${os}-${arch} to
// resources/<name>/) and the dev host. See host-node/bundledTools.ts.
//
//   node scripts/fetch-tools.mjs          this OS's platforms (on macOS both arm64 and x64,
//                                         which one electron-builder run packages)
//   node scripts/fetch-tools.mjs --all    every platform (a .zip needs bsdtar or unzip)
//
// Each asset is checked against its sha256; one already in place with the same
// sha256 isn't fetched again.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const toolsDir = join(root, "tools");
const all = process.argv.includes("--all");
const OS = { win32: "win", darwin: "mac", linux: "linux" }[process.platform];
const NAME = /^[a-z][a-z0-9-]{0,39}$/;
const PLATFORM = /^(win|mac|linux)-(x64|arm64)$/;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function download(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Every file under 'dir', depth first. */
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function unpack(archive, into, isZip) {
  if (!isZip) return execFileSync("tar", ["-xzf", archive, "-C", into]);
  try {
    execFileSync("tar", ["-xf", archive, "-C", into], { stdio: "ignore" }); // bsdtar (Windows, macOS) reads .zip
  } catch {
    execFileSync("unzip", ["-q", archive, "-d", into]);
  }
}

async function install(tool, platform, asset) {
  if (!PLATFORM.test(platform)) throw new Error(`bad platform ${JSON.stringify(platform)}`);
  if (!asset.url || !/^[0-9a-f]{64}$/.test(asset.sha256 ?? "")) throw new Error(`${tool.name} ${platform} needs its url and sha256`);
  const target = join(toolsDir, tool.name, platform);
  const stamp = join(target, ".asset-sha256");
  if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === asset.sha256) return "(already here)";
  const bytes = await download(asset.url);
  const got = sha256(bytes);
  if (got !== asset.sha256) throw new Error(`${basename(asset.url)}'s sha256 is ${got}; bundled-tools.json says ${asset.sha256}`);
  const tmp = `${target}.new`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const isZip = asset.url.endsWith(".zip");
  const archive = join(tmp, isZip ? "asset.zip" : "asset.tar.gz");
  writeFileSync(archive, bytes);
  unpack(archive, tmp, isZip);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const exe = platform.startsWith("win-") ? ".exe" : "";
  for (const name of tool.files ?? [tool.name]) {
    const file = walk(tmp).find((p) => basename(p) === name + exe);
    if (!file) throw new Error(`${basename(asset.url)} has no ${name + exe}`);
    copyFileSync(file, join(target, name + exe));
    chmodSync(join(target, name + exe), 0o755);
  }
  rmSync(tmp, { recursive: true, force: true });
  writeFileSync(join(target, "VERSION"), `${tool.version}\n`);
  writeFileSync(stamp, `${asset.sha256}\n`);
  return asset.url;
}

const config = JSON.parse(readFileSync(join(root, "bundled-tools.json"), "utf8"));
let failed = 0;
for (const tool of config.tools ?? []) {
  if (!NAME.test(tool.name)) throw new Error(`bad tool name ${JSON.stringify(tool.name)}`);
  for (const [platform, asset] of Object.entries(tool.platforms ?? {})) {
    if (!all && !platform.startsWith(`${OS}-`)) continue;
    try {
      const from = await install(tool, platform, asset);
      console.log(`${tool.name} ${tool.version} ${platform}: ${from}`);
    } catch (e) {
      failed++;
      console.error(`${tool.name} ${platform}: ${e.message}`);
    }
  }
}
process.exit(failed ? 1 : 0);
