/**
 * A block whose value is a mapping of fields, shown the way the chosen block
 * UI concept says (see BlockUi). In all three the card shows the main fields
 * (the source, the image, the data), a new block's cursor starts in the first
 * of them, Esc leaves the block, and Ctrl . reaches the other fields:
 *
 *   A drawer    — opens a drawer of Details and Layout under the main fields
 *   B palette   — opens a palette: type to pick a field, Enter, type its value
 *   C inspector — moves to the Block panel beside the document
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { mainFields, type BlockSpec, type FieldSpec } from "../../core/schema";
import { getEnv, setEnv, useEnv } from "../store";
import { Field } from "../YmBlock";
import { focusFirst, focusMain, leaveBlock } from "./focus";
import { sameChoice, useBlockChoices, withChoices } from "./choices";

type Obj = Record<string, unknown>;

/** The value as a mapping, a shorthand string included (`_hc: |` → {source}). */
export function asObject(spec: BlockSpec, value: unknown): Obj {
  if (typeof value === "string" && spec.shorthand) return value ? { [spec.shorthand]: value } : {};
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};
}

/**
 * Setting one field. A block written in the short form stays short while only
 * the shorthand field is set, so `_hc: |` isn't turned into `_hc: {source: |}`.
 */
export function withField(spec: BlockSpec, value: unknown, name: string, v: unknown): unknown {
  const next = { ...asObject(spec, value) };
  if (v === undefined || v === "" || v === null) delete next[name];
  else next[name] = v;
  const short = spec.shorthand && (typeof value === "string" || value == null);
  const keys = Object.keys(next);
  if (short && keys.every((k) => k === spec.shorthand)) return next[spec.shorthand!] ?? "";
  return next;
}

/** The fields not shown in the card, in two groups. */
export function otherFields(spec: BlockSpec, obj: Obj) {
  const main = mainFields(spec, obj);
  const shown = new Set(main.map((f) => f.name));
  // The unused spelling of a main field (`src` beside `source`) isn't offered.
  const pairs = [["source", "src"], ["content", "text"]];
  for (const [a, b] of pairs) if (shown.has(a) || shown.has(b)) { shown.add(a); shown.add(b); }
  const rest = spec.fields.filter((f) => !shown.has(f.name));
  return { main, rest, details: rest.filter((f) => f.role === "details"), layout: rest.filter((f) => f.role === "layout") };
}

export function display(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v.length > 28 ? v.slice(0, 27) + "…" : v;
  if (typeof v === "object") return JSON.stringify(v).slice(0, 28);
  return String(v);
}

