import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildEnv, cleanUp, configureEnvHome, envSize, envYm, envYmprintVersion, markInUse, newerVersion, offerTested, readCurrent, releaseInUse,
  removeEnv, undoUpdate, uvEnv, type EnvSpec,
} from "../host-node/ymEnv";
import { configureTools, explainSpawnError, missingYm, pythonCommand, upgradeHint, ymCandidates, ymCommand } from "../host-node/tools";
import { configureLauncherDir, installedLauncher, installLauncher, launcherText, removeLauncher } from "../host-node/launcher";
import { execFileSync } from "node:child_process";

/**
 * A fake uv: `venv DIR` makes DIR/bin/python (which answers the import check)
 * and DIR/bin/ym (which "renders" by writing --dest); `pip install` fails if
 * FAKE_UV_FAIL is set, and sleeps if FAKE_UV_SLOW is.
 */
function fakeUv(root: string): string {
  const uv = join(root, "uv");
  writeFileSync(uv, `#!/bin/sh
case "$1" in
  python) echo "installed python $3" ;;
  venv)
    mkdir -p "$2/bin" "$2/lib/python3.14/site-packages/ymprint-9.9.0.dist-info"
    printf '#!/bin/sh\\necho ymprint 9.9.0\\n' > "$2/bin/python"
    printf '#!/bin/sh\\n[ "$1" = convert ] && printf pdf > "$4"\\n' > "$2/bin/ym"
    chmod +x "$2/bin/python" "$2/bin/ym" ;;
  pip)
    [ -n "$FAKE_UV_SLOW" ] && sleep 5
    [ -n "$FAKE_UV_FAIL" ] && { echo "error: No solution found" >&2; exit 1; }
    [ -n "$FAKE_UV_SPLIT" ] && { printf ' + reportlab==5'; sleep 0.3; printf '.2.0\n + rich'; sleep 0.3; printf '==15.0.0\n'; }
    echo "Installed 120 packages"
    if [ -n "$FAKE_UV_SPLIT" ]; then printf 'no newline at the end'; fi
    ;;
esac
`);
  chmodSync(uv, 0o755);
  return uv;
}

const SPEC: EnvSpec = { mode: "tested", extras: [] };
let root = "";
let opts: Parameters<typeof buildEnv>[0];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ymenv-"));
  configureEnvHome(join(root, "home"));
  writeFileSync(join(root, "requirements.in"), "ymprint\n");
  writeFileSync(join(root, "requirements.lock"), "ymprint==9.9.0\n");
  opts = { uv: fakeUv(root), requirementsIn: join(root, "requirements.in"), requirementsLock: join(root, "requirements.lock"), spec: SPEC, ymstudioVersion: "0.6.0" };
  delete process.env.FAKE_UV_FAIL;
  delete process.env.FAKE_UV_SLOW;
  delete process.env.FAKE_UV_SPLIT;
});
afterEach(() => {
  releaseInUse();
  configureLauncherDir(null);
  configureEnvHome(null);
  configureTools({});
});

