import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { daemonFeatures, projectInfo, stopWorkers } from "../host-node/fsHost";

// A stand-in `ym daemon` that logs each start (with its folder) and answers `project`.
const FAKE = `
const fs = require("fs"), readline = require("readline");
fs.appendFileSync(process.env.YM_FAKE_LOG, process.cwd() + "\\n");
console.log(JSON.stringify({ event: "ready", protocol: 1, features: ["text", "project", "add", "build", "remove", "rename"] }));
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const r = JSON.parse(line);
  console.log(JSON.stringify({ event: "project", id: r.id, root: process.env.YM_FAKE_ROOT, steps: [] }));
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

describe("one ym daemon for renders and the project pane", () => {
  it("doesn't restart it when the pane asks about the project's folder", async () => {
    const calcs = join(root, "job", "calcs");
    expect(await daemonFeatures(calcs)).not.toBeNull(); // a render of calcs/beam.yml
    for (let i = 0; i < 3; i++) {
      expect((await projectInfo(join(root, "job"))).root).toBe(join(root, "job")); // the pane, after a save
      expect(await daemonFeatures(calcs)).not.toBeNull(); // the next render
    }
    expect(starts()).toHaveLength(1);
  });

  it("starts the pane's in the folder asked about when none is running", async () => {
    await projectInfo(join(root, "job"));
    expect(starts()).toEqual([join(root, "job")]);
  });

  it("still moves to another document's folder for a render", async () => {
    await daemonFeatures(join(root, "job", "calcs"));
    await daemonFeatures(join(root, "job"));
    expect(starts()).toHaveLength(2);
  });
});
