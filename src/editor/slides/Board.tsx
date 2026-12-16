/**
 * Board view (Ctrl Shift B): the current slide as a slide, its frames drawn to
 * scale, each holding its own blocks, still editable. What is typed in a frame
 * lands in that frame: the slide's content is written back with the `_frame`
 * lines it needs. F6 and Shift F6 go from frame to frame; Esc or Ctrl Shift B
 * goes back to the list.
 *
 * The board shows where content goes, not how ymprint will fit it: a frame that
 * overflows here scrolls, and the PDF shrinks it (or not) by its overflow setting.
 */
import { BlockNoteView } from "@blocknote/mantine";
import { useCreateBlockNote } from "@blocknote/react";
import { useEffect, useRef } from "react";
import type { LayoutFrame } from "../../core/slides";
import { schema } from "../editorSchema";
import { markdownMarks } from "../markdownMarks";
import { laneOf } from "./lanes";

export interface BoardFrame {
  frame: LayoutFrame;
  /** Box on the page, as fractions of the page: from the last render, else the layout's */
  box: [number, number, number, number];
  /** The frame's blocks, as the main editor has them */
  blocks: any[];
}

export function Board({ title, layout, aspect, frames, onChange, onClose }: {
  title: string;
  layout: string;
  /** Page width / height */
  aspect: number;
  frames: BoardFrame[];
  /** A frame's content changed: every frame's blocks, by frame name */
  onChange: (byFrame: Map<string, any[]>) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const current = useRef(new Map(frames.map((f) => [f.frame.name, f.blocks])));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const changed = (name: string, blocks: any[]) => {
    current.current.set(name, blocks);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onChange(new Map(current.current)), 250);
  };
  const flush = () => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    onChange(new Map(current.current));
  };
  const close = () => { flush(); onClose(); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".bf-editable .bn-editor")?.focus());
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "F6") {
      e.preventDefault();
      const eds = Array.from(box.current?.querySelectorAll<HTMLElement>(".bf-editable .bn-editor") ?? []);
      const i = eds.findIndex((el) => el.contains(document.activeElement));
      eds[(i + (e.shiftKey ? eds.length - 1 : 1) + eds.length) % eds.length]?.focus();
    } else if (e.key === "Escape" && !(e.target as HTMLElement).closest?.(".ym-card, .bn-suggestion-menu")) {
      e.preventDefault();
      close();
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === "KeyB") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  return (
    <div className="board-backdrop" role="dialog" aria-label={`Board: ${title}`} onKeyDown={onKey}>
      <div className="board-bar">
        <strong>{title || "Untitled slide"}</strong>
        <span className="board-layout">{layout}</span>
        <span className="board-hint"><kbd>F6</kbd> next frame · <kbd>Shift F6</kbd> previous · <kbd>Esc</kbd> back to the list</span>
        <button type="button" onClick={close}>Done</button>
      </div>
      <div className="board" ref={box} style={{ aspectRatio: String(aspect) }}>
        {frames.map((f) => (
          <section key={f.frame.name} className={`board-frame lane-ink-${laneOf(frames.map((x) => x.frame), f.frame.name)}`}
            style={{ left: `${f.box[0] * 100}%`, top: `${f.box[1] * 100}%`, width: `${f.box[2] * 100}%`, height: `${f.box[3] * 100}%` }}
            aria-label={`Frame ${f.frame.name}`}>
            <span className="bf-name">{f.frame.name}</span>
            {f.frame.name === "title" && <p className="bf-title">{title}</p>}
            {/* The title frame holds the slide's heading: an editor only for content sent there. */}
            {(f.frame.name !== "title" || f.blocks.length > 0) && <FrameEditor blocks={f.blocks} onChange={(b) => changed(f.frame.name, b)} />}
          </section>
        ))}
      </div>
    </div>
  );
}

function FrameEditor({ blocks, onChange }: { blocks: any[]; onChange: (blocks: any[]) => void }) {
  const editor = useCreateBlockNote({
    schema,
    extensions: [markdownMarks],
    links: { isValidLink: () => false },
    initialContent: blocks.length ? blocks : [{ type: "paragraph" }],
  });
  return (
    <div className="bf-editable">
      <BlockNoteView editor={editor} theme="light" slashMenu={false} sideMenu={false} formattingToolbar={false}
        onChange={() => onChange(editor.document as any[])} />
    </div>
  );
}

/** Blocks with no content: an empty paragraph adds nothing to a frame. */
export function isEmptyBlock(b: any): boolean {
  return b?.type === "paragraph" && !(b.content ?? []).some((c: any) => (c.text ?? "").trim()) && !(b.children ?? []).length;
}
