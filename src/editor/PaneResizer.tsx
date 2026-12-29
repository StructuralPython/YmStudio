/**
 * The dividers between the panes: drag one to make the pane beside it wider or
 * narrower, double-click it for the pane's own width again. With the keyboard,
 * ← → move it (Shift for bigger steps) and Home puts it back.
 *
 * Widths are kept between launches (localStorage), as px; the page takes the rest.
 */
import { useCallback, useState, type KeyboardEvent, type PointerEvent } from "react";

export interface PaneWidths {
  /** The folder pane's width, or null for its own (250px) */
  project: number | null;
  /** The side pane's width, or null for its share of the window */
  side: number | null;
}

const KEY = "ym.paneWidths";
export const PAGE_MIN = 360;
export const LIMITS = { project: [160, 560], side: [280, 1600] } as const;

const clamp = (n: number, lo: number, hi: number) => Math.round(Math.min(Math.max(n, lo), Math.max(lo, hi)));

export function usePaneWidths(): [PaneWidths, (w: PaneWidths) => void] {
  const [widths, setWidths] = useState<PaneWidths>(() => {
    try {
      const w = JSON.parse(localStorage.getItem(KEY) ?? "{}");
      return { project: typeof w.project === "number" ? w.project : null, side: typeof w.side === "number" ? w.side : null };
    } catch {
      return { project: null, side: null };
    }
  });
  const set = useCallback((w: PaneWidths) => {
    setWidths(w);
    try { localStorage.setItem(KEY, JSON.stringify(w)); } catch { /* not kept */ }
  }, []);
  return [widths, set];
}

/**
 * The width a pane gets for the divider at 'x' (px from the window's left), in a
 * row from 'left' to 'right', leaving the page at least PAGE_MIN.
 */
export function widthAt(pane: "project" | "side", x: number, row: { left: number; right: number }, other: number): number {
  return fitWidth(pane, pane === "project" ? x - row.left : row.right - x, row.right - row.left, other);
}

/** 'w' within the pane's limits, in a row 'rowWidth' wide where the other pane takes 'other'. */
export function fitWidth(pane: "project" | "side", w: number, rowWidth: number, other: number): number {
  const [lo, hi] = LIMITS[pane];
  return clamp(w, lo, Math.min(hi, rowWidth - other - PAGE_MIN));
}

export function PaneResizer({ pane, label, width, onWidth, onDrag }: {
  pane: "project" | "side";
  label: string;
  /** The pane's width now (px), from its element */
  width: () => number;
  /** A new width, or null for the pane's own */
  onWidth: (w: number | null) => void;
  /** The divider dragged to 'x' (px from the window's left) */
  onDrag: (x: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging) onDrag(e.clientX);
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    // → widens the folder pane (on the left) and narrows the side pane (on the right).
    const sign = pane === "project" ? 1 : -1;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      onWidth(width() + sign * (e.key === "ArrowRight" ? step : -step));
    } else if (e.key === "Home") {
      e.preventDefault();
      onWidth(null);
    }
  };
  return (
    <div
      className={`pane-resizer pane-resizer-${pane}${dragging ? " dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width())}
      tabIndex={0}
      title={`${label}: drag to resize, double-click for the usual width`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={onKeyDown}
    />
  );
}
