/**
 * Long-lived helper processes, so a preview doesn't start Python every time:
 *
 * - the ym command's `daemon` (ymprint 0.21+), which keeps the app loaded and
 *   renders on request;
 * - a Python that turns the PDF's pages into PNGs with PyMuPDF.
 *
 * Both speak JSON lines: one request per line on stdin, one message per line on
 * stdout. Each ends when its stdin closes, so neither outlives the app.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

type Message = Record<string, any>;

interface Pending {
  cmd: string;
  sent: number;
  /** Requests ahead of it when it was sent: a helper answers one at a time. */
  behind: number;
  progress?: (m: Message) => void;
  resolve: (m: Message) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Messages that only report progress; the reply to a request comes after them. */
const PROGRESS = new Set(["rendering", "step"]);

/** A request answered more slowly than this is written to the log, with how long it took and what it waited behind. */
export const SLOW_REQUEST_MS = 2000;
/** Starting a process that holds up the app this long is worth a line in the log too. */
const SLOW_SPAWN_MS = 250;

export class LineWorker {
  readonly ready: Promise<Message>;
  readonly started = Date.now();
  /**
   * How long starting the process held up this thread (spawn is synchronous: on
   * Windows, CreateProcess with its folder on a slow drive, or while an antivirus
   * looks at the program), and how long until it said it was ready.
   */
  readonly spawnMs: number;
  readyMs: number | null = null;
  closed = false;
  private child: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  /** Requests given up on that the helper may still be working on (keepOnTimeout): later ones wait behind them. */
  private overdue = new Map<number, { cmd: string; sent: number }>();
  private nextId = 1;
  private buffer = "";
  private stderrTail = "";

  constructor(
    cmd: string,
    args: string[],
    opts: {
      cwd?: string;
      env?: NodeJS.ProcessEnv;
      readyTimeoutMs: number;
      log: (text: string) => void;
      /** Log a slow start (the default); off for a caller that logs its own ready line with the times. */
      logSlowStart?: boolean;
      /** What counts as slow, for the log (SLOW_REQUEST_MS). */
      slowMs?: number;
    },
  ) {
    this.log = opts.log;
    this.slowMs = opts.slowMs ?? SLOW_REQUEST_MS;
    this.child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, windowsHide: true, stdio: "pipe" });
    this.spawnMs = Date.now() - this.started;
    this.ready = new Promise<Message>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`no answer in ${opts.readyTimeoutMs / 1000} s`));
        this.close(true);
      }, opts.readyTimeoutMs);
      const fail = (e: Error) => {
        clearTimeout(timer);
        reject(e);
      };
      this.onReady = (m) => {
        clearTimeout(timer);
        this.readyMs = Date.now() - this.started;
        if (opts.logSlowStart !== false && (this.readyMs >= this.slowMs || this.spawnMs >= SLOW_SPAWN_MS)) {
          this.log(`ready in ${this.readyMs} ms (starting the process held up the app ${this.spawnMs} ms)`);
        }
        resolve(m);
      };
      this.onFail = fail;
    });
    // A failed start is reported through 'ready'; don't let it go unhandled.
    this.ready.catch(() => {});
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let nl: number;
      while ((nl = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (line) this.receive(line, opts.log);
      }
    });
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
      opts.log(chunk);
    });
    this.child.on("error", (e) => this.finish(e));
    this.child.on("exit", (code) => this.finish(new Error(this.stderrTail.trim() || `exited with code ${code}`)));
    this.child.stdin.on("error", () => {});
  }

  private log: (text: string) => void;
  private slowMs: number;
  private onReady: (m: Message) => void = () => {};
  private onFail: (e: Error) => void = () => {};

  private receive(line: string, log: (text: string) => void) {
    let m: Message;
    try {
      m = JSON.parse(line);
    } catch {
      log(line);
      return;
    }
    if (m.event === "ready") return this.onReady(m);
    if (m.id == null) return;
    const p = this.pending.get(m.id);
    const late = p ? undefined : this.overdue.get(m.id);
    if (late && !PROGRESS.has(m.event)) {
      this.overdue.delete(m.id);
      this.log(`${late.cmd} answered late, in ${Date.now() - late.sent} ms`);
    }
    if (!p) return;
    if (PROGRESS.has(m.event)) return p.progress?.(m);
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    const took = Date.now() - p.sent;
    if (took >= this.slowMs) this.log(`${p.cmd} answered in ${took} ms${waited(p.behind)}`);
    p.resolve(m);
  }

  private finish(e: Error) {
    if (this.closed && !this.pending.size) return;
    this.closed = true;
    this.onFail(e);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    this.pending.clear();
    this.overdue.clear();
  }

  /**
   * Sends a request and resolves with its reply (the message with its id). With no
   * reply in 'timeoutMs' it rejects and, unless 'keepOnTimeout', stops the helper as
   * stuck. A helper does one thing at a time, so a quick request may wait behind a
   * long render: those keep it running, and a late reply is dropped.
   */
  request(body: Message, timeoutMs: number, progress?: (m: Message) => void, opts: { keepOnTimeout?: boolean } = {}): Promise<Message> {
    if (this.closed) return Promise.reject(new Error("the helper has stopped"));
    const id = this.nextId++;
    const cmd = String(body.cmd ?? "request");
    const behind = this.pending.size + this.overdue.size;
    const sent = Date.now();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.log(`${cmd}: no answer in ${timeoutMs / 1000} s${waited(behind)}`);
        reject(new Error(`no answer in ${timeoutMs / 1000} s`));
        if (opts.keepOnTimeout) this.overdue.set(id, { cmd, sent });
        else this.close(true);
      }, timeoutMs);
      this.pending.set(id, { cmd, sent, behind, resolve, reject, timer, progress });
      this.child.stdin.write(JSON.stringify({ ...body, id }) + "\n");
    });
  }

  /** Ends the helper: closes its stdin, and kills it if it lingers (or at once with 'now'). */
  close(now = false) {
    if (!this.closed) this.finish(new Error("the helper was stopped"));
    this.child.stdin.end();
    if (now) this.child.kill();
    else setTimeout(() => this.child.exitCode == null && this.child.kill(), 3000).unref?.();
  }
}

