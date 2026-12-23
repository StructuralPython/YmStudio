/**
 * Which ymprint YmStudio uses: one installed on this computer (chosen from
 * those found on PATH and where uv, pipx, pip --user and Homebrew put
 * commands, and kept by its path), a command or app typed in, or YmStudio's
 * own, set up by the uv it carries (uv_bundled.md). A ymprint installed later
 * is offered once at start-up, never switched to on its own.
 *
 * Opened with ?first=1 when no ymprint has been chosen yet: the first run.
 */
import { useEffect, useRef, useState } from "react";
import type { EnvStatus, LogState, SettingsState, YmBridge } from "../host/electronHost";

type Source = "system" | "command" | "bundled";
const params = new URLSearchParams(location.search);
const firstRun = params.has("first");
/** Opened from the start-up offer: start updating to the tested versions straight away. */
let autoUpdate = params.get("update") === "tested";

export function SettingsWindow() {
  const bridge = window.ymBridge;
  const [state, setState] = useState<SettingsState | null>(null);
  const [form, setForm] = useState({ ymSource: "system" as Source, ymPath: "", ymCommand: "", ymPython: "" });
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogState | null>(null);
  useEffect(() => {
    document.title = "YmStudio settings";
    bridge?.settingsGet().then((s) => {
      setState(s);
      setLog(s.log);
      const command = s.settings.ymSource === "command" || (!s.settings.ymSource && !!s.settings.ymCommand);
      // Nothing chosen and nothing found: YmStudio's own is the suggestion, if it carries uv.
      const own = s.settings.ymSource === "bundled" || (!s.settings.ymSource && !s.candidates.length && !command && !!s.bundledUv);
      setForm({
        ymSource: own ? "bundled" : command ? "command" : "system",
        ymPath: command ? (s.candidates[0] ?? "") : (s.settings.ymCommand ?? s.candidates[0] ?? ""),
        ymCommand: command ? (s.settings.ymCommand ?? "") : "",
        ymPython: s.settings.ymPython ?? "",
      });
    });
  }, [bridge]);
  if (!bridge) return <p className="hint">Settings are part of the desktop app.</p>;
  const save = async () => {
    setBusy(true);
    try {
      if (form.ymSource === "bundled") {
        // Not set up yet: "Set up ymprint" does that, and switches to it when it's done.
        if (!(await bridge.envStatus()).current) return;
        setState(await bridge.settingsSet({ ymSource: "bundled", ymPython: undefined }));
        return;
      }
      const command = form.ymSource === "command" ? form.ymCommand.trim() : form.ymPath;
      const s = await bridge.settingsSet({
        // Nothing chosen (none found, nothing typed): left unchosen, so one installed later is found.
        ymSource: command ? form.ymSource : undefined,
        ymCommand: command || undefined,
        ymPython: form.ymPython.trim() || undefined,
      });
      setState(s);
    } finally {
      setBusy(false);
    }
  };
  const d = state?.detected;
  const found = state?.candidates ?? [];
  // The chosen path stays listed even when it has gone, marked as missing.
  const paths = form.ymPath && !found.includes(form.ymPath) ? [form.ymPath, ...found] : found;
  return (
    // The app's page doesn't scroll (its panes do), so this window scrolls itself.
    <div className="settings-scroll">
    <div className="settings-window">
      <h1>{firstRun ? "Welcome to YmStudio" : "Settings"}</h1>
      <p className="hint">
        {firstRun
          ? "YmStudio renders documents with ymprint. Choose the one it uses; you can change this later in File → Settings."
          : "YmStudio renders with ymprint. Choose which one it uses."}
      </p>
      {state?.missing && state.settings.ymSource !== "bundled" && (
        <div className="detected bad">
          <div>The ymprint YmStudio was set to use is no longer there: <code>{state.missing}</code>. Choose another below.</div>
        </div>
      )}
      <fieldset className="ym-source">
        <label className="check">
          <input type="radio" name="ym-source" checked={form.ymSource === "system"}
            onChange={() => setForm({ ...form, ymSource: "system" })} />
          <span>Installed on this computer</span>
        </label>
        {form.ymSource === "system" && (paths.length ? (
          <select value={form.ymPath} onChange={(e) => setForm({ ...form, ymPath: e.target.value })}>
            {paths.map((p) => <option key={p} value={p}>{p}{p === state?.missing ? " (missing)" : ""}</option>)}
          </select>
        ) : (
          <small>No ymprint was found. Install it with <code>uv tool install "ymprint[hc]"</code>, then Save and check.</small>
        ))}
        {state?.bundledUv && (
          <>
            <label className="check">
              <input type="radio" name="ym-source" checked={form.ymSource === "bundled"}
                onChange={() => setForm({ ...form, ymSource: "bundled" })} />
              <span>YmStudio's own ymprint</span>
            </label>
            {form.ymSource === "bundled" && (
              <OwnYmprint bridge={bridge} onChange={async () => {
                const s = await bridge.settingsGet();
                setState(s);
                if (s.settings.ymSource === "bundled") setForm((f) => ({ ...f, ymSource: "bundled" }));
              }} />
            )}
          </>
        )}
        <label className="check">
          <input type="radio" name="ym-source" checked={form.ymSource === "command"}
            onChange={() => setForm({ ...form, ymSource: "command" })} />
          <span>Another command or app</span>
        </label>
        {form.ymSource === "command" && (
          <label>
            <input value={form.ymCommand} placeholder="des, a path, or uv run --project ~/ymprint ym" spellCheck={false}
              onChange={(e) => setForm({ ...form, ymCommand: e.target.value })} />
            <small>An app built on ymprint (such as <code>des</code>), a path such as <code>~/.local/bin/ym</code>, or a command line such as <code>uv run --project ~/ymprint ym</code>.</small>
          </label>
        )}
      </fieldset>
      {form.ymSource !== "bundled" && <label>
        <span>ymprint's Python</span>
        <input value={form.ymPython} placeholder="Found from the ym command" spellCheck={false}
          onChange={(e) => setForm({ ...form, ymPython: e.target.value })} />
        <small>Used to read the document's variables. Usually found from the <code>ym</code> command.</small>
      </label>}
      <div className="settings-actions">
        <button className="primary" onClick={save} disabled={busy}>{busy ? "Checking…" : "Save and check"}</button>
      </div>
      {/* Before any ymprint is chosen (the first run) there's nothing to report. */}
      {d && state?.settings.ymSource && (
        <div className={d.version ? "detected ok" : "detected bad"}>
          <div><b>ym:</b> <code>{d.ym}</code></div>
          <div><b>Python:</b> <code>{d.python}</code></div>
          <div>{d.version ? <>Working: <code>{d.version}</code></> : <>Not working. {d.error}{/not found/.test(d.error ?? "") && <> Install ymprint with <code>uv tool install "ymprint[hc]"</code>.</>}</>}</div>
          {state?.upgrade && state.settings.ymSource !== "bundled" && <small>To upgrade it: <code>{state.upgrade}</code></small>}
        </div>
      )}
      {d?.version && (
        <div className={d.jedi ? "detected ok jedi" : "detected off jedi"}>
          {d.jedi ? (
            <div><b>Jedi:</b> <code>{d.jedi}</code>, for completions and parameter hints in Python blocks.</div>
          ) : (
            <>
              <div><b>Jedi:</b> not installed. Python blocks complete only the document's names, builtins and imported modules.</div>
              <small>For completions of anything, with types: install <code>jedi</code> in this Python (with uv, add <code>--with jedi</code> to the command that installed ymprint), then Save and check.</small>
            </>
          )}
        </div>
      )}
      {state?.bundledUv && (
        <p className="bundled-uv"><small>YmStudio carries uv {state.bundledUv.version ?? ""}, used only for its own ymprint: <code>{state.bundledUv.path}</code></small></p>
      )}
      {log && (
        <section className="settings-log">
          <h2>Log file</h2>
          <label className="check">
            <input type="checkbox" checked={log.enabled} onChange={async (e) => setLog(await bridge.logSet(e.target.checked))} />
            <span>Write a log file while YmStudio runs</span>
          </label>
          <small>
            Errors and warnings from YmStudio, the editor, <code>ym</code> and the variable inspector, each with a timestamp.
            One file per launch; the 20 newest are kept. Attach it to a bug report or a chat to show what happened.
          </small>
          {log.file && <div className="log-file"><b>This launch:</b> <code>{log.file}</code></div>}
          <div className="settings-actions">
            <button onClick={() => bridge.logOpen()}>Open log folder</button>
            {log.file && <button onClick={() => navigator.clipboard.writeText(log.file)}>Copy path</button>}
          </div>
        </section>
      )}
    </div>
    </div>
  );
}

