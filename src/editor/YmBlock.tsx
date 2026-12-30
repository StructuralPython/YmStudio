/**
 * One editor block type for every ymprint block. Its props are the YAML key
 * (`_img`, `_hrule_red`) and the value as JSON; the schema says how to edit it.
 */
import { sameChoice } from "./blockui/choices";
import { useKeptText } from "./useKeptText";
import { createReactBlockSpec } from "@blocknote/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { parse, stringify } from "yaml";
import type { BlockSpec, FieldSpec } from "../core/schema";
import { TABLE_KEY } from "../core/yamlDoc";
import { getEnv, setEnv, useEnv } from "./store";
import { VarInput } from "./vars/VarInput";
import { DataGrid } from "./grid/DataGrid";
import { isRecords, type Row as GridRow } from "../core/grid";
import { resolvePath } from "../core/vars";
import type { VarInfo } from "../host/host";
import { CodeField } from "./code/CodeField";
import { asObject, ObjectBody } from "./blockui/ObjectBody";
import { OutputArea } from "./OutputArea";
import { leaveBlock } from "./blockui/focus";
import { IncludeBody } from "./blockui/IncludeBody";
import { FrameLine, SlideLine, TextStyleLine } from "./slides/SlideLines";
import { isFrameKey, isSlideKey } from "../core/slides";
import { CONDITIONAL_KEY } from "../core/yamlDoc";
import { ConditionalBody, editBlock } from "./blockui/Conditional";

const INCLUDE_KEY = /^_include(_.+)?$/;

