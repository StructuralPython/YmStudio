/**
 * The Traceback tab: the current error, if the latest render of this document stopped
 * at one, with ymprint's whole account of it. Earlier errors aren't kept: once a render
 * gets through, the tab is empty again. The block shows the short message; the PDF tab
 * keeps the last good pages; this is where the full traceback is read.
 */
import type { RenderErrorAt } from "../host/host";

export interface TraceEntry {
  /** When it last happened */
  at: Date;
  /** Times in a row the same error came back */
  count: number;
  log: string;
  brief: string;
  where: string;
  /** The block it's in, when the editor found it */
  blockId: string | null;
}

/** Where an error is, in words: "_hc (2nd)", "line 14", "partial loads.yml". */
export function errorPlace(e: RenderErrorAt | undefined): string {
  if (!e) return "";
  if (e.include_chain?.length) return `in ${e.include_chain[e.include_chain.length - 1].split(/[\\/]/).pop()}`;
  if (e.block) return `${e.block}${e.occurrence && e.occurrence > 1 ? ` (${ordinal(e.occurrence)})` : ""}`;
  if (e.line) return `line ${e.line}`;
  return "";
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

/** The current error after a failed render: the same error again only bumps its count and time. */
export function nextTrace(current: TraceEntry | null, e: Omit<TraceEntry, "count">): TraceEntry {
  if (current && current.log === e.log) return { ...current, at: e.at, count: current.count + 1, blockId: e.blockId };
  return { ...e, count: 1 };
}

export function TracebackPanel({ entry, onGoTo }: {
  entry: TraceEntry | null;
  onGoTo: (blockId: string) => void;
}) {
  if (!entry) return <p className="hint">No error. When a render stops at an error, the block shows what went wrong and its full traceback is shown here, until a render gets through.</p>;
  const t = entry;
  return (
    <div className="traceback-panel">
      <div className="tb-entry">
        <div className="tb-summary">
          <time>{t.at.toLocaleTimeString()}</time>
          {t.where && <span className="tb-where">{t.where}</span>}
          <span className="tb-msg">{t.brief.split("\n").pop()}</span>
          {t.count > 1 && <span className="tb-count" title="Renders in a row that stopped here">×{t.count}</span>}
          {t.blockId && <button className="tb-go" onClick={() => onGoTo(t.blockId!)}>Go to the block</button>}
        </div>
        <pre>{t.log}</pre>
      </div>
    </div>
  );
}
