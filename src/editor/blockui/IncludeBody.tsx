/**
 * An `_include` block as a form, from what its partial takes and gives
 * (partial_info.py, which reads the partial without running it):
 *
 * - Partial: the document's data names that are partials, offered as you type.
 * - Vars: a mapping to take parameters from, usually a `$var` (ymprint 0.42+).
 * - Parameters, folded away until opened: the partial's `_vars`, with their
 *   defaults as placeholders and their comments as notes; then the names it uses
 *   but doesn't declare, marked as given here, given by Vars, found in the
 *   document before this block, or missing.
 * - Namespace, and what the include leaves behind: `b1.M_f`… with one, the
 *   names it sets in the document without.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { parse } from "yaml";
import { useEnv } from "../store";
import { keptText } from "../../core/keptText";
import { useKeptText } from "../useKeptText";
import { resolvePath } from "../../core/vars";
import { VarInput } from "../vars/VarInput";
import type { PartialInfo } from "../../host/host";

type Json = Record<string, any>;
interface IncludeValue { path?: string; vars?: unknown; with?: Json; namespace?: string }

const stop = {
  onKeyDown: (e: React.KeyboardEvent) => { if (!e.ctrlKey && !e.metaKey && e.key !== "Escape") e.stopPropagation(); },
  onPaste: (e: React.ClipboardEvent) => e.stopPropagation(),
};

export function asInclude(value: unknown): IncludeValue {
  if (typeof value === "string") return { path: value };
  return value && typeof value === "object" ? (value as IncludeValue) : {};
}

/** The short form (`_include: name`) when only the partial is given. */
export function fromInclude(v: IncludeValue): unknown {
  const withs = v.with && Object.keys(v.with).length ? v.with : undefined;
  const ns = v.namespace?.trim() || undefined;
  const vars = v.vars === "" || v.vars == null ? undefined : v.vars;
  if (!withs && !ns && vars === undefined) return v.path ?? "";
  return { path: v.path ?? "", ...(vars !== undefined ? { vars } : {}), ...(withs ? { with: withs } : {}), ...(ns ? { namespace: ns } : {}) };
}

/** The names a Vars value gives: an inline mapping's keys, or a `$var`'s from the last run (null: not known). */
export function varsNames(vars: unknown, known?: { name: string; children?: { name: string }[] }[]): Set<string> | null {
  if (vars && typeof vars === "object" && !Array.isArray(vars)) return new Set(Object.keys(vars));
  if (typeof vars === "string" && vars.trim().startsWith("$") && known) {
    const hit = resolvePath(known as any, vars.trim());
    return hit?.children ? new Set(hit.children.map((c) => c.name)) : null;
  }
  return null;
}

/** A typed value as YAML reads it (6 is a number, true a yes/no); `$name` and text stay text. */
export function readValue(text: string): unknown {
  if (text.trim() === "") return undefined;
  if (text.trim().startsWith("$")) return text.trim();
  try {
    const v = parse(text);
    return v === null ? text : v;
  } catch {
    return text;
  }
}

const show = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));

/** The text a parameter's field shows for `value`: what was typed, while it still reads as `value`. */
export function fieldText(typed: string, value: unknown): string {
  return keptText(typed, value, readValue);
}

/** Vars: a `$var` (with completion), or a mapping typed inline as YAML (`{span: 7.5}`). */
function VarsInput({ value, onChange, available }: { value: unknown; onChange: (v: unknown) => void; available?: Set<string> }) {
  const [text, setText] = useKeptText(value, readValue);
  return (
    <div {...stop}>
      <VarInput value={text} available={available} offerChildren={false} placeholder="$name of a mapping, e.g. $b01, or {span: 7.5}"
        onChange={(t) => { setText(t); onChange(readValue(t)); }} />
    </div>
  );
}

/** A parameter's field: its text kept as typed (keptText), passing on what it reads as. */
function ParamInput({ value, onText, placeholder }: { value: unknown; onText: (text: string) => void; placeholder?: string }) {
  const [text, setText] = useKeptText(value, readValue);
  return <input {...stop} value={text} placeholder={placeholder} onChange={(e) => { setText(e.target.value); onText(e.target.value); }} />;
}

