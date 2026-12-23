#!/usr/bin/env node
// Recompiles ymstudio-env/requirements.lock, YmStudio's tested set, from
// requirements.in for every platform, with the bundled uv (npm run tools first):
//
//   npm run lock              newest versions of everything
//   npm run lock -- --upgrade-package ymprint     just one package
//
// Then build and smoke-test before releasing: the lock is what CI checks.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OS = { win32: "win", darwin: "mac", linux: "linux" }[process.platform];
const uv = join(root, "tools", "uv", `${OS}-${process.arch}`, process.platform === "win32" ? "uv.exe" : "uv");
if (!existsSync(uv)) throw new Error(`no bundled uv at ${uv}: run npm run tools first`);
const extra = process.argv.slice(2);
execFileSync(uv, [
  "pip", "compile", "--universal", "--python-version", "3.14", "--no-header", ...(extra.length ? extra : ["--upgrade"]),
  join(root, "ymstudio-env", "requirements.in"), "-o", join(root, "ymstudio-env", "requirements.lock"),
], { stdio: "inherit", env: { ...process.env, UV_NO_CONFIG: "1" } });
