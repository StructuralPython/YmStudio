/**
 * The drawing editor (ymdraw, a separate app) over the document, in an
 * <iframe>. YmStudio reads and writes the SVG file; ymdraw draws.
 * The messages are described in ymdraw's src/host.ts.
 */
import { useEffect, useRef, useState } from "react";
import type { Host, PageBox } from "../host/host";

/**
 * The messages this YmStudio speaks with ymdraw (as host-node/apps.ts's HOST_PROTOCOLS).
 * The drawing editor is a bundled app (host.apps()): one speaking another protocol isn't opened.
 */
export const YMDRAW_PROTOCOL = "ymdraw/1";

export interface DrawingTarget {
  /** The drawing's file (relative to the document), or null for a new drawing. */
  source: string | null;
  /** The _img block showing it; for a new drawing, the block to put it after. */
  blockId: string | null;
}

export function DrawingEditor({ url, host, docPath, target, page, onSaved, onClose }: {
  /** Where ymdraw is served (its BundledApp's url). */
  url: string;
  host: Host;
  docPath: string;
  target: DrawingTarget;
  /** The document's page (its last render's): ymdraw shows it and keeps the drawing within its content box. */
  page: PageBox | null;
  /** After each save: the file's source (new for a new drawing's first save). */
  onSaved: (source: string, first: boolean) => void;
  onClose: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const source = useRef(target.source);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const origin = new URL(url, location.href).origin;
  const pageRef = useRef(page);
  pageRef.current = page;
  const opened = useRef(false);

  const close = () => {
    if (dirtyRef.current && !confirm("Close the drawing without saving its changes?")) return;
    onClose();
  };

  useEffect(() => {
    const post = (m: unknown) => frame.current?.contentWindow?.postMessage(m, origin);
    const listener = async (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== origin) return;
      const m = e.data ?? {};
      try {
        if (m.type === "ymdraw:ready") {
          const svg = source.current ? await host.readDrawing(docPath, source.current) : null;
          const name = (source.current ?? "drawing").replace(/^.*\//, "").replace(/\.svg$/i, "");
          // "underlay": this YmStudio answers ymdraw's requests for PDFs to draw over.
          post({ type: "ymdraw:open", name, svg, page: pageRef.current, features: ["underlay"] });
          opened.current = true;
        } else if (m.type === "ymdraw:save" && typeof m.svg === "string") {
          const first = source.current === null;
          const saved = await host.saveDrawing(docPath, m.svg, source.current ?? undefined);
          source.current = saved.source;
          setError("");
          onSaved(saved.source, first);
        } else if (m.type === "ymdraw:request" && typeof m.id === "number" && typeof m.what === "string") {
          const { type: _t, id, what, ...args } = m;
          host.drawingRequest(docPath, source.current, what, args).then(
            (result) => post({ type: "ymdraw:reply", id, ok: true, result }),
            (err: any) => post({ type: "ymdraw:reply", id, ok: false, error: String(err?.message ?? err) }),
          );
        } else if (m.type === "ymdraw:dirty") {
          setDirty(!!m.dirty);
        } else if (m.type === "ymdraw:close") {
          close();
        }
      } catch (err: any) {
        setError(String(err?.message ?? err));
      }
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // A later render may change the page (the document's _doc was edited): ymdraw follows.
  const pageKey = JSON.stringify(page);
  useEffect(() => {
    if (opened.current) frame.current?.contentWindow?.postMessage({ type: "ymdraw:page", page }, origin);
  }, [pageKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && document.activeElement !== frame.current) close(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="drawing-overlay" role="dialog" aria-label="Drawing editor">
      <div className="drawing-head">
        <span className="drawing-title">{source.current ?? "New drawing"}</span>
        <span className={dirty ? "dot on" : "dot"} title={dirty ? "Unsaved changes" : "Saved"} />
        {error && <span className="drawing-error">{error}</span>}
        <button onClick={close} title="Close the drawing (Esc)">Close</button>
      </div>
      <iframe ref={frame} src={url} title="Drawing editor" />
    </div>
  );
}