export function ObjectBody({ blockId, spec, value, onChange, available }: {
  blockId: string;
  spec: BlockSpec;
  value: unknown;
  onChange: (v: unknown) => void;
  available?: Set<string>;
}) {
  const { blockUi } = useEnv();
  const obj = asObject(spec, value);
  const found = useBlockChoices(spec, obj);
  const narrowed = (list: FieldSpec[]) => list.map((f) => withChoices(f, found));
  const fields = otherFields(spec, obj);
  // A field the block's choices narrow is part of what the card is about: on its face.
  const chosen = (f: FieldSpec) => f.name in found.fields;
  const promoted = fields.rest.filter(chosen);
  const [main, rest, details, layout] = [
    [...fields.main, ...spec.fields.filter((f) => promoted.includes(f))],
    fields.rest.filter((f) => !chosen(f)),
    fields.details.filter((f) => !chosen(f)),
    fields.layout.filter((f) => !chosen(f)),
  ].map(narrowed);
  const set = (name: string, v: unknown) => onChange(withField(spec, value, name, v));
  const setRest = rest.filter((f) => obj[f.name] != null && obj[f.name] !== "");
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState<string | true | false>(false);
  const drawerRef = useRef<HTMLDivElement>(null);

  // Esc in a main field leaves the block; in the drawer or palette, back to the main field.
  const escapeMain = () => leaveBlock(blockId);
  const more = () => {
    if (!rest.length) return;
    if (blockUi === "drawer") {
      if (!drawer) setDrawer(true);
      else if (drawerRef.current?.contains(document.activeElement)) { setDrawer(false); focusMain(blockId); }
      else focusFirst(drawerRef.current);
    }
    if (blockUi === "palette") setPalette(true);
    if (blockUi === "inspector") {
      setEnv({ activeBlock: blockId });
      window.dispatchEvent(new CustomEvent("ym:inspect", { detail: blockId }));
    }
  };
  useEffect(() => {
    if (drawer) requestAnimationFrame(() => focusFirst(drawerRef.current));
  }, [drawer]);

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === ".") {
      e.preventDefault();
      e.stopPropagation();
      more();
      return;
    }
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      if (drawerRef.current?.contains(e.target as Node)) {
        setDrawer(false);
        focusMain(blockId);
      } else escapeMain();
    }
  };

  const hint = rest.length ? <kbd>Ctrl .</kbd> : null;
  return (
    <div className={`ym-object ui-${blockUi}`} onKeyDown={onKeyDown} onFocus={() => getEnv().activeBlock !== blockId && setEnv({ activeBlock: blockId })}>
      {blockUi === "palette" && (setRest.length > 0 || palette) && (
        <div className="ym-chips">
          {setRest.map((f) => (
            <button key={f.name} className="chip" title={f.description} onClick={() => setPalette(f.name)}>
              <span>{f.title}</span> {display(obj[f.name])}
            </button>
          ))}
        </div>
      )}
      {found.error && <p className="ym-choices-error" role="alert">{found.error}</p>}
      <div className="ym-fields ym-main-fields">
        {main.map((f) => (
          <Field key={f.name} field={f} value={obj[f.name]} available={available} onChange={(v) => set(f.name, v)} onEscape={escapeMain} blockId={blockId} />
        ))}
        {!main.length && <p className="ym-empty">No main field: {hint ?? "nothing to set"}</p>}
      </div>
      {palette !== false && (
        <FieldPalette fields={rest} obj={obj} start={typeof palette === "string" ? palette : undefined}
          onSet={set} onClose={() => { setPalette(false); focusMain(blockId); }} />
      )}
      {blockUi === "drawer" && rest.length > 0 && (
        <div className={drawer ? "ym-drawer open" : "ym-drawer"}>
          <button className="ym-drawer-toggle" onClick={() => setDrawer(!drawer)} tabIndex={-1}>
            <span className="caret">{drawer ? "▾" : "▸"}</span> Details and layout
            {!drawer && setRest.length > 0 && <span className="ym-summary">{setRest.map((f) => `${f.title} ${display(obj[f.name])}`).join(" · ")}</span>}
            {hint}
          </button>
          {drawer && (
            <div ref={drawerRef} className="ym-drawer-body">
              {[["Details", details], ["Layout", layout]].map(([name, list]) =>
                (list as FieldSpec[]).length ? (
                  <div key={name as string} className="ym-group">
                    <h4>{name as string}</h4>
                    <div className="ym-fields">
                      {(list as FieldSpec[]).map((f) => (
                        <Field key={f.name} field={f} value={obj[f.name]} available={available} onChange={(v) => set(f.name, v)} blockId={blockId} />
                      ))}
                    </div>
                  </div>
                ) : null,
              )}
            </div>
          )}
        </div>
      )}
      {blockUi === "palette" && rest.length > 0 && palette === false && (
        <p className="ym-more-hint">{hint} {(() => {
          const unset = rest.filter((f) => !setRest.includes(f));
          return unset.length ? `${unset.length} ${setRest.length ? "other" : "more"} fields: ${unset.slice(0, 4).map((f) => f.name).join(", ")}${unset.length > 4 ? "…" : ""}` : "change a field";
        })()}</p>
      )}
      {blockUi === "inspector" && rest.length > 0 && (
        <p className="ym-more-hint">
          {setRest.length > 0 && <span className="ym-summary">{setRest.map((f) => `${f.title} ${display(obj[f.name])}`).join(" · ")}</span>}
          {hint} {setRest.length ? "edit" : `${rest.length} more fields`} in the Block panel
        </p>
      )}
    </div>
  );
}

/**
 * Fields matching what's typed, best first: a name or title that starts with
 * it, then one that contains it, then a match in the description.
 */
