/**
 * What a `{{ … }}` in prose evaluates to, shown when the pointer rests on it:
 * the text ymprint rendered for that very occurrence at the last inspection,
 * then the variables it reads. Undefined names and errors are called out, with
 * a note when a name only exists further down the document.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { evaluationFor, lineText, normExpr, pathsIn, resolvePath, templateAt, type TemplateSite } from "../../core/vars";
import type { TemplateEval, VarInfo } from "../../host/host";
import { getEnv, useEnv } from "../store";
import type { VarReport } from "../../host/host";

interface Item {
  path: string;
  info?: VarInfo;
  /** Defined somewhere, but not yet at this block */
  later?: boolean;
}

interface Shown {
  x: number;
  y: number;
  expr: string;
  items: Item[];
  /** How ymprint evaluated this occurrence; undefined when the last run didn't reach it */
  result?: TemplateEval;
  /** The template's text range, so moving within it doesn't re-render */
  key: string;
}

/** The character offset of a point within 'root's text, or null. */
function offsetAt(root: Element, x: number, y: number): number | null {
  const doc = document as any;
  let node: Node | null = null;
  let off = 0;
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) { node = pos.offsetNode; off = pos.offset; }
  } else if (doc.caretRangeFromPoint) {
    const r = doc.caretRangeFromPoint(x, y);
    if (r) { node = r.startContainer; off = r.startOffset; }
  }
  if (!node || !root.contains(node)) return null;
  const r = document.createRange();
  r.setStart(root, 0);
  r.setEnd(node, off);
  return r.toString().length;
}

/** The client rectangle of characters [start, end) of 'root's text. */
function rectOf(root: Element, start: number, end: number): DOMRect | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let pos = 0;
  let began = false;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.textContent!.length;
    if (!began && start <= pos + len) { range.setStart(n, start - pos); began = true; }
    if (began && end <= pos + len) { range.setEnd(n, end - pos); return range.getBoundingClientRect(); }
    pos += len;
  }
  return null;
}

/** Where this `{{ }}` sits: its line's text, its place in the line, and its order in the document. */
function siteOf(target: Element, start: number, expr: string): TemplateSite {
  const key = normExpr(expr);
  const own = lineText(target.textContent ?? "");
  let nth = 0;
  let dup = 0;
  let pos = 0;
  for (const el of document.querySelectorAll(".page .bn-inline-content")) {
    const text = el.textContent ?? "";
    const RE = /\{\{([\s\S]*?)\}\}/g;
    if (el === target) {
      for (let m, i = 0; (m = RE.exec(text)); i++) {
        if (m.index === start) { pos = i; break; }
        if (normExpr(m[1]) === key) nth++;
      }
      break;
    }
    if (lineText(text) === own) dup++;
    for (let m; (m = RE.exec(text)); ) if (normExpr(m[1]) === key) nth++;
  }
  return { text: own, pos, dup, nth };
}

