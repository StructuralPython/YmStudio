/**
 * Help → About YmStudio: the YmStudio and ymprint versions in a monospace box,
 * selected and ready to copy into a bug report. Esc or a click outside closes it.
 */
import { useEffect, useRef, useState } from "react";
import type { AboutInfo, Host } from "../host/host";

/** The text the box holds: the two versions first, then the details. */
export function aboutText(a: AboutInfo): string {
  return [`YmStudio ${a.ymstudio}`, `ymprint ${a.ymprint ?? `unknown${a.error ? ` (${a.error})` : ""}`}`, ...a.details].join("\n");
}

export function AboutDialog({ host, onClose }: { host: Host | null; onClose: () => void }) {
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host) return setFailed("No host to ask.");
    host.about().then(setInfo, (e) => setFailed(String(e?.message ?? e)));
  }, [host]);
  useEffect(() => {
    if (!info) return dialog.current?.focus();
    box.current?.focus();
    box.current?.select();
  }, [info]);

  const text = info ? aboutText(info) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      box.current?.select();
      document.execCommand("copy");
    }
    setCopied(true);
  };

  return (
    <div className="quick-backdrop" onMouseDown={onClose}>
      <div ref={dialog} className="about" role="dialog" aria-modal="true" aria-labelledby="about-title" tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); onClose(); } }}>
        <h2 id="about-title">About YmStudio</h2>
        <p className="hint">A document editor for ymprint.</p>
        {failed ? <p className="ym-error">Couldn't read the versions: {failed}</p> : (
          <textarea ref={box} className="about-versions" readOnly aria-label="Versions" spellCheck={false}
            rows={Math.max(2, text.split("\n").length)} value={info ? text : "Reading the versions…"} />
        )}
        <div className="about-actions">
          <button type="button" onClick={copy} disabled={!info}>{copied ? "Copied" : "Copy"}</button>
          <button type="button" className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
