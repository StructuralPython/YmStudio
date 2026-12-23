import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  configureTools, explainSpawnError, migrateToolSettings, missingYm, newYmCandidates, pythonCommand, pythonsInLauncher, upgradeHint,
  which, whichAll, ymCommand, ymInstall,
} from "../host-node/tools";

const saved = { PATH: process.env.PATH, YM_CMD: process.env.YM_CMD, YM_PYTHON: process.env.YM_PYTHON, HOME: process.env.HOME, UV_TOOL_DIR: process.env.UV_TOOL_DIR };
afterEach(() => {
  Object.assign(process.env, saved);
  for (const k of ["YM_CMD", "YM_PYTHON", "UV_TOOL_DIR"] as const) if (saved[k] === undefined) delete process.env[k];
  configureTools({});
});

describe.skipIf(process.platform === "win32")("finding ymprint", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "ymtools-"));
    const venv = join(root, "venv", "bin");
    mkdirSync(venv, { recursive: true });
    const py = join(venv, "python");
    writeFileSync(py, "");
    const bin = join(root, "bin");
    mkdirSync(bin);
    const ym = join(bin, "ym");
    writeFileSync(ym, `#!${py}\nimport sys\n`);
    chmodSync(ym, 0o755);
    delete process.env.YM_CMD;
    delete process.env.YM_PYTHON;
    return { root, bin, ym, py };
  };
  it("finds ym on PATH and its Python from the shebang", () => {
    const t = setup();
    process.env.PATH = t.bin;
    expect(which("ym")).toBe(t.ym);
    expect(ymCommand()).toEqual([t.ym]);
    expect(pythonCommand()).toEqual([t.py]);
  });
  it("finds ym in ~/.local/bin when PATH doesn't have it (an app opened from a launcher)", () => {
    const t = setup();
    process.env.HOME = t.root;
    mkdirSync(join(t.root, ".local", "bin"), { recursive: true });
    writeFileSync(join(t.root, ".local", "bin", "ym"), `#!${t.py}\n`);
    process.env.PATH = "/nonexistent";
    expect(ymCommand()).toEqual([join(t.root, ".local", "bin", "ym")]);
  });
  it("lets settings and the environment win, keeping a path with spaces whole", () => {
    const t = setup();
    const spaced = join(t.root, "My Tools");
    mkdirSync(spaced);
    writeFileSync(join(spaced, "ym"), "");
    configureTools({ ymCommand: join(spaced, "ym") });
    expect(ymCommand()).toEqual([join(spaced, "ym")]);
    configureTools({ ymCommand: "uv run --project ~/ymprint ym" });
    expect(ymCommand().slice(0, 3)).toEqual(["uv", "run", "--project"]);
    expect(pythonCommand().at(-1)).toBe("python");
    process.env.YM_CMD = "custom ym";
    expect(ymCommand()).toEqual(["custom", "ym"]);
  });
  it("finds an application named in settings (des) and the Python it runs on", () => {
    const t = setup();
    // des lives in its own tool environment, not ymprint's.
    const appVenv = join(t.root, "aspect-ymp", "bin");
    mkdirSync(appVenv, { recursive: true });
    const appPy = join(appVenv, "python");
    writeFileSync(appPy, "");
    const des = join(t.bin, "des");
    writeFileSync(des, `#!${appPy}\nimport sys\n`);
    chmodSync(des, 0o755);
    process.env.PATH = t.bin;
    configureTools({ ymCommand: "des" });
    expect(ymCommand()).toEqual([des]);
    expect(pythonCommand()).toEqual([appPy]);
  });
});