export function IncludeBody({ value, onChange, available, raw }: {
  value: unknown;
  onChange: (v: unknown) => void;
  /** Names the document has before this block (from the last run) */
  available?: Set<string>;
  /** The plain YAML editor, for what the form doesn't cover */
  raw: ReactNode;
}) {
  const { host, docPath, vars: inspected } = useEnv();
  const [open, setOpen] = useState(false);
  const v = asInclude(value);
  const [info, setInfo] = useState<PartialInfo | null>(null);
  const [partials, setPartials] = useState<string[]>([]);
  const path = v.path ?? "";

  useEffect(() => {
    if (!host || !docPath) return;
    let live = true;
    const t = setTimeout(() => {
      host.partialInfo(docPath, path).then((r) => {
        if (!live) return;
        setPartials(r.partials ?? []);
        setInfo(path ? r : null);
      }).catch((e) => live && setInfo({ partials: [], error: String(e?.message ?? e) }));
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [host, docPath, path]);

  const withs = v.with ?? {};
  const setWith = (name: string, text: string) => {
    const next = { ...withs };
    const val = readValue(text);
    if (val === undefined) delete next[name];
    else next[name] = val;
    onChange(fromInclude({ ...v, with: next }));
  };
  const params = info?.params ?? [];
  const needs = (info?.needs ?? []).filter((n) => !params.some((p) => p.name === n.name));
  const extra = Object.keys(withs).filter((k) => !params.some((p) => p.name === k) && !needs.some((n) => n.name === k));
  const ns = v.namespace?.trim();
  const fromVars = varsNames(v.vars, inspected?.vars);
  const names = [...params.map((p) => p.name), ...needs.map((n) => n.name)];
  const givenHere = names.filter((n) => n in withs).length + extra.length;
  const byVarsCount = names.filter((n) => !(n in withs) && fromVars?.has(n)).length;
  const missing = !!available && needs.some((n) => !(n.name in withs) && !fromVars?.has(n.name) && !available.has(n.name));
  const total = params.length + needs.length + extra.length;
  const summary = [
    `${total} in all`,
    givenHere && `${givenHere === total ? "all" : givenHere} given here`,
    byVarsCount && `${byVarsCount === total ? "all" : byVarsCount} from Vars`,
    missing && "some missing",
  ].filter(Boolean).join(" · ");
  const gives = useMemo(() => {
    const names = (info?.creates ?? []).map((c) => c.name);
    // With a namespace, its parameters go under it too.
    return ns ? [...params.map((p) => p.name), ...Object.keys(withs), ...names].filter((n, i, all) => all.indexOf(n) === i) : names;
  }, [info, ns, params, withs]);
  const listId = useMemo(() => `partials-${Math.random().toString(36).slice(2)}`, []);

  return (
    <div className="inc">
      <label className="ym-row">
        <span>Partial *</span>
        <input {...stop} list={listId} value={path} placeholder={partials.length ? `${partials.join(", ")}` : "a _data name, or an absolute path"}
          onChange={(e) => onChange(fromInclude({ ...v, path: e.target.value }))} data-ym-main="include" />
        <datalist id={listId}>{partials.map((p) => <option key={p} value={p} />)}</datalist>
      </label>
      {info?.error && <p className="ym-error">{info.error}</p>}
      {info?.about && <p className="inc-about">{info.about}</p>}
      <label className="ym-row inc-vars">
        <span>Vars</span>
        <VarsInput value={v.vars} available={available} onChange={(vars) => onChange(fromInclude({ ...v, vars }))} />
      </label>
      {info && !info.error && (
        <>
          {total > 0 && (
            <button type="button" className={`inc-fold${missing ? " inc-fold-missing" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}>
              <span aria-hidden>{open ? "▾" : "▸"}</span> Parameters
              <small>{summary}</small>
            </button>
          )}
          {open && params.map((p) => {
            const byVars = !(p.name in withs) && !!fromVars?.has(p.name);
            // Without a namespace, a default only fills a name the document hasn't set (ymprint's _shared_scope).
            const fromDoc = !ns && !(p.name in withs) && !byVars && !!available?.has(p.name);
            return (
              <label key={p.name} className="ym-row inc-param" title={p.note ?? undefined}>
                <span>{p.name}</span>
                <ParamInput value={withs[p.name]} placeholder={byVars ? "from Vars" : fromDoc ? "the document's" : `${show(p.default) || "\"\""} (default)`} onText={(t) => setWith(p.name, t)} />
                {(p.note || fromDoc) && <small className="inc-note">{[p.note, fromDoc && "the document has it, so the default isn't used"].filter(Boolean).join(" · ")}</small>}
              </label>
            );
          })}
          {open && needs.map((n) => {
            const given = n.name in withs || !!fromVars?.has(n.name);
            const fromDoc = !given && available?.has(n.name);
            // Before the first run, whether the document sets it isn't known yet.
            const unknown = !given && !available;
            return (
              <label key={n.name} className={`ym-row inc-param ${given || fromDoc || unknown ? "" : "inc-missing"}`}>
                <span>{n.name}</span>
                <ParamInput value={withs[n.name]} placeholder={!(n.name in withs) && given ? "from Vars" : fromDoc ? "the document's" : unknown ? "" : "needed"} onText={(t) => setWith(n.name, t)} />
                <small className="inc-note">
                  {given ? `used in ${n.where}` : unknown ? `used in ${n.where}: give it here, or the document may set it` : fromDoc ? `from the document (used in ${n.where})` : `not set: give it here, or set it before this block (used in ${n.where})`}
                </small>
              </label>
            );
          })}
          {open && extra.map((k) => (
            <label key={k} className="ym-row inc-param inc-extra">
              <span>{k}</span>
              <ParamInput value={withs[k]} onText={(t) => setWith(k, t)} />
              <small className="inc-note">the partial doesn't seem to use it</small>
            </label>
          ))}
          <label className="ym-row">
            <span>Namespace</span>
            <input {...stop} value={v.namespace ?? ""} placeholder="none: it sets names in the document"
              onChange={(e) => onChange(fromInclude({ ...v, namespace: e.target.value }))} />
          </label>
          {gives.length > 0 && (
            <p className="inc-gives">
              {ns ? <>Gives </> : <>Sets in the document </>}
              {gives.map((g) => <code key={g}>{ns ? `${ns}.${g}` : g}</code>)}
              {!ns && <small> · a namespace keeps them apart from the document's own names</small>}
            </p>
          )}
          {(info.headings?.length ?? 0) > 0 && <p className="inc-gives">Adds the heading{info.headings!.length > 1 ? "s" : ""} {info.headings!.map((h) => <q key={h}>{h}</q>)}</p>}
        </>
      )}
      <details className="inc-raw"><summary>YAML</summary>{raw}</details>
    </div>
  );
}
