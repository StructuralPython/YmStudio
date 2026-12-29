/**
 * The parameters of the partials a document includes: what the Variables pane
 * offers to copy into the document's own `_vars` (with their defaults and notes),
 * so the document can become a partial that takes them in turn.
 */
import { useEffect, useState } from "react";
import type { Host, PartialInfo } from "../../host/host";

const INCLUDE_KEY = /^_include(_.+)?$/;

export interface IncludeRef {
  path: string;
  /** Parameters the card gives itself (`with:`): those win over the document's `_vars` */
  given: string[];
  /** The card has `vars:`, which may give any of them */
  hasVars: boolean;
}

export interface IncludeParam {
  name: string;
  default: unknown;
  /** The default as the partial writes it */
  text?: string;
  note: string | null;
  /** The partials that take it */
  from: string[];
  /** Given on an include card, so that card's value wins over `_vars` */
  givenOnCard: boolean;
}

/** Every `_include` card in the blocks, conditional clauses and other children included. */
export function includeRefs(blocks: any[]): IncludeRef[] {
  const out: IncludeRef[] = [];
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (b?.type === "ym" && INCLUDE_KEY.test(b.props?.key ?? "")) {
        let v: any = null;
        try { v = JSON.parse(b.props.value); } catch { /* a card being typed */ }
        const path = typeof v === "string" ? v : typeof v?.path === "string" ? v.path : "";
        if (path.trim()) {
          out.push({
            path: path.trim(),
            given: v && typeof v === "object" && v.with && typeof v.with === "object" ? Object.keys(v.with) : [],
            hasVars: !!(v && typeof v === "object" && v.vars !== undefined && v.vars !== null && v.vars !== ""),
          });
        }
      }
      walk(b?.children);
    }
  };
  walk(blocks);
  return out;
}

/** The parameters, one per name, in the order the includes come (the first include's default wins). */
export function mergeParams(refs: IncludeRef[], infos: Map<string, PartialInfo | null>): IncludeParam[] {
  const byName = new Map<string, IncludeParam>();
  for (const r of refs) {
    for (const p of infos.get(r.path)?.params ?? []) {
      const had = byName.get(p.name);
      const given = r.given.includes(p.name);
      if (had) {
        if (!had.from.includes(r.path)) had.from.push(r.path);
        had.givenOnCard ||= given;
      } else {
        byName.set(p.name, { name: p.name, default: p.default, ...(p.text !== undefined ? { text: p.text } : {}), note: p.note, from: [r.path], givenOnCard: given });
      }
    }
  }
  return [...byName.values()];
}

/**
 * The document's include parameters, read again when the includes change or after
 * a run ('tick': a partial's file may have changed since).
 */
export function useIncludeParams(host: Host | null | undefined, docPath: string | null, refs: IncludeRef[], tick: unknown): IncludeParam[] {
  const [params, setParams] = useState<IncludeParam[]>([]);
  const key = JSON.stringify(refs);
  useEffect(() => {
    if (!host || !docPath || !refs.length) { setParams([]); return; }
    let live = true;
    const t = setTimeout(async () => {
      const paths = [...new Set(refs.map((r) => r.path))];
      const got = await Promise.all(paths.map((p) => host.partialInfo(docPath, p).catch(() => null)));
      if (live) setParams(mergeParams(refs, new Map(paths.map((p, i) => [p, got[i]]))));
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [host, docPath, key, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return params;
}