export const ymBlock = createReactBlockSpec(
  {
    type: "ym",
    propSchema: { key: { default: "_info" }, value: { default: "null" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const value = safeParse(block.props.value);
      const set = (v: unknown) => editor.updateBlock(block, { props: { value: JSON.stringify(v ?? null) } });
      // A `_conditional` read as a card has its clauses as children (else it is a YAML card).
      const clauses = CONDITIONAL_KEY.test(block.props.key) && block.children.some((c: any) => c.type === "ymClause");
      const toThen = () => {
        const then = editor.getBlock(block.id)?.children.find((c: any) => c.type === "ymClause");
        if (then) editBlock(editor, then.id);
      };
      const setKey = (key: string) => editor.updateBlock(block, { props: { key } });
      return <YmCard blockKey={block.props.key} blockId={block.id} value={value} onChange={set} onKey={setKey} conditional={clauses ? toThen : undefined} />;
    },
  },
);

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Keys typed in a block's fields must not reach the editor (Enter would split
// the block, Backspace would delete it).
// App shortcuts (Ctrl S, Ctrl Enter) still pass.
const stop = {
  onKeyDown: (e: React.KeyboardEvent) => {
    if (!e.ctrlKey && !e.metaKey && e.key !== "Escape") e.stopPropagation();
  },
  onPaste: (e: React.ClipboardEvent) => e.stopPropagation(),
};

function YmCard({ blockKey, blockId, value, onChange, onKey, conditional }: {
  blockKey: string; blockId: string; value: unknown; onChange: (v: unknown) => void;
  /** Renames the block's key (a block made from a partial: its id) */ onKey?: (key: string) => void;
  /** A `_conditional` with its clauses: what Enter in the condition does (into Then) */ conditional?: () => void;
}) {
  const { schema, availableByBlock, blockError, outputsByBlock, hideOutputs } = useEnv();
  const available = availableByBlock.get(blockId);
  // A `_py` block's error is in its output area, under the code that raised it.
  const inOutput = !hideOutputs && !!outputsByBlock.get(blockId)?.outputs.some((o) => o.type === "error");
  const failed = blockError?.id === blockId && !inOutput ? blockError.message : null;
  if (blockKey === TABLE_KEY) return <RecordsCard rows={value} onChange={onChange} />;
  // In a deck, `_slide` and `_frame` are small controls, not YAML cards.
  if (isFrameKey(blockKey)) return <FrameLine blockKey={blockKey} blockId={blockId} value={value} onChange={onChange} />;
  if (isSlideKey(blockKey)) return <SlideLine blockKey={blockKey} blockId={blockId} value={value} onChange={onChange} />;
  // A one-word `_textstyle` switch is a line too.
  if (/^_textstyle(_.+)?$/.test(blockKey) && typeof value === "string" && !value.includes("\n")) {
    return <TextStyleLine blockKey={blockKey} value={value} onChange={onChange} />;
  }
  const hit = schema?.match(blockKey);
  const spec = hit ? schema!.byCode.get(hit.code) : undefined;
  if (conditional) {
    return (
      <div className={`ym-card ym-conditional${failed ? " ym-failed" : ""}`} contentEditable={false} data-ym-key={blockKey}>
        <div className="ym-head">
          <code className="ym-key">{blockKey}</code>
          <span className="ym-title">Conditional</span>
          <span className="ym-desc">Then if it holds, else Else.</span>
        </div>
        {failed && <pre className="ym-render-error" role="alert" title="From the last render">{failed}</pre>}
        <ConditionalBody blockId={blockId} value={value} onChange={onChange} onEnter={conditional} />
      </div>
    );
  }
  if (INCLUDE_KEY.test(blockKey)) {
    return (
      <div className={`ym-card ym-include${failed ? " ym-failed" : ""}`} contentEditable={false} data-ym-key={blockKey}>
        <div className="ym-head">
          <code className="ym-key">{blockKey}</code>
          <span className="ym-title">Include</span>
          <span className="ym-desc">A partial document, built here with these values.</span>
        </div>
        {failed && <pre className="ym-render-error" role="alert" title="From the last render">{failed}</pre>}
        <IncludeBody value={value} onChange={onChange} available={available} raw={<YamlField value={value} onChange={onChange} />} />
      </div>
    );
  }
  return (
    <div className={`ym-card ym-${hit?.code.slice(1) ?? "raw"}${failed ? " ym-failed" : ""}`} contentEditable={false} data-ym-key={blockKey}>
      <div className="ym-head">
        <code className="ym-key">{blockKey}</code>
        <span className="ym-title">{spec?.title ?? "YAML"}</span>
        {spec?.description && <span className="ym-desc">{spec.description}</span>}
        {spec?.partial && (
          <button type="button" className="ym-open-partial" title={`Open the partial this block is made from: ${spec.partial}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => window.dispatchEvent(new CustomEvent("ym:open", { detail: spec.partial }))}>Open partial</button>
        )}
      </div>
      {spec?.partial && hit && <PartialId code={hit.code} suffix={hit.suffix} onKey={onKey} />}
      {failed && <pre className="ym-render-error" role="alert" title="From the last render">{failed}</pre>}
      {spec ? <SpecBody blockId={blockId} spec={spec} value={value} onChange={onChange} available={available} /> : <YamlField value={value} onChange={onChange} />}
      {spec?.code === "_py" && <OutputArea blockId={blockId} value={value} />}
    </div>
  );
}

/**
 * A block made from a partial: its id, which names its results (`_beamcheck_b1` -> `b1.M_f`).
 * Without one, its results are dropped.
 */
function PartialId({ code, suffix, onKey }: { code: string; suffix: string; onKey?: (key: string) => void }) {
  const [id, setId] = useState(suffix.replace(/^_/, ""));
  useEffect(() => setId(suffix.replace(/^_/, "")), [suffix]);
  const valid = id === "" || /^[A-Za-z_]\w*$/.test(id);
  const commit = () => { if (valid && id !== suffix.replace(/^_/, "")) onKey?.(id ? `${code}_${id}` : code); };
  return (
    <Row label="Id" hint="Names the block's results: with id b1, they are b1.M_f and so on after the block. Without one, they are dropped.">
      <span className="ym-partial-id">
        <input value={id} placeholder="b1" spellCheck={false} aria-invalid={!valid} aria-label="Block id"
          onChange={(e) => setId(e.target.value.replace(/\s/g, ""))} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }} />
        <span className="ym-partial-note">{!valid ? "A name: letters, digits and _, not starting with a digit." : id ? <>Results: <code>{id}.<i>name</i></code></> : "No id: its results are dropped."}</span>
      </span>
    </Row>
  );
}

function SpecBody({ blockId, spec, value, onChange, available }: { blockId: string; spec: BlockSpec; value: unknown; onChange: (v: unknown) => void; available?: Set<string> }) {
  if (typeof value === "string" && value.startsWith("$") && spec.valueKind !== "text") {
    return <Row label="Value"><VarInput value={value} available={available} onChange={(v) => onChange(v)} /></Row>;
  }
  switch (spec.valueKind) {
    case "object": {
      const obj = asObject(spec, value);
      const source = String(obj.source ?? obj.src ?? "");
      const body = (
        <>
          {(spec.code === "_img" || spec.code === "_drawing") && <ImagePreview blockId={blockId} source={source} ratio={Number(obj.width_ratio ?? 1)} />}
          {spec.code === "_img" && !source && <ImageDropHint />}
          <ObjectBody blockId={blockId} spec={spec} value={value} onChange={onChange} available={available} />
        </>
      );
      if (spec.code !== "_img") return body;
      return <ImageTarget obj={obj} onChange={onChange}>{body}</ImageTarget>;
    }
    case "text":
      return (
        <div className="ym-main-fields" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); leaveBlock(blockId); } }}>
        <VarInput
          multiline
          available={available}
          className={spec.multiline ? "mono" : ""}
          rows={spec.multiline ? Math.max(3, String(value ?? "").split("\n").length) : 2}
          value={value == null ? "" : String(value)}
          placeholder={spec.description}
          onChange={(v) => onChange(v)}
        />
        </div>
      );
    case "number":
      return (
        <Row label="Value">
          <input {...stop} type="number" value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />
        </Row>
      );
    case "empty":
      return value == null ? <p className="ym-empty">No value needed.</p> : <YamlField value={value} onChange={onChange} />;
    default:
      return <YamlField value={value} onChange={onChange} />;
  }
}

function Row({ label, hint, wide, group, children }: { label: string; hint?: string; wide?: boolean; group?: boolean; children: ReactNode }) {
  // A <label> sends clicks to its first input, which a grid of many inputs doesn't want.
  const Tag = group ? "div" : "label";
  return (
    <Tag className={wide ? "ym-row wide" : "ym-row"} title={hint} {...(group ? { role: "group", "aria-label": label } : {})}>
      <span>{label}</span>
      {children}
    </Tag>
  );
}

/**
 * A field whose editor changes with its value: a code field becomes a variable input when
 * `$` is typed in it (and back when the `$var` is deleted). The old editor goes, and the
 * keyboard focus with it: the new one takes it, the caret at its end, so typing goes on.
 */
/** The field typed in last, and when: a field whose editor changes as you type is remounted, and takes the focus back. */
let typedIn = { key: "", at: 0 };

export function Field(props: Parameters<typeof FieldEditor>[0]) {
  const { field, value, blockId } = props;
  const mode = field.code && (value == null || typeof value === "string" || field.code === "yaml") && !(typeof value === "string" && value.startsWith("$"))
    ? "code" : "other";
  const key = `${blockId ?? ""}:${field.name}`;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost && typedIn.key === key && Date.now() - typedIn.at < 1000) {
      const el = box.current?.querySelector<HTMLElement>("input, textarea, .cm-content");
      if (el) {
        el.focus();
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  }, [mode, key]);
  const typed = () => (typedIn = { key, at: Date.now() });
  // Text that arrives without a key press (paste, IME, dictation) counts too: CodeMirror
  // cancels its beforeinput, so no input event follows.
  useLayoutEffect(() => {
    const el = box.current;
    el?.addEventListener("beforeinput", typed, true);
    return () => el?.removeEventListener("beforeinput", typed, true);
  });
  return (
    <div ref={box} className="ym-field-box" style={{ display: "contents" }} onKeyDownCapture={typed} onInputCapture={typed}>
      <FieldEditor {...props} />
    </div>
  );
}

/**
 * A field narrowed by the block's choices: a list of the values it may take now. A
 * value an earlier field has left out stays, marked, until another is picked; with
 * no choices yet, the list is off and says why.
 */
function ChoiceField({ field, label, placeholder, value, onChange }: {
  field: FieldSpec; label: string; placeholder: string; value: unknown; onChange: (v: unknown) => void;
}) {
  const list = field.choices!;
  const at = list.findIndex((c) => sameChoice(c.value, value));
  const set = value != null && value !== "";
  const stray = set && at < 0;
  const empty = !list.length;
  const note = stray
    ? empty ? `${String(value)} isn't available. ${field.choiceNote ?? "There's nothing to choose yet."}` : `${String(value)} isn't one of the choices now. Pick another.`
    : empty ? field.choiceNote ?? "Nothing to choose yet." : null;
  return (
    <Row label={label} hint={field.description}>
      <span className="ym-choice">
        <select {...stop} aria-label={field.title} disabled={empty && !stray} className={stray ? "stray" : undefined}
          value={stray ? "stray" : at < 0 ? "" : String(at)}
          onChange={(e) => { const v = e.target.value; if (v === "") onChange(undefined); else if (v !== "stray") onChange(list[Number(v)].value); }}>
          <option value="">{empty ? "—" : placeholder ? `${placeholder} (default)` : "—"}</option>
          {stray && <option value="stray">{String(value)} (not a choice)</option>}
          {list.map((c, i) => <option key={i} value={String(i)}>{c.label}</option>)}
        </select>
        {note && <span className={stray ? "ym-choice-note bad" : "ym-choice-note"}>{note}</span>}
      </span>
    </Row>
  );
}

function FieldEditor({ field, value, onChange, available, onEscape, blockId }: {
  field: FieldSpec;
  value: unknown;
  onChange: (v: unknown) => void;
  available?: Set<string>;
  /** Esc in a code field (other fields' Esc bubbles to the card) */
  onEscape?: () => void;
  /** The block it belongs to: Python completions read the document's Python before it */
  blockId?: string;
}) {
  const label = field.title + (field.required ? " *" : "");
  const placeholder = field.default != null ? String(field.default) : "";
  if (field.choices && !(typeof value === "string" && value.startsWith("$"))) {
    return <ChoiceField field={field} label={label} placeholder={placeholder} value={value} onChange={onChange} />;
  }
  if (field.code && (value == null || typeof value === "string" || field.code === "yaml") && !(typeof value === "string" && value.startsWith("$"))) {
    return (
      <Row label={label} hint={field.description} wide group>
        <CodeField value={value} language={field.code} onChange={onChange} onEscape={onEscape} label={field.title} schema={field.codeSchema} blockId={blockId}
          placeholder={field.code === "python" ? "Python: Tab indents, Esc leaves the block" : "YAML: Tab indents, Esc leaves the block"} />
      </Row>
    );
  }
  switch (field.kind) {
    case "boolean":
      return (
        <Row label={label} hint={field.description}>
          <input {...stop} type="checkbox" checked={Boolean(value ?? field.default)} onChange={(e) => onChange(e.target.checked)} />
        </Row>
      );
    case "enum":
      return (
        <Row label={label} hint={field.description}>
          <select {...stop} value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value || undefined)}>
            <option value="">{placeholder ? `${placeholder} (default)` : "—"}</option>
            {field.options!.map((o) => <option key={o}>{o}</option>)}
          </select>
        </Row>
      );
    case "number":
      // A number, or a `$var` that holds one: typing `$` switches to the variable input.
      return (
        <Row label={label} hint={field.description}>
          <NumberInput available={available} placeholder={placeholder} value={value} onChange={onChange} />
        </Row>
      );
    case "longtext":
    case "text":
      return (
        <Row label={label} hint={field.description} wide={field.kind === "longtext" && typeof value === "string" && value.includes("\n")}>
          {field.kind === "longtext" && typeof value === "string" && value.includes("\n") ? (
            <textarea {...stop} className="mono" rows={4} value={value} onChange={(e) => onChange(e.target.value)} />
          ) : (
            <VarInput available={available} placeholder={placeholder || field.description} value={value == null ? "" : String(value)} onChange={(v) => onChange(v)} />
          )}
        </Row>
      );
    case "records":
      return (
        <Row label={label} hint={field.description} wide group>
          <RecordsField value={value} onChange={onChange} available={available} />
        </Row>
      );
    default:
      // A `$var` where a structure could go: completed like any variable.
      if (typeof value === "string" && value.startsWith("$")) {
        return (
          <Row label={label} hint={field.description}>
            <VarInput available={available} value={value} onChange={(v) => onChange(v)} />
          </Row>
        );
      }
      return (
        <Row label={label} hint={field.description}>
          <YamlField value={value} onChange={onChange} />
        </Row>
      );
  }
}

/** A value with no form: edited as YAML, applied when it parses. */
function YamlField({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(() => (value == null ? "" : stringify(value).trimEnd()));
  const [error, setError] = useState("");
  return (
    <div className="ym-yaml">
      <textarea {...stop} className="mono" rows={Math.max(2, text.split("\n").length)} value={text}
        onChange={(e) => {
          setText(e.target.value);
          try {
            onChange(e.target.value.trim() ? parse(e.target.value) : null);
            setError("");
          } catch (err: any) {
            setError(String(err.message).split("\n")[0]);
          }
        }} />
      {error && <p className="ym-error">{error}</p>}
    </div>
  );
}

/**
 * An `_img` card that takes an image pasted or dropped anywhere on it (its
 * fields included): the image is saved next to the document, in `_graphics/`,
 * and becomes the block's source.
 */
function ImageTarget({ obj, onChange, children }: { obj: Record<string, unknown>; onChange: (v: unknown) => void; children: ReactNode }) {
  const [error, setError] = useState("");
  const take = (files: File[]) => {
    const { host, docPath } = getEnv();
    if (!host || !docPath) return;
    const file = files[0];
    setError("");
    host.saveImage(docPath, file, file.name && file.name !== "image.png" ? file.name : undefined)
      .then(({ source }) => {
        const { src: _old, ...rest } = obj;
        onChange({ ...rest, source });
        setEnv({ assetsVersion: getEnv().assetsVersion + 1 });
      })
      .catch((e) => setError(`Couldn't save the image: ${e?.message ?? e}`));
  };
  const grab = (e: React.ClipboardEvent | React.DragEvent, data: DataTransfer | null) => {
    const files = imagesIn(data);
    if (!files.length) return; // text: the field under it takes it
    e.preventDefault();
    e.stopPropagation();
    take(files);
  };
  return (
    <div
      className="ym-img-target"
      onPasteCapture={(e) => grab(e, e.clipboardData)}
      onDragOverCapture={(e) => { if (hasImage(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); } }}
      onDropCapture={(e) => grab(e, e.dataTransfer)}
    >
      {error && <p className="ym-error">{error}</p>}
      {children}
    </div>
  );
}

/** The image files in a paste or drop. */
function imagesIn(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter((f) => f.type.startsWith("image/"));
}

/** Whether a drag carries an image file (its files can't be read until the drop). */
function hasImage(data: DataTransfer | null): boolean {
  return Array.from(data?.items ?? []).some((i) => i.kind === "file" && i.type.startsWith("image/"));
}

/** Shown on an `_img` with no source yet: where its picture can come from. Focus it to paste. */
function ImageDropHint() {
  return (
    <div className="ym-img-drop" tabIndex={0} title="Click here, then paste an image (Ctrl V)">
      Paste an image here (Ctrl V) or drop one, or type its path in Source.
    </div>
  );
}

function ImagePreview({ blockId, source, ratio }: { blockId: string; source: string; ratio: number }) {
  const { host, docPath, assetsVersion, editDrawing } = useEnv();
  const [failed, setFailed] = useState("");
  if (!source || !host || !docPath) return null;
  const url = host.assetUrl(docPath, source) + `&v=${assetsVersion}`;
  return (
    <div className="ym-img">
      {failed === url ? (
        <p className="ym-error">Can't load {source}</p>
      ) : (
        <img src={url} alt={source} style={{ width: `${Math.min(1, Math.max(0.1, ratio || 1)) * 100}%` }} onError={() => setFailed(url)} />
      )}
      {/\.svg$/i.test(source) && editDrawing && (
        <button className="ym-edit-drawing" onClick={() => editDrawing(blockId, source)} title="Open it in the drawing editor">
          Edit drawing
        </button>
      )}
    </div>
  );
}

/**
 * Records under a heading, which ymprint renders as a table: edited as a grid.
 * A cell that held a number stays a number while what's typed reads as one.
 */
function RecordsCard({ rows, onChange }: { rows: unknown; onChange: (v: unknown) => void }) {
  const list = isRecords(rows) ? rows : [];
  return (
    <div className="ym-card ym-records" contentEditable={false}>
      <div className="ym-head">
        <span className="ym-title">Table</span>
        <span className="ym-desc">Records with the same fields, which ymprint lays out as a table.</span>
      </div>
      <DataGrid rows={list} minRows={2} onChange={onChange} />
    </div>
  );
}

/** Rows from an inspected value when it is a list of flat mappings, for a preview. */
function rowsOf(v: VarInfo | undefined): GridRow[] | null {
  const items = v?.children;
  if (!items?.length || items[0].step !== "index") return null;
  const rows = items.map((it) => Object.fromEntries((it.children ?? []).map((c) => [c.name, c.json ?? c.repr])));
  return isRecords(rows) ? (rows as GridRow[]) : null;
}

/**
 * Data for a table: rows typed in a grid, or a `$var` (from _vars, _data or a
 * _py block) whose rows are previewed from the last inspection and can be
 * copied into the document to edit.
 */
function RecordsField({ value, onChange, available }: { value: unknown; onChange: (v: unknown) => void; available?: Set<string> }) {
  const { vars } = useEnv();
  if (typeof value === "string") {
    const info = vars && value.startsWith("$") ? resolvePath(vars.vars, value) : undefined;
    const preview = rowsOf(info);
    return (
      <div className="ym-records-field">
        <div className="ym-rf-var">
          <VarInput value={value} available={available} placeholder="$members" onChange={(v) => onChange(v)} />
          <button className="ym-link" onClick={() => onChange(preview ?? [])}
            title={preview ? "Replace the variable with a copy of its rows" : "Type the rows instead"}>
            {preview ? "Copy rows into the document" : "Type rows instead"}
          </button>
        </div>
        {preview && <DataGrid rows={preview} readOnly onChange={() => {}} />}
      </div>
    );
  }
  const rows = isRecords(value) ? value : [];
  return (
    <div className="ym-records-field">
      <DataGrid rows={rows} onChange={(r) => onChange(r)} />
      <button className="ym-link" onClick={() => onChange("$")}>Use a variable instead</button>
    </div>
  );
}

/** A typed number: "12" and "1.5" are numbers, `$var` and anything else text. */
export const readNumber = (v: string): unknown => (v.trim() === "" ? undefined : v.trim().startsWith("$") || isNaN(Number(v)) ? v : Number(v));

/** A number field: its text kept as typed, so "1." stays while you type 1.5. */
function NumberInput({ value, onChange, available, placeholder }: { value: unknown; onChange: (v: unknown) => void; available?: Set<string>; placeholder?: string }) {
  const [text, setText] = useKeptText(value, readNumber);
  return <VarInput available={available} placeholder={placeholder} value={text} onChange={(v) => { setText(v); onChange(readNumber(v)); }} />;
}