export function rankFields(fields: FieldSpec[], query: string): FieldSpec[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return fields;
  const score = (f: FieldSpec) => {
    const name = `${f.name} ${f.title}`.toLowerCase();
    if (!words.every((w) => `${name} ${f.description.toLowerCase()}`.includes(w))) return -1;
    if (words.every((w) => name.split(/[\s_]+/).some((part) => part.startsWith(w)))) return 3;
    if (words.every((w) => name.includes(w))) return 2;
    return 1;
  };
  return fields.map((f, i) => ({ f, i, s: score(f) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.f);
}

/**
 * B: type to find a field (name or description), Enter, type its value, Enter.
 * A choice field lists its options; a switch flips. Esc goes back a step.
 */
export function FieldPalette({ fields, obj, start, onSet, onClose }: {
  fields: FieldSpec[];
  obj: Obj;
  start?: string;
  onSet: (name: string, v: unknown) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [field, setField] = useState<FieldSpec | null>(() => fields.find((f) => f.name === start) ?? null);
  const [draft, setDraft] = useState(() => (field ? String(obj[field.name] ?? "") : ""));
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => input.current?.focus(), [field]);
  // Keep the highlighted field in view as the arrow keys move past the list's edge.
  useEffect(() => {
    listRef.current?.querySelector("li.on")?.scrollIntoView({ block: "nearest" });
  }, [index, query]);

  const matches = useMemo(() => rankFields(fields, query), [fields, query]);
  const options = field?.choices ? ["", ...field.choices.map((c) => c.label)] : field?.kind === "enum" ? ["", ...field.options!] : null;
  const pick = (f: FieldSpec) => {
    if (f.kind === "boolean") {
      onSet(f.name, !(obj[f.name] ?? f.default));
      return onClose();
    }
    setField(f);
    setDraft(obj[f.name] == null ? "" : String(obj[f.name]));
    setIndex(f.choices ? f.choices.findIndex((c) => sameChoice(c.value, obj[f.name])) + 1
      : f.kind === "enum" ? Math.max(0, f.options!.indexOf(String(obj[f.name] ?? "")) + 1) : 0);
  };
  const commit = (raw: string) => {
    const f = field!;
    const v = raw === "" ? undefined : f.kind === "number" && !raw.startsWith("$") && !isNaN(Number(raw)) ? Number(raw) : raw;
    onSet(f.name, v);
    onClose();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const list = options ?? (field ? null : matches);
    const PAGE = 5;
    if (list && list.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length);
    } else if (list && list.length && (e.key === "PageDown" || e.key === "PageUp")) {
      e.preventDefault();
      setIndex((i) => Math.min(list.length - 1, Math.max(0, i + (e.key === "PageDown" ? PAGE : -PAGE))));
    } else if (list && list.length && !field && (e.key === "Home" || e.key === "End") && e.ctrlKey) {
      e.preventDefault();
      setIndex(e.key === "Home" ? 0 : list.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!field) matches[index] && pick(matches[index]);
      else if (options && field.choices) { onSet(field.name, index === 0 ? undefined : field.choices[index - 1].value); onClose(); }
      else if (options) commit(options[index]);
      else commit(draft.trim());
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (field && !start) { setField(null); setIndex(0); } else onClose();
    }
  };
  return (
    <div className="ym-palette" role="dialog" aria-label="Set a field">
      {!field ? (
        <>
          <input ref={input} className="ym-palette-input" placeholder="Field: caption, width, theme…" value={query}
            onChange={(e) => { setQuery(e.target.value); setIndex(0); }} onKeyDown={onKeyDown} onBlur={(e) => !e.currentTarget.parentElement?.contains(e.relatedTarget as Node) && onClose()} />
          <ul ref={listRef}>
            {matches.map((f, i) => (
              <li key={f.name} className={i === index ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); pick(f); }}>
                <b>{f.title}</b> <code>{f.name}</code>
                {obj[f.name] != null && <span className="val">{display(obj[f.name])}</span>}
                <small>{f.description}</small>
              </li>
            ))}
            {!matches.length && <li className="none">No field matches</li>}
          </ul>
        </>
      ) : (
        <>
          <div className="ym-palette-field"><b>{field.title}</b> <code>{field.name}</code> <small>{field.description}</small></div>
          {options ? (
            <>
              <input ref={input} className="ym-palette-input" readOnly value={options[index] || "(default)"} onKeyDown={onKeyDown}
                onBlur={(e) => !e.currentTarget.parentElement?.contains(e.relatedTarget as Node) && onClose()} />
              <ul>
                {options.map((o, i) => (
                  <li key={o} className={i === index ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); commit(o); }}>{o || "(default)"}</li>
                ))}
              </ul>
            </>
          ) : (
            <input ref={input} className="ym-palette-input" value={draft} placeholder={field.default != null ? `${field.default} (default)` : "Value"}
              onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown}
              onBlur={(e) => !e.currentTarget.parentElement?.contains(e.relatedTarget as Node) && onClose()} />
          )}
          <p className="ym-palette-help"><kbd>Enter</kbd> set · <kbd>Esc</kbd> back · empty clears</p>
        </>
      )}
    </div>
  );
}
