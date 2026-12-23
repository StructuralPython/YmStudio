/**
 * Which ymprint YmStudio uses: one installed on this computer (chosen from
 * those found on PATH and where uv, pipx, pip --user and Homebrew put
 * commands, and kept by its path), or a command or app typed in. A ymprint
 * installed later is offered once at start-up, never switched to on its own.
 */
import { useEffect, useState } from "react";
import type { LogState, SettingsState } from "../host/electronHost";

export function SettingsWindow() {
  const bridge = window.ymBridge;
  const [state, setState] = useState<SettingsState | null>(null);
  const [form, setForm] = useState({ ymSource: "system" as "system" | "command", ymPath: "", ymCommand: "", ymPython: "" });
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogState | null>(null);
  useEffect(() => {
    document.title = "YmStudio settings";
    bridge?.settingsGet().then((s) => {
      setState(s);
      setLog(s.log);
      const command = s.settings.ymSource === "command" || (!s.settings.ymSource && !!s.settings.ymCommand);
      setForm({
        ymSource: command ? "command" : "system",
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
      <h1>Settings</h1>
      <p className="hint">YmStudio renders with ymprint, installed separately. Choose which one it uses.</p>
      {state?.missing && (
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
      <label>
        <span>ymprint's Python</span>
        <input value={form.ymPython} placeholder="Found from the ym command" spellCheck={false}
          onChange={(e) => setForm({ ...form, ymPython: e.target.value })} />
        <small>Used to read the document's variables. Usually found from the <code>ym</code> command.</small>
      </label>
      <div className="settings-actions">
        <button className="primary" onClick={save} disabled={busy}>{busy ? "Checking…" : "Save and check"}</button>
      </div>
      {d && (
        <div className={d.version ? "detected ok" : "detected bad"}>
          <div><b>ym:</b> <code>{d.ym}</code></div>
          <div><b>Python:</b> <code>{d.python}</code></div>
          <div>{d.version ? <>Working: <code>{d.version}</code></> : <>Not working. {d.error}{/not found/.test(d.error ?? "") && <> Install ymprint with <code>uv tool install "ymprint[hc]"</code>.</>}</>}</div>
          {state?.upgrade && <small>To upgrade it: <code>{state.upgrade}</code></small>}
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
