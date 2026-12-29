/**
 * Every variable of the last inspection: its value, type and where it came
 * from, with children to unfold. "At cursor" keeps the names that exist where
 * the cursor is, which is what a `$var` or `{{ }}` there can use.
 *
 * The parameters of included partials have a checkbox: ticked, the parameter is in
 * the document's own `_vars` (with the partial's default and note), so the document
 * can itself become a partial that takes it. The box in the tools ticks or unticks
 * them all. ↑ ↓ move between rows (from a checkbox, to the next row's checkbox),
 * Space ticks.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { VarInfo } from "../../host/host";
import { useEnv } from "../store";
import type { IncludeParam } from "./includeParams";

interface Props {
  atCursor: Set<string> | null;
  onInsert: (path: string) => void;
  /** The included partials' parameters, offered for `_vars` */
  params?: IncludeParam[];
  /** The names in the document's `_vars` now */
  inVars?: Set<string>;
  onToggle?: (params: IncludeParam[], on: boolean) => void;
}

/** ↑ ↓ from a row's control to the same control in the next row shown (a checkbox if it has one). */
function moveInTree(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const tree = e.currentTarget;
  const here = (e.target as HTMLElement).closest(".row");
  if (!here) return;
  const rows = [...tree.querySelectorAll<HTMLElement>(".row")];
  const onBox = (e.target as HTMLElement).matches("input[type=checkbox]");
  const step = e.key === "ArrowDown" ? 1 : -1;
  for (let i = rows.indexOf(here as HTMLElement) + step; i >= 0 && i < rows.length; i += step) {
    const target = (onBox && rows[i].querySelector<HTMLElement>("input.pick")) || (!onBox && rows[i].querySelector<HTMLElement>(".name"));
    if (target) { target.focus(); e.preventDefault(); return; }
  }
  e.preventDefault();
}

const SOURCE: Record<string, string> = { _vars: "_vars", _data: "data", ym: "ym", import: "import", runtime: "runtime" };

export function Inspector({ atCursor, onInsert, params = [], inVars = new Set(), onToggle }: Props) {
  const { vars } = useEnv();
  const [filter, setFilter] = useState("");
  const [onlyHere, setOnlyHere] = useState(false);
  const all = useRef<HTMLInputElement>(null);
  const ticked = params.filter((p) => inVars.has(p.name));
  const some = ticked.length > 0 && ticked.length < params.length;
  useEffect(() => { if (all.current) all.current.indeterminate = some; }, [some]);
  if (!vars) return <p className="hint">Variables appear once the document has been inspected.</p>;
  const byName = new Map(params.map((p) => [p.name, p]));
  const shown = vars.vars.filter(
    (v) => v.type !== "module" &&
      (!filter || v.name.toLowerCase().includes(filter.toLowerCase())) &&
      (!onlyHere || !atCursor || atCursor.has(v.name)),
  );
  return (
    <div className="inspector">
      <div className="insp-tools">
        <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label><input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} disabled={!atCursor} /> At cursor</label>
      </div>
      {params.length > 0 && onToggle && (
        <label className="insp-params" title={`Copies the parameters of ${[...new Set(params.flatMap((p) => p.from))].join(", ")} into this document's _vars, with their defaults, so this document can be a partial that takes them. Untick to take them out again.`}>
          <input ref={all} type="checkbox" className="pick-all" checked={ticked.length === params.length}
            onChange={(e) => onToggle(e.target.checked ? params.filter((p) => !inVars.has(p.name)) : ticked, e.target.checked)}
            onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); (e.currentTarget.closest(".inspector")?.querySelector("input.pick") as HTMLElement | null)?.focus(); } }} />
          Included parameters in <code>_vars</code> <span className="count">{ticked.length} of {params.length}</span>
        </label>
      )}
      <ul className={params.length && onToggle ? "tree with-picks" : "tree"} onKeyDown={moveInTree}>
        {shown.map((v) => (
          <Node key={v.name} v={v} path={v.name} onInsert={onInsert} here={!atCursor || atCursor.has(v.name)}
            pick={onToggle && params.length ? { param: byName.get(v.name), on: inVars.has(v.name), toggle: onToggle } : undefined} />
        ))}
      </ul>
      {!shown.length && <p className="hint">No variables match.</p>}
    </div>
  );
}

interface Pick { param?: IncludeParam; on: boolean; toggle: (p: IncludeParam[], on: boolean) => void }

function Node({ v, path, onInsert, here, pick }: { v: VarInfo; path: string; onInsert: (p: string) => void; here: boolean; pick?: Pick }) {
  const [open, setOpen] = useState(false);
  const kids = v.children ?? [];
  const p = pick?.param;
  return (
    <li className={here ? "" : "later"}>
      <div className="row">
        {pick && (p ? (
          <input type="checkbox" className="pick" checked={pick.on} onChange={(e) => pick.toggle([p], e.target.checked)}
            aria-label={`${v.name} in this document's _vars`}
            title={`${pick.on ? "In this document's _vars" : `Add to this document's _vars: ${v.name}: ${p.text ?? JSON.stringify(p.default)}`}${p.note ? ` (${p.note})` : ""}, a parameter of ${p.from.join(", ")}${p.givenOnCard ? ". An include card gives it a value of its own, which wins over _vars" : ""}`} />
        ) : <span className="pick-none" title={v.source === "_include" ? "Made by the partial, not one of its parameters" : undefined} />)}
        {kids.length ? (
          <button className="twist" onClick={() => setOpen(!open)} aria-label={open ? "Collapse" : "Expand"}>{open ? "▾" : "▸"}</button>
        ) : <span className="twist" />}
        <button className="name" title={`Insert ${path}`} onClick={() => onInsert(path)}>{v.step === "index" ? `[${v.name}]` : v.name}</button>
        <span className="val" title={v.repr}>{v.length !== undefined && !v.json ? `${v.type} · ${v.length}` : v.repr}</span>
        {v.source && <span className={`src s-${v.source.replace(/\W/g, "")}`}>{SOURCE[v.source] ?? v.source}</span>}
      </div>
      {open && (
        <ul>
          {kids.map((k) => {
            const p = k.step === "index" ? `${path}[${k.name}]` : /^[^\W\d]\w*$/u.test(k.name) ? `${path}.${k.name}` : `${path}['${k.name}']`;
            return <Node key={k.name} v={k} path={p} onInsert={onInsert} here pick={pick ? { on: false, toggle: pick.toggle } : undefined} />;
          })}
        </ul>
      )}
    </li>
  );
}