/** Where a path's top-level name came from: " · from _hc", or nothing when it isn't known. */
function sourceLabel(path: string): string {
  const root = getEnv().vars?.vars.find((v) => v.name === path.split(/[.[]/)[0]);
  const src = root?.source;
  return src && src !== "runtime" ? ` · from ${src}` : "";
}

/** The tooltip for template 't' in 'inline', from 'report'. */
function tooltipFor(inline: Element, t: { start: number; end: number; expr: string }, blockId: string | null, key: string,
  report: VarReport, here: Set<string> | null): Shown | null {
  const rect = rectOf(inline, t.start, t.end);
  if (!rect) return null;
  const items = pathsIn(t.expr).map((path): Item => {
    const info = resolvePath(report.vars, path);
    const name = path.split(/[.[]/)[0];
    return { path, info, later: !!info && !!here && !here.has(name) };
  });
  const result = evaluationFor(report, t.expr, siteOf(inline, t.start, t.expr));
  return { x: rect.left, y: rect.bottom + 6, expr: t.expr, items, key, result };
}

export function VarHover({ container, namesAt }: { container: RefObject<HTMLElement | null>; namesAt: (blockId: string | null) => Set<string> | null }) {
  const [shown, setShown] = useState<Shown | null>(null);
  // The template under the pointer, so a run that ends while it's shown updates it.
  const hovered = useRef<{ inline: Element; t: { start: number; end: number; expr: string }; blockId: string | null; key: string } | null>(null);
  const { vars } = useEnv();
  useEffect(() => {
    const h = hovered.current;
    if (!h || !vars || !h.inline.isConnected) return;
    setShown((now) => (now && now.key === h.key ? tooltipFor(h.inline, h.t, h.blockId, h.key, vars, namesAt(h.blockId)) : now));
  }, [vars, namesAt]);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastKey = "";
    const hide = () => { clearTimeout(timer); lastKey = ""; hovered.current = null; setShown(null); };
    const move = (e: MouseEvent) => {
      const report = getEnv().vars;
      const inline = (e.target as Element).closest?.(".bn-inline-content");
      if (!report || !inline) return hide();
      const off = offsetAt(inline, e.clientX, e.clientY);
      const text = inline.textContent ?? "";
      const t = off === null ? null : templateAt(text, off);
      if (!t) return hide();
      const blockId = inline.closest("[data-id]")?.getAttribute("data-id") ?? null;
      const key = `${blockId}:${t.start}:${text.length}`;
      if (key === lastKey) return;
      lastKey = key;
      clearTimeout(timer);
      // A short rest, so sweeping across a paragraph doesn't flicker tooltips.
      timer = setTimeout(() => {
        hovered.current = { inline, t, blockId, key };
        setShown(tooltipFor(inline, t, blockId, key, getEnv().vars ?? report, namesAt(blockId)));
      }, 250);
    };
    el.addEventListener("mousemove", move);
    el.addEventListener("mouseleave", hide);
    window.addEventListener("keydown", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("mousemove", move);
      el.removeEventListener("mouseleave", hide);
      window.removeEventListener("keydown", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, [container, namesAt]);

  if (!shown) return null;
  const { result, items } = shown;
  const bare = items.length === 1 && items[0].path === normExpr(shown.expr);
  const later = items.filter((it) => it.later);
  return (
    <div className="var-hover" role="tooltip" style={{ left: Math.min(shown.x, innerWidth - 380), top: shown.y }}>
      <div className="vh-expr"><code>{`{{ ${normExpr(shown.expr)} }}`}</code></div>
      {result?.error ? (
        <div className="vh-warn">Can't be evaluated: {result.error}</div>
      ) : result?.undefined ? (
        <div className="vh-warn">
          Undefined here ({result.undefined}), so the PDF prints it as written.
          {later.map((it) => <div key={it.path}><code>{it.path}</code> is made further down by {it.info!.source}.</div>)}
        </div>
      ) : result ? (
        <div className="vh-result">{result.output === "" ? <span className="vh-note">(empty)</span> : result.output}</div>
      ) : (
        <div className="vh-note">Not evaluated yet: the document re-runs a moment after you stop typing.</div>
      )}
      {(!bare || !result || result.undefined || result.error) && items.length > 0 && (
        <div className="vh-vars">
          {items.map((it) => (
            <div key={it.path} className="vh-row">
              <code className="vh-name">{it.path}</code>
              {it.info ? (
                <span className="vh-val">{it.info.length !== undefined && it.info.json === undefined ? `${it.info.type} (${it.info.length})` : it.info.repr}</span>
              ) : (
                <span className="vh-miss">not defined when the document last ran</span>
              )}
            </div>
          ))}
        </div>
      )}
      {bare && result && !result.undefined && !result.error && items[0].info && (
        <div className="vh-meta">{items[0].info.type}{sourceLabel(items[0].path)}</div>
      )}
    </div>
  );
}
