import { useState } from "react";
import type { OutputItem } from "../host/host";
import { useEnv } from "./store";

/** A `_py` block's key: `_py`, or `_py#2` for another in a mapping. */
export const PY_KEY = /^_py(?![A-Za-z0-9])/;

/** A block's value as JSON with one spelling, to tell whether it changed since a run. */
export function normalJson(text: string | undefined): string {
  try {
    return JSON.stringify(JSON.parse(text ?? "null") ?? null);
  } catch {
    return text ?? "";
  }
}

/** Text as a terminal leaves it: a carriage return starts its line over (progress bars). */
export function terminalText(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const parts = line.split("\r");
      // "abc\r" ending a line keeps "abc" (the next write starts over, but there is none).
      let shown = parts[parts.length - 1];
      for (let i = parts.length - 2; !shown && i >= 0; i--) shown = parts[i];
      return shown;
    })
    .join("\n");
}

/** The URL an image output is shown from. SVG goes in an <img>, where its scripts can't run. */
export function imageUrl(mime: string, data: string): string {
  if (mime === "image/svg+xml") return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
  return `data:${mime};base64,${data}`;
}

const collapsed = new Set<string>();

/**
 * What a `_py` block printed and showed in the last render, under its code, like
 * a Jupyter cell's output. Editor-only: it's never in the YAML or the PDF.
 */
export function OutputArea({ blockId, value }: { blockId: string; value: unknown }) {
  const { outputsByBlock, running, hideOutputs } = useEnv();
  const [, redraw] = useState(0);
  const run = outputsByBlock.get(blockId);
  if (hideOutputs || !run) return null;
  const stale = run.ran !== undefined && run.ran !== JSON.stringify(value ?? null);
  if (run.notRun) {
    return (
      <div className="ym-output ym-out-notrun" contentEditable={false}>
        <div className="ym-out-head"><span>Not run: the render stopped at an error above.</span></div>
      </div>
    );
  }
  if (!run.outputs.length) return null;
  const closed = collapsed.has(blockId);
  const toggle = () => {
    if (closed) collapsed.delete(blockId);
    else collapsed.add(blockId);
    redraw((n) => n + 1);
  };
  const state = running ? "Running…" : stale ? "Edited since this ran" : null;
  return (
    <div className={`ym-output${running || stale ? " ym-out-stale" : ""}`} contentEditable={false}>
      <div className="ym-out-head">
        <button className="ym-out-toggle" onClick={toggle} aria-expanded={!closed} title={closed ? "Show the output" : "Hide the output"}>
          {closed ? "▸" : "▾"} Output
        </button>
        {run.ms != null && <span className="ym-out-ms">{formatMs(run.ms)}</span>}
        {state && <span className="ym-out-state">{state}</span>}
      </div>
      {!closed && (
        <div className="ym-out-items">
          {run.outputs.map((item, i) => <Item key={i} item={item} />)}
        </div>
      )}
    </div>
  );
}

function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function Item({ item }: { item: OutputItem }) {
  if (item.type === "stream") {
    return <TextOutput className={item.name === "stderr" ? "ym-out-stderr" : ""} text={terminalText(item.text)} />;
  }
  if (item.type === "error") return <TextOutput className="ym-out-error" text={item.text} />;
  const note = item.note ? <p className="ym-out-note">{item.note}</p> : null;
  if (item.mime.startsWith("image/")) {
    return (
      <div className="ym-out-display">
        <img className="ym-out-image" src={imageUrl(item.mime, item.data)} alt={item.type_name ?? "output"} />
        {note}
      </div>
    );
  }
  if (item.mime === "text/html") {
    return (
      <div className="ym-out-display">
        <TextOutput text={item.data} />
        {note}
      </div>
    );
  }
  return (
    <div className="ym-out-display">
      <TextOutput text={item.data} />
      {note}
    </div>
  );
}

function TextOutput({ text, className = "" }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    }).catch(() => {});
  };
  return (
    <div className={`ym-out-text ${className}`}>
      <pre>{text}</pre>
      <button className="ym-out-copy" onClick={copy} title="Copy this text">{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}
