// A stand-in for the ym command in tests. FAKE_YM_MODE: "daemon" (ymprint 0.21+),
// "old" (no daemon command), "crash" (the daemon dies on its first render).
// Every start and every render is appended to FAKE_YM_LOG.
import { appendFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const mode = process.env.FAKE_YM_MODE ?? "daemon";
const log = (line) => process.env.FAKE_YM_LOG && appendFileSync(process.env.FAKE_YM_LOG, line + "\n");
const [cmd, ...rest] = process.argv.slice(2);
const pdf = (dest) => writeFileSync(dest, "%PDF-1.4 fake\n");

if (cmd === "convert") {
  log("convert");
  const dest = rest[rest.indexOf("--dest") + 1];
  pdf(dest);
  process.exit(0);
}
if (cmd === "daemon") {
  if (mode === "old") {
    process.stderr.write("Usage: ym [OPTIONS] COMMAND [ARGS]...\nError: No such command 'daemon'.\n");
    process.exit(2);
  }
  log(`daemon start ${process.cwd()}`);
  const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
  // FAKE_YM_FEATURES: what ymprint 0.22+ lists ("text,project,..."); none for 0.21.
  const features = (process.env.FAKE_YM_FEATURES ?? "").split(",").filter(Boolean);
  send({ event: "ready", protocol: 1, app: "ym", ymprint: features.length ? "0.22.0" : "0.21.0", watch: false, ...(features.length ? { features } : {}) });
  createInterface({ input: process.stdin }).on("line", (line) => {
    const r = JSON.parse(line);
    if (r.cmd === "project") {
      log("daemon project");
      return send({ event: "project", id: r.id, root: "/p", config: "/p/p.ymprint.yml", name: "p.ymprint.yml", problem: null, steps: [], sources: [] });
    }
    if (r.cmd === "add") {
      log(`daemon add ${JSON.stringify({ path: r.path, partial: r.partial ?? null })}`);
      return send({ event: "added", id: r.id, path: r.path, existing: false, registered: [], already_built: null, notes: [] });
    }
    if (r.cmd === "build") {
      log("daemon build");
      send({ event: "step", id: r.id, step: "a.yml", status: "built" });
      send({ event: "step", id: r.id, step: "b.yml", status: "failed" });
      return send({ event: "built", id: r.id, ok: false, seconds: 0.1, counts: { built: 1, failed: 1 }, steps: [] });
    }
    if (r.cmd !== "render") return send({ event: "error", id: r.id, message: "unknown" });
    log(r.text != null ? `daemon render text ${JSON.stringify(r.text)}` : "daemon render");
    if (mode === "crash") process.exit(1);
    console.error("a warning on stderr");
    send({ event: "rendering", id: r.id, source: r.source, trigger: null });
    if (r.source.endsWith("bad.yml")) {
      return send({ event: "rendered", id: r.id, ok: false, error: { kind: "authoring", type: "BlockError", message: "m", text: "Block '_p' is wrong", block: "_p", occurrence: 2 } });
    }
    // FAKE_YM_LOCKED: the PDF is open in another program, so the render goes to a copy beside it.
    const out = process.env.FAKE_YM_LOCKED ? r.dest.replace(/\.pdf$/, " (copy).pdf") : r.dest;
    pdf(out);
    send({ event: "rendered", id: r.id, ok: true, source: r.source, pdf: out, destination: r.dest, ms: 5, locked: !!process.env.FAKE_YM_LOCKED, inputs: [], warnings: [] });
  });
}