/** YmStudio's own ymprint: set it up, update it, or rebuild it, with uv's output as it goes. */
function OwnYmprint({ bridge, onChange }: { bridge: YmBridge; onChange: () => void }) {
  const [env, setEnv] = useState<EnvStatus | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<{ extras: string; indexUrl: string } | null>(null);
  const [launcherNote, setLauncherNote] = useState<string | null>(null);
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => {
    bridge.envStatus().then((e) => {
      setEnv(e);
      setOptions({ extras: e.extras.join("\n"), indexUrl: e.indexUrl });
      if (autoUpdate && e.current && !e.building) {
        autoUpdate = false;
        void build("tested");
      }
    });
  }, [bridge]);
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [lines]);
  /** Runs an action that returns the new status, showing its error instead of throwing. */
  const act = async (f: () => Promise<EnvStatus>) => {
    setError(null);
    try {
      setEnv(await f());
      onChange();
    } catch (e: any) {
      setError(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    }
  };
  const build = async (how: "tested" | "latest" | "repair") => {
    setRunning(true);
    setError(null);
    setLines([]);
    try {
      const r = await bridge.envBuild(how, (l) => setLines((ls) => [...ls.slice(-400), l]));
      if ("error" in r) {
        setError(r.error === "cancelled" ? "Cancelled. Nothing was changed." : r.error);
        setEnv(r.status);
      } else setEnv(r);
      onChange();
    } finally {
      setRunning(false);
    }
  };
  if (!env) return null;
  const c = env.current;
  const busy = running || env.building;
  return (
    <div className="own-ymprint">
      {c ? (
        <div className="detected ok">
          <div><b>ymprint {c.ymprint ?? ""}</b></div>
          <small>
            {c.mode === "tested" ? `The versions tested with YmStudio ${c.builtBy}` : "The latest versions"}, set up {new Date(c.builtAt).toLocaleDateString()}.
            In <code>{env.home}</code>
          </small>
        </div>
      ) : (
        <small className="block">
          YmStudio sets up ymprint, with handcalcs, beamz9000, forallpeople and Jedi, in a folder of its own. It downloads about 200 MB
          from PyPI, once, and doesn't change any other Python or uv on this computer.
        </small>
      )}
      {env.offerTested && c && <div className="detected off"><div>This YmStudio comes with newer tested versions. Update to them below.</div></div>}
      {env.busyElsewhere && !running && <div className="detected off"><div>Another YmStudio window is setting up ymprint (process {env.busyElsewhere}).</div></div>}
      <div className="settings-actions">
        {!c && <button className="primary" disabled={busy || !!env.busyElsewhere} onClick={() => build("tested")}>{running ? "Setting up…" : "Set up ymprint"}</button>}
        {c && <button disabled={busy || !!env.busyElsewhere} onClick={() => build("tested")}>Update to the tested versions</button>}
        {c && <button disabled={busy || !!env.busyElsewhere} onClick={() => build("latest")}>Update to the latest</button>}
        {c && <button disabled={busy || !!env.busyElsewhere} onClick={() => build("repair")}>Repair</button>}
        {c?.previous && <button disabled={busy || !!env.busyElsewhere} onClick={() => act(() => bridge.envUndo())}>Undo the last update</button>}
        {running && <button onClick={() => bridge.envCancel()}>Cancel</button>}
      </div>
      {error && <div className="detected bad"><div>{error}</div></div>}
      {(running || lines.length > 0) && <pre ref={pre} className="env-log">{lines.join("\n")}</pre>}
      {options && (
        <details className="own-options" open={!!(env.extras.length || env.indexUrl)}>
          <summary>Extra packages and package index</summary>
          <label>
            <span>Extra packages</span>
            <textarea rows={3} spellCheck={false} value={options.extras} placeholder={"pandas\ngit+https://github.com/your-firm/firm-tools"}
              onChange={(e) => setOptions({ ...options, extras: e.target.value })} />
            <small>One per line: installed with ymprint, so your documents' Python blocks can import them.</small>
          </label>
          <label>
            <span>Package index URL</span>
            <input spellCheck={false} value={options.indexUrl} placeholder="https://pypi.org/simple (the default)"
              onChange={(e) => setOptions({ ...options, indexUrl: e.target.value })} />
            <small>Your firm's own package index, if it has one. Leave empty for PyPI.</small>
          </label>
          <div className="settings-actions">
            <button disabled={busy} onClick={async () => {
              try {
                setEnv(await bridge.envOptions({
                  extras: options.extras.split(/\r?\n/), indexUrl: options.indexUrl,
                }));
              } catch (e: any) {
                setError(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
                return;
              }
              if (c) await build(c.mode === "latest" ? "latest" : "repair");
            }}>{c ? "Save and rebuild" : "Save"}</button>
          </div>
        </details>
      )}
      {c && (
        <div className="own-launcher">
          {env.launcher.installed ? (
            <small className="block">The <code>ym</code> command runs this ymprint in a terminal: <code>{env.launcher.installed}</code></small>
          ) : (
            <small className="block">Install a <code>ym</code> command to use this ymprint in a terminal too (<code>{env.launcher.path}</code>).</small>
          )}
          {launcherNote && <small className="block">{launcherNote}</small>}
          <div className="settings-actions">
            {env.launcher.installed ? (
              <button disabled={busy} onClick={() => act(() => bridge.launcherRemove())}>Remove the ym command</button>
            ) : (
              <button disabled={busy} onClick={() => act(async () => {
                const r = await bridge.launcherInstall();
                setLauncherNote(r.launcherOnPath ? "Open a new terminal to use it." : "Its folder isn't on your PATH: add it, then open a new terminal.");
                return r;
              })}>Install the ym command</button>
            )}
            <button className="quiet" disabled={busy} onClick={() => act(() => bridge.envRemove())}>Remove YmStudio's own ymprint…</button>
          </div>
        </div>
      )}
    </div>
  );
}