describe("the Python inside a Windows launcher exe", () => {
  const PY = "C:\\Users\\connor\\AppData\\Roaming\\uv\\data\\tools\\ymprint\\Scripts\\python.exe";
  const junk = (n: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256));

  it("reads uv's UV_PYTHON_PATH resource (UTF-8)", () => {
    const exe = Buffer.concat([Buffer.from("MZ"), junk(4000), Buffer.from("UV_PYTHON_PATH", "utf16le"), junk(64), Buffer.from(PY, "utf8"), junk(200)]);
    expect(pythonsInLauncher(exe)[0]).toBe(PY);
  });

  it("reads a pip launcher's #! line", () => {
    const exe = Buffer.concat([Buffer.from("MZ"), junk(3000), Buffer.from("#!C:\\Python312\\python.exe\r\n", "utf8"), Buffer.from("PK\x03\x04"), junk(100)]);
    expect(pythonsInLauncher(exe)).toContain("C:\\Python312\\python.exe");
  });

  it("reads a UTF-16 path, and a user name with accents", () => {
    const p = "C:\\Users\\Zoë\\venv\\Scripts\\python.exe";
    expect(pythonsInLauncher(Buffer.concat([junk(501), Buffer.from(p, "utf16le"), junk(10)]))).toContain(p);
    expect(pythonsInLauncher(Buffer.concat([junk(500), Buffer.from(p, "utf8"), junk(10)]))).toContain(p);
  });

  it("skips junk that looks like a drive letter", () => {
    const exe = Buffer.concat([Buffer.from("x Q:\\ab"), Buffer.from(PY, "utf8")]);
    expect(pythonsInLauncher(exe)).toContain(PY);
  });
});