describe.skipIf(process.platform === "win32")("YmStudio's own ymprint", () => {
  it("builds, checks and makes an environment current", async () => {
    const lines: string[] = [];
    const c = await buildEnv({ ...opts, onLine: (l) => lines.push(l) });
    expect(readCurrent()).toEqual(c);
    expect(c).toMatchObject({ previous: null, builtBy: "0.6.0", python: "3.14", spec: SPEC });
    expect(c.lock).toMatch(/^[0-9a-f]{64}$/);
    expect(envYm()).toBe(join(root, "home", "envs", c.env, "bin", "ym"));
    expect(envYmprintVersion()).toBe("9.9.0");
    expect(lines.some((l) => l.includes("uv pip install") && l.includes("--compile-bytecode") && l.includes("requirements.lock"))).toBe(true);
    expect(lines.at(-1)).toMatch(/^Done: YmStudio now uses/);
  });

  it("passes on whole lines when output arrives in pieces", async () => {
    process.env.FAKE_UV_SPLIT = "1";
    const lines: string[] = [];
    await buildEnv({ ...opts, onLine: (l) => lines.push(l) });
    expect(lines).toContain(" + reportlab==5.2.0");
    expect(lines).toContain(" + rich==15.0.0");
    expect(lines).toContain("no newline at the end");
    expect(lines.some((l) => l === " + reportlab==5" || l === ".2.0")).toBe(false);
  });

  it("keeps the environment in use when an update fails or is cancelled", async () => {
    const first = await buildEnv(opts);
    process.env.FAKE_UV_FAIL = "1";
    await expect(buildEnv(opts)).rejects.toMatchObject({ step: "Installing ymprint", message: expect.stringContaining("No solution found") });
    expect(readCurrent()?.env).toBe(first.env);
    expect(readdirSync(join(root, "home", "envs"))).toEqual([first.env]);
    delete process.env.FAKE_UV_FAIL;
    process.env.FAKE_UV_SLOW = "1";
    const abort = new AbortController();
    const p = buildEnv({ ...opts, signal: abort.signal });
    setTimeout(() => abort.abort(), 300);
    await expect(p).rejects.toMatchObject({ message: "cancelled" });
    expect(readCurrent()?.env).toBe(first.env);
    expect(readdirSync(join(root, "home", "envs"))).toEqual([first.env]);
  });

  it("chains previous environments, undoes an update, and cleans up older ones", async () => {
    const a = await buildEnv(opts);
    const b = await buildEnv({ ...opts, spec: { ...SPEC, mode: "latest" } });
    expect(b.previous).toBe(a.env);
    const c = await buildEnv(opts);
    expect(c.previous).toBe(b.env);
    // a is neither current nor previous: removed by the build's clean-up.
    expect(existsSync(join(root, "home", "envs", a.env))).toBe(false);
    const back = undoUpdate();
    expect(back).toMatchObject({ env: b.env, previous: c.env, spec: { mode: "latest" } });
    expect(envYm()).toContain(b.env);
  });

  it("lets one YmStudio build at a time", async () => {
    mkdirSync(join(root, "home"), { recursive: true });
    // A live process (vitest's parent) holds the lock.
    writeFileSync(join(root, "home", "build.lock"), JSON.stringify({ pid: process.ppid, since: "now" }));
    await expect(buildEnv(opts)).rejects.toMatchObject({ step: "busy" });
    // A lock whose process has gone is cleared.
    writeFileSync(join(root, "home", "build.lock"), JSON.stringify({ pid: 2 ** 22 + 17, since: "then" }));
    await expect(buildEnv(opts)).resolves.toBeTruthy();
  });

  it("never deletes an environment another running YmStudio uses", async () => {
    const a = await buildEnv(opts);
    writeFileSync(join(root, "home", "envs", a.env, `.in-use-${process.ppid}`), "");
    await buildEnv(opts);
    const c = await buildEnv(opts);
    cleanUp();
    expect(existsSync(join(root, "home", "envs", a.env))).toBe(true);
    // Its marker left by a process that has gone: then it goes.
    const gone = 2 ** 22 + 19;
    writeFileSync(join(root, "home", "envs", a.env, `.in-use-${gone}`), "");
    require("node:fs").rmSync(join(root, "home", "envs", a.env, `.in-use-${process.ppid}`));
    cleanUp(readCurrent());
    expect(existsSync(join(root, "home", "envs", a.env))).toBe(false);
    expect(readCurrent()?.env).toBe(c.env);
  });

  it("passes extra packages to uv", async () => {
    const lines: string[] = [];
    await buildEnv({ ...opts, spec: { mode: "latest", extras: ["pandas", " "], indexUrl: "https://pypi.firm.example/simple" }, onLine: (l) => lines.push(l) });
    const pip = lines.find((l) => l.startsWith("$ uv pip install"))!;
    expect(pip).toContain("-r " + join(root, "requirements.in"));
    expect(pip).toMatch(/requirements\.in pandas --compile-bytecode$/);
  });

  it("says there's nothing to undo before an update, and removes everything on request", async () => {
    await buildEnv(opts);
    expect(() => undoUpdate()).toThrow(/no earlier environment/);
    expect(envSize()).toBeGreaterThan(0);
    removeEnv();
    expect(readCurrent()).toBeNull();
    expect(existsSync(join(root, "home", "envs"))).toBe(false);
  });

  it("won't remove an environment another running YmStudio uses", async () => {
    const c = await buildEnv(opts);
    writeFileSync(join(root, "home", "envs", c.env, `.in-use-${process.ppid}`), "");
    expect(() => removeEnv()).toThrow(/Another YmStudio window is using it/);
    expect(readCurrent()?.env).toBe(c.env);
  });

  it("marks the environment this YmStudio uses", async () => {
    const c = await buildEnv(opts);
    markInUse();
    expect(readdirSync(join(root, "home", "envs", c.env))).toContain(`.in-use-${process.pid}`);
    releaseInUse();
    expect(readdirSync(join(root, "home", "envs", c.env))).not.toContain(`.in-use-${process.pid}`);
  });

  it("is the ym and Python YmStudio runs with the bundled source, and says when it isn't set up", async () => {
    configureTools({ ymSource: "bundled" });
    expect(missingYm()).toBe(join(root, "home"));
    expect(explainSpawnError({ code: "ENOENT" }, "ym").message).toMatch(/YmStudio's own ymprint isn't set up/);
    const c = await buildEnv(opts);
    expect(ymCommand()).toEqual([join(root, "home", "envs", c.env, "bin", "ym")]);
    expect(pythonCommand()).toEqual([join(root, "home", "envs", c.env, "bin", "python")]);
    expect(missingYm()).toBeNull();
    expect(upgradeHint()).toMatch(/Settings/);
  });
});

