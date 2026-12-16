/**
 * The slide strip: a deck's slides as thumbnails from the last render (Ctrl 7).
 * ↑ ↓ choose a slide and the editor scrolls to it; Enter puts the cursor in it;
 * Shift ↑ ↓ move it; Ctrl D duplicates it; Delete removes it, after asking. The same
 * are buttons on the slide under the mouse.
 */
import { useEffect, useRef, useState } from "react";

export interface StripSlide {
  title: string;
  /** Its page image from the last render, if there is one */
  thumb?: string;
  /** Frames whose content was shrunk to fit, from the last render */
  shrunk?: string[];
}

export interface StripActions {
  show(i: number): void;
  enter(i: number): void;
  move(i: number, dir: -1 | 1): void;
  duplicate(i: number): void;
  remove(i: number): void;
}

export function SlideStrip({ slides, current, focusRequest, actions }: {
  slides: StripSlide[];
  /** The slide the cursor is in */
  current: number | null;
  /** Bumped to move focus to the strip */
  focusRequest: number;
  actions: StripActions;
}) {
  const [at, setAt] = useState(current ?? 0);
  const [asking, setAsking] = useState<number | null>(null);
  const box = useRef<HTMLElement>(null);
  const focusItem = (i: number) => requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-slide="${i}"]`)?.focus());
  useEffect(() => { if (current != null && !box.current?.contains(document.activeElement)) setAt(current); }, [current]);
  useEffect(() => {
    if (!focusRequest) return;
    const i = Math.min(current ?? at, slides.length - 1);
    setAt(i);
    focusItem(i);
  }, [focusRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { box.current?.querySelector(`[data-slide="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);

  const go = (i: number) => {
    const n = Math.min(slides.length - 1, Math.max(0, i));
    setAt(n);
    focusItem(n);
    actions.show(n);
  };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (asking !== null) {
      if (e.key === "Enter" || e.key === "Delete") { e.preventDefault(); setAsking(null); actions.remove(i); go(Math.min(i, slides.length - 2)); }
      else if (e.key === "Escape") { e.preventDefault(); setAsking(null); }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.shiftKey && !mod) {
      e.preventDefault();
      const dir = e.key === "ArrowDown" ? 1 : -1;
      if (slides[i + dir]) { actions.move(i, dir); setAt(i + dir); focusItem(i + dir); }
    } else if (e.key === "ArrowDown" && !mod) { e.preventDefault(); go(i + 1); }
    else if (e.key === "ArrowUp" && !mod) { e.preventDefault(); go(i - 1); }
    else if (e.key === "Home") { e.preventDefault(); go(0); }
    else if (e.key === "End") { e.preventDefault(); go(slides.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); actions.enter(i); }
    else if (mod && e.code === "KeyD") { e.preventDefault(); e.stopPropagation(); actions.duplicate(i); go(i + 1); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); setAsking(i); }
  };
  return (
    <nav className="slide-strip" ref={box} aria-label="Slides (Ctrl 7)">
      <ol>
        {slides.map((s, i) => (
          <li key={i}>
            <button type="button" data-slide={i} tabIndex={i === at ? 0 : -1}
              className={`ss-item${i === current ? " current" : ""}${i === at ? " at" : ""}`}
              onFocus={() => setAt(i)} onClick={() => { setAt(i); actions.show(i); }} onDoubleClick={() => actions.enter(i)}
              onKeyDown={(e) => onKey(e, i)}
              title={`${s.title || "Untitled slide"}: ↑ ↓ choose, Enter edits, Shift ↑ ↓ moves, Ctrl D duplicates, Delete removes`}>
              <span className="ss-num">{i + 1}</span>
              {s.thumb ? <img src={s.thumb} alt="" draggable={false} /> : <span className="ss-blank">{s.title || "Untitled"}</span>}
              <span className="ss-title">{s.title || "Untitled"}</span>
              {!!s.shrunk?.length && <span className="ss-shrunk" title={`Shrunk to fit: ${s.shrunk.join(", ")}`}>shrunk</span>}
            </button>
            <span className="ss-tools">
              <button type="button" tabIndex={-1} disabled={i === 0} title="Move up (Shift ↑)"
                onClick={() => { actions.move(i, -1); setAt(i - 1); }}>↑</button>
              <button type="button" tabIndex={-1} disabled={i === slides.length - 1} title="Move down (Shift ↓)"
                onClick={() => { actions.move(i, 1); setAt(i + 1); }}>↓</button>
              <button type="button" tabIndex={-1} title="Duplicate (Ctrl D)" onClick={() => { actions.duplicate(i); go(i + 1); }}>⧉</button>
              <button type="button" tabIndex={-1} title="Delete… (Delete)" onClick={() => { setAt(i); focusItem(i); setAsking(i); }}>✕</button>
            </span>
            {asking === i && (
              <p className="ss-ask" role="alertdialog">Delete “{s.title || "Untitled"}”?
                <span>
                  <button type="button" onClick={() => { setAsking(null); actions.remove(i); go(Math.min(i, slides.length - 2)); }}>Delete <kbd>Enter</kbd></button>
                  <button type="button" onClick={() => { setAsking(null); focusItem(i); }}>Keep <kbd>Esc</kbd></button>
                </span>
              </p>
            )}
          </li>
        ))}
      </ol>
      {!slides.length && <p className="hint">No slides yet: each top-level heading is one.</p>}
    </nav>
  );
}

/** Presenting (F5): the rendered pages, full screen; arrows move, Esc stops. */
export function Presenter({ pages, start, onClose }: { pages: string[]; start: number; onClose: () => void }) {
  const [at, setAt] = useState(Math.min(Math.max(0, start), Math.max(0, pages.length - 1)));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    el?.focus();
    el?.requestFullscreen?.().catch(() => {});
    const onFull = () => { if (!document.fullscreenElement) onClose(); };
    document.addEventListener("fullscreenchange", onFull);
    return () => {
      document.removeEventListener("fullscreenchange", onFull);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: React.KeyboardEvent) => {
    const step = ({ ArrowRight: 1, ArrowDown: 1, PageDown: 1, " ": 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 } as Record<string, number>)[e.key];
    if (step) setAt((i) => Math.min(pages.length - 1, Math.max(0, i + step)));
    else if (e.key === "Home") setAt(0);
    else if (e.key === "End") setAt(pages.length - 1);
    else if (e.key === "Escape" || e.key === "F5") onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className="presenter" ref={box} tabIndex={-1} onKeyDown={onKey} onClick={() => setAt((i) => Math.min(pages.length - 1, i + 1))}
      role="dialog" aria-label={`Presenting: slide ${at + 1} of ${pages.length}`}>
      {pages.length ? <img src={pages[at]} alt={`Slide ${at + 1}`} /> : <p>Render the deck first: there are no pages to show.</p>}
      <span className="pr-count">{at + 1} / {pages.length}</span>
      <span className="pr-tools" onClick={(e) => e.stopPropagation()}>
        <button type="button" disabled={at === 0} onClick={() => setAt((i) => Math.max(0, i - 1))} title="Previous (←)">‹</button>
        <button type="button" disabled={at >= pages.length - 1} onClick={() => setAt((i) => Math.min(pages.length - 1, i + 1))} title="Next (→, or click the slide)">›</button>
        <button type="button" onClick={onClose} title="End (Esc)">✕</button>
      </span>
    </div>
  );
}