const waited = (behind: number) => (behind ? `, sent behind ${behind} other request${behind === 1 ? "" : "s"}` : "");

/**
 * True if a .py file in 'dir' changed after 'since' (a document's own modules are
 * imported once per daemon). Asynchronous, as every file access on the main process
 * must be: on a network or cloud drive a stat can take seconds, and a synchronous
 * one would hold up the app's keyboard input meanwhile.
 */
export async function pythonChangedSince(dir: string, since: number): Promise<boolean> {
  try {
    const py = (await readdir(dir)).filter((f) => f.endsWith(".py"));
    const times = await Promise.all(py.map((f) => stat(join(dir, f)).then((s) => s.mtimeMs, () => 0)));
    return times.some((t) => t > since);
  } catch {
    return false;
  }
}

/** The page-image script: renders each page of a PDF to page-N.png. */
export const PAGES_SCRIPT = [
  "import sys, json",
  "try:",
  "    import pymupdf as fitz",
  "except Exception:",
  "    try:",
  "        import fitz",
  "    except Exception as e:",
  "        fitz = None; why = str(e)",
  "print(json.dumps({'event': 'ready', 'fitz': fitz is not None, 'why': None if fitz else why}), flush=True)",
  "for line in sys.stdin:",
  "    r = json.loads(line)",
  "    try:",
  "        d = fitz.open(r['pdf'])",
  "        n = 0",
  "        for i, p in enumerate(d):",
  "            p.get_pixmap(dpi=r['dpi']).save(r['dir'] + '/page-%d.png' % (i + 1)); n += 1",
  "        d.close()",
  "        print(json.dumps({'id': r['id'], 'pages': n}), flush=True)",
  "    except Exception as e:",
  "        print(json.dumps({'id': r['id'], 'error': str(e)}), flush=True)",
].join("\n");