describe.skipIf(process.platform === "win32")("a uv tool's Python, when the command doesn't name it", () => {
  const savedTools = process.env.UV_TOOL_DIR;
  afterEach(() => {
    if (savedTools === undefined) delete process.env.UV_TOOL_DIR;
    else process.env.UV_TOOL_DIR = savedTools;
  });
  /** uv tools 'ymprint' (ym) and 'aspect-ymp' (des), each with its own Python. */
  const tools = () => {
    const root = mkdtempSync(join(tmpdir(), "uvtools-"));
    const tool = (name: string, command: string) => {
      const bin = join(root, name, "bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, "python"), "");
      writeFileSync(join(bin, command), ""); // no shebang: its Python isn't named in it
      return { command: join(bin, command), python: join(bin, "python") };
    };
    process.env.UV_TOOL_DIR = root;
    process.env.PATH = mkdtempSync(join(tmpdir(), "nopath-")); // no uv to ask
    delete process.env.YM_PYTHON;
    return { ymprint: tool("ymprint", "ym"), app: tool("aspect-ymp", "des") };
  };

  it("is the tool whose command it is, a custom app's included", () => {
    const t = tools();
    process.env.YM_CMD = "des";
    expect(pythonCommand()).toEqual([t.app.python]);
  });

  it("is plain ymprint's for ym", () => {
    const t = tools();
    process.env.YM_CMD = "ym";
    expect(pythonCommand()).toEqual([t.ymprint.python]);
  });
});

describe.skipIf(process.platform === "win32")("which ymprint: the source setting", () => {
  /** Two ymprints, each a ym script with its own Python, in folders a/ and b/; HOME empty. */
  const two = () => {
    const root = mkdtempSync(join(tmpdir(), "ymsource-"));
    const make = (name: string) => {
      const env = join(root, name);
      mkdirSync(join(env, "bin"), { recursive: true });
      writeFileSync(join(env, "pyvenv.cfg"), "home = /usr/bin\n");
      const py = join(env, "bin", "python");
      writeFileSync(py, "");
      const ym = join(env, "bin", "ym");
      writeFileSync(ym, `#!${py}\n`);
      chmodSync(ym, 0o755);
      return { ym, py, bin: join(env, "bin") };
    };
    process.env.HOME = join(root, "home");
    delete process.env.YM_CMD;
    delete process.env.YM_PYTHON;
    process.env.UV_TOOL_DIR = join(root, "no-tools");
    return { root, a: make("a"), b: make("b") };
  };

  it("lists each ym found once, in PATH order", () => {
    const t = two();
    process.env.PATH = [t.a.bin, t.b.bin, t.a.bin].join(":");
    expect(whichAll("ym")).toEqual([t.a.ym, t.b.ym]);
  });

  it("migrates 0.5.x settings: a typed command stays a command, else the ym found is pinned", () => {
    const t = two();
    expect(migrateToolSettings({ ymCommand: "des" }, [t.a.ym])).toEqual({ ymSource: "command", ymCommand: "des", seenYm: [t.a.ym] });
    expect(migrateToolSettings({}, [t.a.ym, t.b.ym])).toEqual({ ymSource: "system", ymCommand: t.a.ym, seenYm: [t.a.ym, t.b.ym] });
    // Nothing found: left unchosen, so one installed later is found then.
    const none = {};
    expect(migrateToolSettings(none, [])).toBe(none);
    // Already chosen: unchanged (the same object, so nothing is rewritten).
    const chosen = { ymSource: "system" as const, ymCommand: t.a.ym };
    expect(migrateToolSettings(chosen, [t.b.ym])).toBe(chosen);
  });

  it("keeps the chosen ym when another is installed later, and offers the new one once", () => {
    const t = two();
    process.env.PATH = t.a.bin;
    const s = migrateToolSettings({});
    configureTools(s);
    expect(ymCommand()).toEqual([t.a.ym]);
    // b is installed later, earlier on PATH.
    process.env.PATH = [t.b.bin, t.a.bin].join(":");
    expect(ymCommand()).toEqual([t.a.ym]);
    expect(pythonCommand()).toEqual([t.a.py]);
    expect(newYmCandidates(s)).toEqual([t.b.ym]);
    // Once offered, it's seen: not offered again.
    expect(newYmCandidates({ ...s, seenYm: [...(s.seenYm ?? []), t.b.ym] })).toEqual([]);
    // Nothing chosen yet: nothing is offered (the first ym found is used).
    expect(newYmCandidates({})).toEqual([]);
  });

  it("reports the chosen ym missing instead of using another one", () => {
    const t = two();
    process.env.PATH = t.b.bin;
    const gone = join(t.root, "gone", "bin", "ym");
    configureTools({ ymSource: "system", ymCommand: gone });
    expect(ymCommand()).toEqual([gone]);
    expect(missingYm()).toBe(gone);
    expect(explainSpawnError({ code: "ENOENT" }, "ym").message).toContain(`the ymprint at ${gone}, which is no longer there`);
    // A command typed in isn't "missing": it may be a command line.
    configureTools({ ymSource: "command", ymCommand: "des" });
    expect(missingYm()).toBeNull();
  });

  it("says how to upgrade ymprint as it was installed", () => {
    const t = two();
    configureTools({ ymSource: "system", ymCommand: t.a.ym });
    expect(ymInstall()).toEqual({ kind: "venv", python: t.a.py });
    expect(upgradeHint()).toBe(`"${t.a.py}" -m pip install -U ymprint`);

    // A uv tool: its bin holds ym and python.
    const tools = join(t.root, "tools");
    mkdirSync(join(tools, "ymprint", "bin"), { recursive: true });
    writeFileSync(join(tools, "ymprint", "bin", "python"), "");
    writeFileSync(join(tools, "ymprint", "bin", "ym"), "");
    process.env.UV_TOOL_DIR = tools;
    // a's ym isn't that tool's, though both are called ym.
    expect(ymInstall().kind).toBe("venv");
    configureTools({ ymSource: "system", ymCommand: join(tools, "ymprint", "bin", "ym") });
    expect(upgradeHint()).toBe("uv tool upgrade ymprint");
    // uv's launcher for it in ~/.local/bin counts too.
    mkdirSync(join(process.env.HOME!, ".local", "bin"), { recursive: true });
    writeFileSync(join(process.env.HOME!, ".local", "bin", "ym"), "");
    configureTools({ ymSource: "system", ymCommand: join(process.env.HOME!, ".local", "bin", "ym") });
    expect(upgradeHint()).toBe("uv tool upgrade ymprint");

    // An app: named for it, whatever installed it.
    configureTools({ ymSource: "command", ymCommand: "des" });
    expect(ymInstall()).toEqual({ kind: "app", command: "des" });
    expect(upgradeHint()).toMatch(/^update des/);

    // pipx keeps its venvs under a pipx folder.
    const pipx = join(t.root, "pipx", "venvs", "ymprint", "bin");
    mkdirSync(pipx, { recursive: true });
    writeFileSync(join(pipx, "ym"), "");
    process.env.UV_TOOL_DIR = join(t.root, "no-tools");
    configureTools({ ymSource: "system", ymCommand: join(pipx, "ym") });
    expect(upgradeHint()).toBe("pipx upgrade ymprint");
  });
});
