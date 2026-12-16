/**
 * The layout picker (Ctrl Shift L): the deck's layouts as pictures. Arrow keys
 * move through them and the slide's lanes show the change before it's made;
 * Enter applies it, Esc leaves the slide as it was. Type to filter by name.
 * Layouts the deck already uses come first.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Layouts } from "../../core/slides";
import { layoutSvg } from "./lanes";

export function LayoutPicker({ layouts, current, used, onPreview, onPick, onClose }: {
  layouts: Layouts;
  current: string;
  /** Layouts used in the deck, most used first */
  used: string[];
  onPreview: (layout: string | null) => void;
  onPick: (layout: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const names = useMemo(() => {
    const all = Object.keys(layouts);
    const ordered = [...used.filter((n) => all.includes(n)), ...all.filter((n) => !used.includes(n))];
    const q = query.trim().toLowerCase();
    return q ? ordered.filter((n) => n.toLowerCase().includes(q)) : ordered;
  }, [layouts, used, query]);
  const [at, setAt] = useState(() => Math.max(0, names.indexOf(current)));
  const input = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { setAt((i) => Math.min(i, Math.max(0, names.length - 1))); }, [names]);
  const chosen = names[at];
  useEffect(() => {
    onPreview(chosen && chosen !== current ? chosen : null);
    grid.current?.querySelector(".lp-item.on")?.scrollIntoView({ block: "nearest" });
  }, [chosen]); // eslint-disable-line react-hooks/exhaustive-deps

  const perRow = () => {
    const items = grid.current?.querySelectorAll<HTMLElement>(".lp-item");
    if (!items || items.length < 2) return 1;
    const top = items[0].offsetTop;
    let n = 0;
    for (const it of items) { if (it.offsetTop !== top) break; n++; }
    return Math.max(1, n);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: perRow(), ArrowUp: -perRow() }[e.key];
    if (step) {
      e.preventDefault();
      setAt((i) => Math.min(names.length - 1, Math.max(0, i + step)));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (chosen) onPick(chosen);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };
  return (
    <div className="quick-backdrop" onMouseDown={onClose}>
      <div className="layout-picker" role="dialog" aria-label="Slide layout" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false}
          placeholder="Type to filter layouts; arrows choose, Enter applies, Esc keeps this one" aria-label="Filter layouts" />
        <div className="lp-grid" ref={grid} role="listbox" aria-label="Layouts">
          {names.map((n, i) => (
            <button key={n} type="button" role="option" aria-selected={i === at} className={`lp-item${i === at ? " on" : ""}${n === current ? " current" : ""}`}
              onMouseEnter={() => setAt(i)} onClick={() => onPick(n)}>
              <span className="lp-map" dangerouslySetInnerHTML={{ __html: layoutSvg(layouts[n], null, 120, 68) }} />
              <span className="lp-name">{n}{n === current ? " · now" : ""}</span>
              <span className="lp-frames">{layouts[n].map((f) => f.name).join(", ")}</span>
            </button>
          ))}
          {!names.length && <p className="hint">No layout matches.</p>}
        </div>
      </div>
    </div>
  );
}
