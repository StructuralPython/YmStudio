import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LineWorker } from "../host-node/workers";

// A helper that answers one request at a time, as the daemon does: {cmd: "wait", ms} after ms.
const script = join(mkdtempSync(join(tmpdir(), "ym-worker-")), "helper.mjs");
writeFileSync(
  script,
  `import { createInterface } from "node:readline";
const queue = [];
let busy = false;
const next = () => {
  if (busy || !queue.length) return;
  busy = true;
  const r = queue.shift();
  setTimeout(() => { console.log(JSON.stringify({ id: r.id, event: "done" })); busy = false; next(); }, r.ms ?? 0);
};
console.log(JSON.stringify({ event: "ready" }));
createInterface({ input: process.stdin }).on("line", (l) => { queue.push(JSON.parse(l)); next(); });
`,
);

let worker: LineWorker | null = null;
afterEach(() => worker?.close(true));

function start(lines: string[]) {
  worker = new LineWorker(process.execPath, [script], { readyTimeoutMs: 10_000, log: (t) => lines.push(t), slowMs: 150 });
  return worker;
}

describe("the helper's log", () => {
  it("times its start", async () => {
    const w = start([]);
    await w.ready;
    expect(w.readyMs).toBeGreaterThanOrEqual(0);
    expect(w.spawnMs).toBeGreaterThanOrEqual(0);
  });

  it("writes a slow request, and what it waited behind", async () => {
    const lines: string[] = [];
    const w = start(lines);
    await w.ready;
    await w.request({ cmd: "quick", ms: 0 }, 5000);
    expect(lines).toEqual([]);
    const first = w.request({ cmd: "render", ms: 300 }, 5000);
    const second = w.request({ cmd: "project", ms: 0 }, 5000);
    await Promise.all([first, second]);
    expect(lines[0]).toMatch(/^render answered in \d+ ms$/);
    expect(lines[1]).toMatch(/^project answered in \d+ ms, sent behind 1 other request$/);
  });

  it("counts a request given up on but still running, and its late answer", async () => {
    const lines: string[] = [];
    const w = start(lines);
    await w.ready;
    await expect(w.request({ cmd: "project", ms: 400 }, 100, undefined, { keepOnTimeout: true })).rejects.toThrow(/no answer/);
    expect(lines).toEqual(["project: no answer in 0.1 s"]);
    await w.request({ cmd: "render", ms: 0 }, 5000);
    expect(lines[1]).toMatch(/^project answered late, in \d+ ms$/);
    expect(lines[2]).toMatch(/^render answered in \d+ ms, sent behind 1 other request$/);
  });
});