describe("offering a YmStudio's tested versions", () => {
  const c = (builtBy: string, lock: string, mode: "tested" | "latest" = "tested") =>
    ({ env: "x", previous: null, spec: { mode, extras: [] }, builtBy, lock, python: "3.14", builtAt: "" });
  it("offers a newer YmStudio's different lock, never an older one's", () => {
    expect(offerTested(c("0.6.0", "aaa"), "0.6.1", "bbb")).toBe(true);
    expect(offerTested(c("0.6.1", "bbb"), "0.6.0", "aaa")).toBe(false); // would downgrade
    expect(offerTested(c("0.6.0", "aaa"), "0.6.1", "aaa")).toBe(false); // the same set
    expect(offerTested(c("0.6.0", "aaa", "latest"), "0.6.1", "bbb")).toBe(false); // chose the latest
    expect(offerTested(null, "0.6.1", "bbb")).toBe(false);
  });
  it("compares versions part by part", () => {
    expect(newerVersion("0.10.0", "0.9.9")).toBe(true);
    expect(newerVersion("0.6.0", "0.6.0")).toBe(false);
  });
});

describe("the environment the bundled uv runs in", () => {
  it("keeps proxies, drops the author's uv, Python and pip settings, and sets YmStudio's own", () => {
    const saved = { ...process.env };
    Object.assign(process.env, { HTTPS_PROXY: "http://proxy:8080", UV_INDEX_URL: "https://x", VIRTUAL_ENV: "/v", PIP_INDEX_URL: "https://y", UV_CACHE_DIR: "/c" });
    try {
      configureEnvHome("/h");
      const env = uvEnv({ indexUrl: "https://pypi.firm.example/simple" });
      expect(env.HTTPS_PROXY).toBe("http://proxy:8080");
      for (const k of ["UV_INDEX_URL", "VIRTUAL_ENV", "PIP_INDEX_URL", "UV_CACHE_DIR"]) expect(env[k]).toBeUndefined();
      expect(env).toMatchObject({
        UV_PYTHON_INSTALL_DIR: join("/h", "pythons"), UV_PYTHON_PREFERENCE: "only-managed", UV_NO_CONFIG: "1",
        UV_NATIVE_TLS: "1", UV_DEFAULT_INDEX: "https://pypi.firm.example/simple",
      });
      expect(uvEnv().UV_DEFAULT_INDEX).toBeUndefined();
    } finally {
      process.env = saved;
    }
  });
});

describe.skipIf(process.platform === "win32")("the ym command for terminals", () => {
  it("runs the environment in use, follows updates, and never replaces someone else's ym", async () => {
    const binDir = join(root, "bin");
    configureLauncherDir(binDir);
    const a = await buildEnv(opts);
    const { path } = installLauncher();
    expect(installedLauncher()).toBe(path);
    // It runs a's ym: the fake ym "renders" by writing its 4th argument.
    execFileSync(path, ["convert", "x.yml", "--dest", join(root, "a.pdf")]);
    expect(readFileSync(join(root, "a.pdf"), "utf8")).toBe("pdf");
    // After an update it runs the new one (a's folder is still there as previous).
    const b = await buildEnv(opts);
    expect(readFileSync(join(root, "home", "current-env"), "utf8").split("\n")[0]).toBe(b.env);
    // Never listed as a ymprint "installed on this computer".
    const savedPath = process.env.PATH;
    process.env.PATH = binDir;
    try {
      expect(ymCandidates()).toEqual([]);
    } finally {
      process.env.PATH = savedPath;
    }
    removeLauncher();
    expect(existsSync(path)).toBe(false);
    // Someone else's ym: left alone.
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, "ym"), "#!/bin/sh\necho theirs\n");
    expect(() => installLauncher()).toThrow(/already a ym/);
    removeLauncher();
    expect(readFileSync(join(binDir, "ym"), "utf8")).toContain("theirs");
    void a;
  });

  it("says when YmStudio's own ymprint isn't set up", () => {
    configureLauncherDir(join(root, "bin"));
    const { path } = installLauncher();
    expect(() => execFileSync(path, ["--help"], { stdio: "pipe" })).toThrow(/isn't set up/);
  });
});

describe("the Windows launcher", () => {
  it("reads the environment from current-env, and runs its ym.exe", () => {
    const text = launcherText("C:\\Users\\me\\AppData\\Local\\YmStudio\\python", true);
    expect(text).toContain("\r\n");
    expect(text).toContain('set "YMSTUDIO_HOME=C:\\Users\\me\\AppData\\Local\\YmStudio\\python"');
    expect(text).toContain('set /p YMSTUDIO_ENV=< "%YMSTUDIO_HOME%\\current-env"');
    expect(text).toContain('"%YMSTUDIO_HOME%\\envs\\%YMSTUDIO_ENV%\\Scripts\\ym.exe" %*');
    // Emoji in ymprint's output survive a pipe, and nothing leaks into the terminal.
    expect(text).toContain('set "PYTHONUTF8=1"');
    expect(text.indexOf("setlocal")).toBeLessThan(text.indexOf("YMSTUDIO_HOME="));
  });
});
