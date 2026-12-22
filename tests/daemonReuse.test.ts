import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandName, daemonFeatures, initProject, inspectVars, partialInfo, projectInfo, stopWorkers } from "../host-node/fsHost";
import { LineWorker } from "../host-node/workers";

// A stand-in `ym daemon` that logs each start (with its folder) and answers `project`.
const FAKE = `
const fs = require("fs"), readline = require("readline");
fs.appendFileSync(process.env.YM_FAKE_LOG, process.cwd() + "\\n");
const extra = (process.env.YM_FAKE_FEATURES || "").split(",").filter(Boolean);
const start = () => console.log(JSON.stringify({ event: "ready", protocol: 1, app: "des", ymprint: "0.25.2",
  features: ["text", "project", "add", "build", "remove", "rename", ...extra] }));
setTimeout(start, Number(process.env.YM_FAKE_START_MS || 0));
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const r = JSON.parse(line);
  if (r.cmd === "inspect") console.log(JSON.stringify({ event: "inspected", id: r.id, vars: [{ name: "d", repr: "4", source: "_py" }], blocks: [], templates: {}, error: null, cwd: process.cwd() }));
  else if (r.cmd === "hang") {}
  else if (r.cmd === "init") console.log(JSON.stringify({ event: "initialized", id: r.id, config: r.path + "/from-daemon.ymprint.yml", copied: ["project.yml"] }));
  else if (r.cmd === "partial") console.log(JSON.stringify({ event: "partial", id: r.id, partials: ["beam"], error: null, reader: "ymprint", name: r.name, doc: r.doc }));
  else console.log(JSON.stringify({ event: "project", id: r.id, root: process.env.YM_FAKE_ROOT, steps: [] }));
});
`;

let root: string, log: string;
const env = { ...process.env };
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ymdaemon-"));
  log = join(root, "starts.log");
  writeFileSync(log, "");
  const fake = join(root, "fake-ym.js");
  writeFileSync(fake, FAKE);
  mkdirSync(join(root, "job", "calcs"), { recursive: true });
  writeFileSync(join(root, "job", "job.ymprint.yml"), "_data:\n");
  process.env.YM_CMD = `${process.execPath} ${fake}`;
  process.env.YM_FAKE_LOG = log;
  process.env.YM_FAKE_ROOT = join(root, "job");
});
afterEach(() => {
  stopWorkers();
  process.env = { ...env };
});
const starts = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
/** Where a daemon starts until it has said it serves any folder: a local one, never the document's (which may be on a slow drive). */
const local = () => realpathSync(tmpdir());

describe("one ym daemon for renders and the project pane", () => {
  it("doesn't restart it when the pane asks about the project's folder", async () => {
    const calcs = join(root, "job", "calcs");
    expect(await daemonFeatures(calcs)).not.toBeNull(); // a render of calcs/beam.yml
    for (let i = 0; i < 3; i++) {
      expect((await projectInfo(join(root, "job"))).root).toBe(join(root, "job")); // the pane, after a save
      expect(await daemonFeatures(calcs)).not.toBeNull(); // the next render
    }
    // First in a local folder; it can't serve another, so then in the document's, for good.
    expect(starts()).toEqual([local(), join(root, "job", "calcs")]);
  });

  it("starts the pane's in a local folder when none is running", async () => {
    await projectInfo(join(root, "job"));
    expect(starts()).toEqual([local()]);
  });

  it("still moves to another document's folder for a render", async () => {
    await daemonFeatures(join(root, "job", "calcs"));
    await daemonFeatures(join(root, "job"));
    expect(starts()).toEqual([local(), join(root, "job", "calcs"), join(root, "job")]);
  });
});

describe("a daemon that serves any folder (ymprint 0.25.2+)", () => {
  beforeEach(() => { process.env.YM_FAKE_FEATURES = "any_folder,inspect"; });

  it("is kept when a render needs another folder", async () => {
    await daemonFeatures(join(root, "job", "calcs"));
    await daemonFeatures(join(root, "job"));
    await daemonFeatures(join(root, "job", "calcs"));
    expect(starts()).toHaveLength(1);
  });

  it("starts in a local folder, never the document's", async () => {
    await daemonFeatures(join(root, "job", "calcs"));
    await projectInfo(join(root, "job"));
    expect(starts()).toEqual([local()]);
  });

  it("at launch, the pane's and the first render's are one", async () => {
    process.env.YM_FAKE_START_MS = "300"; // still starting when the render asks
    const [pane, render] = await Promise.all([projectInfo(join(root, "job")), daemonFeatures(join(root, "job", "calcs"))]);
    expect(pane.root).toBe(join(root, "job"));
    expect(render).not.toBeNull();
    expect(starts()).toHaveLength(1);
  });

  it("inspects the document's variables through it", async () => {
    const doc = join(root, "job", "calcs", "beam.yml");
    writeFileSync(doc, "Notes:\n  - hello\n");
    const r: any = await inspectVars(doc, "Notes:\n  - hello\n");
    expect(r.vars[0]).toMatchObject({ name: "d", repr: "4" });
    expect(starts()).toHaveLength(1);
  });
});

describe("an older daemon, for one folder", () => {
  it("at launch, the pane gets its answer though the render replaced its daemon", async () => {
    process.env.YM_FAKE_START_MS = "300";
    const [pane, render] = await Promise.all([projectInfo(join(root, "job")), daemonFeatures(join(root, "job", "calcs"))]);
    expect(pane.root).toBe(join(root, "job"));
    expect(render).not.toBeNull();
  });
});

describe("requests that may wait behind a render", () => {
  it("time out without stopping the helper", async () => {
    const w = new LineWorker(process.execPath, [join(root, "fake-ym.js")], { readyTimeoutMs: 10_000, log: () => {} });
    await w.ready;
    await expect(w.request({ cmd: "hang" }, 200, undefined, { keepOnTimeout: true })).rejects.toThrow(/no answer/);
    expect(w.closed).toBe(false);
    await expect(w.request({ cmd: "project" }, 5_000)).resolves.toMatchObject({ event: "project" });
    await expect(w.request({ cmd: "hang" }, 200)).rejects.toThrow(/no answer/);
    expect(w.closed).toBe(true); // a render's timeout still stops a stuck helper
  });
});

describe("the ym command's name", () => {
  it("is the last word, without a Windows extension", () => {
    process.env.YM_CMD = "C:\\Users\\me\\.local\\bin\\des.exe";
    expect(commandName()).toBe("des");
    process.env.YM_CMD = "uv run --project /src/ymprint ym";
    expect(commandName()).toBe("ym");
  });
});

describe("through the ym command, not ymprint's Python (ymprint 0.39+)", () => {
  beforeEach(() => {
    process.env.YM_FAKE_FEATURES = "any_folder,init,partial";
    process.env.YM_PYTHON = join(root, "no-such-python"); // anything run on Python would fail
  });

  it("starts a project with the app's daemon", async () => {
    const r = await initProject(join(root, "new-job"));
    expect(r).toEqual({ config: join(root, "new-job") + "/from-daemon.ymprint.yml", copied: ["project.yml"] });
  });

  it("reads a partial with the app's daemon", async () => {
    const doc = join(root, "job", "calcs", "beam.yml");
    const r: any = await partialInfo(doc, "beam");
    expect(r).toMatchObject({ partials: ["beam"], error: null, name: "beam", doc });
    expect(starts()).toHaveLength(1);
  });
});
