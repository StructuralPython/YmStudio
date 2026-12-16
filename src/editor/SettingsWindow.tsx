/**
 * Where ymprint is: the `ym` command and its Python. Empty fields mean "find
 * it": on PATH, then where uv, pipx, pip --user and Homebrew install commands.
 */
import { useEffect, useState } from "react";
import type { LogState, SettingsState } from "../host/electronHost";

export function SettingsWindow() {
  const bridge = window.ymBridge;
  const [state, setState] = useState<SettingsState | null>(null);
  const [form, setForm] = useState({ ymCommand: "", ymPython: "" });
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogState | null>(null);
  useEffect(() => {
    document.title = "YmStudio settings";
    bridge?.settingsGet().then((s) => {
      setState(s);
      setLog(s.log);
      setForm({ ymCommand: s.settings.ymCommand ?? "", ymPython: s.settings.ymPython ?? "" });
    });
  }, [bridge]);
  if (!bridge) return <p className="hint">Settings are part of the desktop app.</p>;
  const save = async () => {
    setBusy(true);
    try {
      setState(await bridge.settingsSet({ ymCommand: form.ymCommand.trim() || undefined, ymPython: form.ymPython.trim() || undefined }));
    } finally {
      setBusy(false);
    }
  };
  const d = state?.detected;
  return (
    // The app's page doesn't scroll (its panes do), so this window scrolls itself.
    <div className="settings-scroll">
    <div className="settings-window">
      <h1>Settings</h1>
      <p className="hint">YmStudio renders with ymprint, installed separately. Leave a field empty to find it automatically.</p>
      <label>
        <span>ym command</span>
        <input value={form.ymCommand} placeholder="Found automatically" spellCheck={false}
          onChange={(e) => setForm({ ...form, ymCommand: e.target.value })} />
        <small>A path such as <code>~/.local/bin/ym</code>, or a command line such as <code>uv run --project ~/ymprint ym</code>.</small>
      </label>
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
