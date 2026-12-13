/**
 * The Traceback tab: every render of this document that stopped at an error, newest
 * first, with ymprint's whole account of it. The block shows the short message; the
 * PDF tab keeps the last good pages; this is where the full traceback is read.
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

/** Adds a failed render to the list: the same error again only bumps its count and time. */
export function addTrace(list: TraceEntry[], e: Omit<TraceEntry, "count">, max = 30): TraceEntry[] {
  if (list[0] && list[0].log === e.log) return [{ ...list[0], at: e.at, count: list[0].count + 1, blockId: e.blockId }, ...list.slice(1)];
  return [{ ...e, count: 1 }, ...list].slice(0, max);
}

export function TracebackPanel({ entries, onClear, onGoTo }: {
  entries: TraceEntry[];
  onClear: () => void;
  onGoTo: (blockId: string) => void;
}) {
  if (!entries.length) return <p className="hint">No errors. When a render stops at an error, the block shows what went wrong and the full traceback is kept here.</p>;
  return (
    <div className="traceback-panel">
      <div className="tb-head">
        <span>{entries.length === 1 ? "1 error" : `${entries.length} errors`} in renders of this document, newest first</span>
        <button onClick={onClear}>Clear</button>
      </div>
      {entries.map((t, i) => (
        <details key={`${t.at.getTime()}-${i}`} open={i === 0} className="tb-entry">
          <summary>
            <time>{t.at.toLocaleTimeString()}</time>
            {t.where && <span className="tb-where">{t.where}</span>}
            <span className="tb-msg">{t.brief.split("\n").pop()}</span>
            {t.count > 1 && <span className="tb-count">×{t.count}</span>}
          </summary>
          {t.blockId && <button className="tb-go" onClick={() => onGoTo(t.blockId!)}>Go to the block</button>}
          <pre>{t.log}</pre>
        </details>
      ))}
    </div>
  );
}
