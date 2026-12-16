/**
 * `_slide` and `_frame` as small controls: a slide's layout (with its picture),
 * and the frame a `_frame` line starts. What they write is the YAML an author
 * would: `_slide: two-column`, `_frame: right`.
 */
import { BUILTIN_LAYOUTS, contentFrames, slideLayout } from "../../core/slides";
import { useEnv } from "../store";
import { laneOf, layoutSvg } from "./lanes";

// Keys typed in the controls stay out of the editor (Enter would split the block).
const stop = {
  onKeyDown: (e: React.KeyboardEvent) => {
    if (!e.ctrlKey && !e.metaKey && e.key !== "Escape") e.stopPropagation();
  },
};

export function FrameLine({ blockKey, blockId, value, onChange }: { blockKey: string; blockId: string; value: unknown; onChange: (v: unknown) => void }) {
  const { deck } = useEnv();
  const layout = deck?.layoutOf.get(blockId) ?? "default";
  const frames = deck?.layouts[layout] ?? BUILTIN_LAYOUTS.default;
  const name = typeof value === "string" ? value : "";
  const names = frames.map((f) => f.name);
  const known = names.includes(name);
  return (
    <div className={`ym-card ym-frame-line lane-ink-${laneOf(frames, name)}${known ? "" : " ym-failed"}`} contentEditable={false} data-ym-key={blockKey}
      title="What follows goes to this frame. Ctrl ] and Ctrl [ send a block to the next or previous frame, and write these lines.">
      <span className="fl-label">Frame</span>
      <select {...stop} aria-label="Frame" value={name} onChange={(e) => onChange(e.target.value)}>
        {!known && <option value={name}>{name || "—"} (not in {layout})</option>}
        {names.map((n) => <option key={n} value={n}>{n}{n === contentFrames(frames)[0] ? " (first)" : ""}</option>)}
      </select>
      <span className="fl-of">of {layout}</span>
    </div>
  );
}

export function SlideLine({ blockKey, blockId, value, onChange }: { blockKey: string; blockId: string; value: unknown; onChange: (v: unknown) => void }) {
  const { deck } = useEnv();
  const layouts = deck?.layouts ?? BUILTIN_LAYOUTS;
  const layout = slideLayout(value);
  const frames = layouts[layout];
  const settings = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  const template = settings?.template;
  return (
    <div className={`ym-card ym-slide-line${frames ? "" : " ym-failed"}`} contentEditable={false} data-ym-key={blockKey}>
      <span className="fl-label">Layout</span>
      {frames && <span className="sl-map" dangerouslySetInnerHTML={{ __html: layoutSvg(frames, null, 52, 30) }} />}
      <select {...stop} aria-label="Layout" value={layout}
        onChange={(e) => window.dispatchEvent(new CustomEvent("ym:set-layout", { detail: { blockId, layout: e.target.value } }))}>
        {!frames && <option value={layout}>{layout} (no such layout)</option>}
        {Object.keys(layouts).map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
      <button type="button" className="ym-link" onClick={() => window.dispatchEvent(new CustomEvent("ym:layout-picker", { detail: blockId }))}
        title="See the layouts as pictures (Ctrl Shift L)">Pick…</button>
      {template != null && (
        <label className="sl-template">Template
          <input {...stop} value={String(template)} onChange={(e) => onChange({ ...settings, template: e.target.value })} />
        </label>
      )}
    </div>
  );
}
