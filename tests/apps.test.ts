import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { appFile, installedApps, listApps } from "../host-node/apps";

const manifest = (over: object = {}) => JSON.stringify({ format: 1, name: "ymdraw", version: "0.1.0", entry: "index.html", protocol: "ymdraw/1", ...over });

function appsWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "ymapps-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

describe("bundled apps", () => {
  it("lists the apps with a good ymapp.json, in folders named as the app", () => {
    const dir = appsWith({
      "ymdraw/ymapp.json": manifest(),
      "ymdraw/index.html": "<!doctype html>",
      "other/ymapp.json": manifest(), // says it's ymdraw: not listed
      "other/index.html": "",
      "noentry/ymapp.json": manifest({ name: "noentry", entry: "missing.html" }),
      "badformat/ymapp.json": manifest({ name: "badformat", format: 2 }),
      "badformat/index.html": "",
    });
    expect(installedApps(dir).map((a) => a.name)).toEqual(["ymdraw"]);
    expect(listApps(dir, (m) => `ymapp://${m.name}/${m.entry}`, {}, {})).toEqual([
      { name: "ymdraw", version: "0.1.0", protocol: "ymdraw/1", url: "ymapp://ymdraw/index.html" },
    ]);
  });

  it("YMAPP_<NAME>_URL serves an app from elsewhere, installed or not", () => {
    const dir = appsWith({ "ymdraw/ymapp.json": manifest(), "ymdraw/index.html": "" });
    const env = { YMAPP_YMDRAW_URL: "http://localhost:5180/" };
    expect(listApps(dir, () => "x", {}, env)[0].url).toBe("http://localhost:5180/");
    const empty = appsWith({});
    expect(listApps(empty, () => "x", { ymdraw: "ymdraw/1" }, env)).toEqual([
      { name: "ymdraw", version: "dev", protocol: "ymdraw/1", url: "http://localhost:5180/" },
    ]);
    expect(listApps(empty, () => "x", { ymdraw: "ymdraw/1" }, {})).toEqual([]);
  });

  it("serves only an app's own files", () => {
    const dir = appsWith({ "ymdraw/ymapp.json": manifest(), "ymdraw/index.html": "", "ymdraw/assets/a.js": "", "secret.txt": "" });
    expect(appFile(dir, "ymdraw", "/assets/a.js")).toBe(join(dir, "ymdraw", "assets", "a.js"));
    expect(appFile(dir, "ymdraw", "/")).toBe(join(dir, "ymdraw", "index.html"));
    expect(appFile(dir, "ymdraw", "/../secret.txt")).toBeNull();
    expect(appFile(dir, "ymdraw", "/assets")).toBeNull();
    expect(appFile(dir, "..", "/secret.txt")).toBeNull();
    expect(appFile(dir, "ymdraw", "/nope.js")).toBeNull();
  });
});

describe("scripts/fetch-apps.mjs", () => {
  // A copy of the repo's script beside a bundled-apps.json of the test's own.
  function checkout(apps: object[]) {
    const dir = mkdtempSync(join(tmpdir(), "ymfetch-"));
    mkdirSync(join(dir, "scripts"));
    cpSync(resolve(__dirname, "../scripts/fetch-apps.mjs"), join(dir, "scripts", "fetch-apps.mjs"));
    writeFileSync(join(dir, "bundled-apps.json"), JSON.stringify({ apps }));
    return dir;
  }
  function payload(m: string): { file: string; sha256: string } {
    const stage = mkdtempSync(join(tmpdir(), "ympayload-"));
    writeFileSync(join(stage, "ymapp.json"), m);
    writeFileSync(join(stage, "index.html"), "<!doctype html>");
    const file = `${stage}.tar.gz`;
    execFileSync("tar", ["-czf", file, "-C", stage, "."]);
    return { file, sha256: createHash("sha256").update(readFileSync(file)).digest("hex") };
  }
  const run = (dir: string, env: Record<string, string> = {}, args: string[] = []) =>
    spawnSync(process.execPath, [join(dir, "scripts", "fetch-apps.mjs"), ...args], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });

  it("installs a local payload and checks its ymapp.json", () => {
    const p = payload(manifest());
    const dir = checkout([{ name: "ymdraw", version: "0.1.0", protocol: "ymdraw/1", url: "https://example.invalid/x.tar.gz", sha256: p.sha256 }]);
    const r = run(dir, { YMAPP_YMDRAW_SOURCE: p.file });
    expect(r.status, r.stderr).toBe(0);
    expect(installedApps(join(dir, "apps")).map((a) => a.version)).toEqual(["0.1.0"]);
  });

  it("refuses a payload speaking another protocol, and with --optional leaves it out", () => {
    const p = payload(manifest({ protocol: "ymdraw/2" }));
    const dir = checkout([{ name: "ymdraw", version: "0.1.0", protocol: "ymdraw/1", url: "https://example.invalid/x.tar.gz", sha256: p.sha256 }]);
    const r = run(dir, { YMAPP_YMDRAW_SOURCE: p.file });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/speaks ymdraw\/2/);
    expect(existsSync(join(dir, "apps", "ymdraw"))).toBe(false);
    expect(run(dir, { YMAPP_YMDRAW_SOURCE: p.file }, ["--optional"]).status).toBe(0);
  });

  it("needs a sha256 for a payload it downloads", () => {
    const dir = checkout([{ name: "ymdraw", version: "0.1.0", protocol: "ymdraw/1", url: "https://example.invalid/x.tar.gz" }]);
    const r = run(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/url and sha256/);
  });

  it("with no apps, makes an empty apps/", () => {
    const dir = checkout([]);
    expect(run(dir).status).toBe(0);
    expect(installedApps(join(dir, "apps"))).toEqual([]);
  });
});
