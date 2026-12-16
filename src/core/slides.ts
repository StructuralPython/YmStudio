/**
 * Slides and frames, read from the editor's flat list of blocks.
 *
 * In a ymprint deck (`_doc.slides: true`) each top-level heading is a slide. A
 * leading `_slide` names its layout; `_frame: name` sends what follows to that
 * frame of the layout; content before any `_frame` goes to the layout's first
 * frame other than `title`. Nothing here is YmStudio's own: moving a block to
 * another frame, or changing a layout, rewrites the `_frame` lines as an author
 * would, and only where they are needed.
 */
import { parse } from "yaml";
import type { SlideMap } from "../host/host";

export type Box = [number, number, number, number];
/** A frame of a layout: its box as fractions of the content box ([left, top, width, height]). */
export interface LayoutFrame {
  name: string;
  box: Box;
  valign?: string;
}
export type Layouts = Record<string, LayoutFrame[]>;

/** ymprint's built-in layouts (slides.md: "Built-in layouts"). */
export const BUILTIN_LAYOUTS: Layouts = {
  default: [{ name: "body", box: [0, 0, 1, 1] }],
  title: [{ name: "title", box: [0, 0, 1, 0.55], valign: "bottom" }, { name: "body", box: [0, 0.6, 1, 0.4] }],
  "two-column": [
    { name: "title", box: [0, 0, 1, 0.22] },
    { name: "left", box: [0, 0.25, 0.48, 0.75] },
    { name: "right", box: [0.52, 0.25, 0.48, 0.75] },
  ],
};

const EDGES = ["left", "top", "width", "height"] as const;

function frontData(front: string): any {
  try {
    const v = parse(front || "");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** One frame as `_doc.layouts` may write it: a box, `{box, valign}`, or named edges. */
function readFrame(name: string, spec: any, size: [number, number] | null): LayoutFrame | null {
  let box: number[] | null = null;
  let valign: string | undefined;
  if (Array.isArray(spec)) box = spec;
  else if (spec && typeof spec === "object") {
    valign = typeof spec.valign === "string" ? spec.valign : undefined;
    if (Array.isArray(spec.box)) box = spec.box;
    else if (EDGES.some((e) => e in spec)) box = EDGES.map((e) => Number(spec[e] ?? 0));
  }
  if (!box || box.length !== 4 || box.some((n) => typeof n !== "number" || isNaN(n))) return null;
  // Values above 1 are points. Without the template's margins this is a close guess,
  // until a render reports the deck's layouts exactly.
  const [w, h] = size ?? [960, 540];
  const f = (v: number, of: number) => (v > 1 ? v / of : v);
  return { name, box: [f(box[0], w), f(box[1], h), f(box[2], w), f(box[3], h)], valign };
}

/**
 * The layouts a deck can use: those the last render reported (built-ins, config
 * files and the document's own), or else the built-ins and the front matter's.
 */
export function deckLayouts(front: string, map?: SlideMap | null): Layouts {
  if (map?.layouts && Object.keys(map.layouts).length) {
    const out: Layouts = {};
    for (const [name, l] of Object.entries(map.layouts)) {
      out[name] = l.frames.map((f) => ({ name: f.name, box: f.fraction as Box, valign: f.valign }));
    }
    // A layout typed since that render is known too.
    for (const [name, frames] of Object.entries(frontLayouts(front))) if (!out[name]) out[name] = frames;
    return out;
  }
  return { ...BUILTIN_LAYOUTS, ...frontLayouts(front) };
}

function frontLayouts(front: string): Layouts {
  const doc = frontData(front)._doc;
  const layouts = doc?.layouts;
  if (!layouts || typeof layouts !== "object") return {};
  const size = Array.isArray(doc["page-size"]) && doc["page-size"].length === 2 ? (doc["page-size"] as [number, number]) : null;
  const out: Layouts = {};
  for (const [name, frames] of Object.entries<any>(layouts)) {
    if (!frames || typeof frames !== "object") continue;
    const list = Object.entries<any>(frames).map(([f, spec]) => readFrame(f, spec, size)).filter(Boolean) as LayoutFrame[];
    if (list.length) out[name] = list;
  }
  return out;
}

/** A deck: `_doc.slides: true` in the front matter, or a render that reported slides (a config file's). */
export function isDeck(front: string, map?: SlideMap | null): boolean {
  return frontData(front)._doc?.slides === true || !!map?.pages;
}

/** The frames content goes to: all but `title` (or all, when that is the only one). */
export function contentFrames(frames: LayoutFrame[]): string[] {
  const names = frames.map((f) => f.name);
  const content = names.filter((n) => n !== "title");
  return content.length ? content : names;
}

// --- reading slides -----------------------------------------------------------------

/** What slides need to know of an editor block (a top-level block of `editor.document`). */
export interface FlatBlock {
  id: string;
  type: string;
  level?: number;
  /** A ym block's key and value (JSON) */
  key?: string;
  value?: string;
  /** A heading's text */
  text?: string;
}

export interface SlideItem {
  id: string;
  /** The frame it lands in */
  frame: string;
  /** A `_frame` line (the frame it starts) */
  directive: boolean;
  /** Held to its frame: in a sub-section, with a ymprint older than 0.28 (from the slide's first sub-heading on) */
  sub: boolean;
}

export interface Slide {
  index: number;
  headingId: string;
  title: string;
  /** The layout named by `_slide` ("default" when none) */
  layout: string;
  /** The `_slide` block, if any */
  slideBlockId: string | null;
  /** Leading `_slide` and `_textstyle` blocks */
  settingIds: string[];
  /** Everything after them, in order */
  items: SlideItem[];
  /** Every block of the slide, its heading first */
  blockIds: string[];
}

const FRAME_KEY = /^_frame(_.+)?$/;
const SLIDE_KEY = /^_slide(_.+)?$/;
const TEXTSTYLE_KEY = /^_textstyle(_.+)?$/;

function json(value: string | undefined): unknown {
  try {
    return JSON.parse(value ?? "null");
  } catch {
    return null;
  }
}

/** The layout a `_slide` value names. */
export function slideLayout(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object" && typeof (value as any).layout === "string") return (value as any).layout;
  return "default";
}

export const isFrameKey = (key?: string) => !!key && FRAME_KEY.test(key);
export const isSlideKey = (key?: string) => !!key && SLIDE_KEY.test(key);

/**
 * The deck's slides, from the editor's top-level blocks. With 'nested' (ymprint
 * 0.28+, which reads `_frame` anywhere in a slide's content) a `_frame` line in a
 * sub-section starts a frame too, and no block is held to its frame.
 */
export function readSlides(blocks: FlatBlock[], layouts: Layouts, nested = false): Slide[] {
  const slides: Slide[] = [];
  let i = blocks.findIndex((b) => b.type === "heading" && b.level === 1);
  while (i >= 0 && i < blocks.length) {
    const heading = blocks[i];
    let end = i + 1;
    while (end < blocks.length && !(blocks[end].type === "heading" && blocks[end].level === 1)) end++;
    const body = blocks.slice(i + 1, end);
    let start = 0;
    let slideBlockId: string | null = null;
    let layout = "default";
    const settingIds: string[] = [];
    for (const b of body) {
      if (b.type === "ym" && isSlideKey(b.key)) {
        slideBlockId = b.id;
        layout = slideLayout(json(b.value));
      } else if (!(b.type === "ym" && TEXTSTYLE_KEY.test(b.key ?? ""))) break;
      settingIds.push(b.id);
      start++;
    }
    const frames = contentFrames(layouts[layout] ?? BUILTIN_LAYOUTS.default);
    let frame = frames[0];
    let sub = false;
    const items: SlideItem[] = [];
    for (const b of body.slice(start)) {
      if (b.type === "heading" && !nested) sub = true;
      if (b.type === "ym" && isFrameKey(b.key) && !sub) {
        const named = json(b.value);
        frame = typeof named === "string" && named ? named : frame;
        items.push({ id: b.id, frame, directive: true, sub });
      } else items.push({ id: b.id, frame, directive: false, sub });
    }
    slides.push({
      index: slides.length,
      headingId: heading.id,
      title: heading.text ?? "",
      layout,
      slideBlockId,
      settingIds,
      items,
      blockIds: [heading.id, ...body.map((b) => b.id)],
    });
    i = end;
  }
  return slides;
}

/** The slide a block is in, and its frame (null for the heading and settings). */
export function slideAt(slides: Slide[], blockId: string | null): { slide: Slide; frame: string | null } | null {
  if (!blockId) return null;
  for (const slide of slides) {
    if (!slide.blockIds.includes(blockId)) continue;
    const item = slide.items.find((it) => it.id === blockId);
    return { slide, frame: item?.frame ?? null };
  }
  return null;
}

// --- rewriting a slide's content ----------------------------------------------------

/** A slide's content after a change: its blocks (by id) and the `_frame` lines between them. */
export type Entry = { id: string } | { frame: string };

export type Rewrite = { entries: Entry[]; note?: string } | { error: string };

/**
 * The entries for frames' content, in the order given: a `_frame` line before each
 * frame but a first one that is the layout's default. A frame with sub-headings
 * must come last, since ymprint reads `_frame` only directly under the slide's
 * heading; two such frames can't be written.
 */
export function writeFrames(groups: [string, string[]][], defaultFrame: string, subIds: Set<string>): Rewrite {
  const filled = groups.filter(([, ids]) => ids.length);
  const withSub = filled.filter(([, ids]) => ids.some((id) => subIds.has(id)));
  if (withSub.length > 1) {
    return { error: `Frames ${withSub.map(([f]) => f).join(" and ")} both hold sub-headings: this ymprint reads _frame only directly under the slide's heading, so only one frame can. ymprint 0.28 reads it anywhere.` };
  }
  const ordered = [...filled.filter((g) => !withSub.includes(g)), ...withSub];
  // The default frame needs no `_frame` line when it comes first.
  const first = ordered.findIndex(([f]) => f === defaultFrame);
  if (first > 0 && !withSub.some(([f]) => f === defaultFrame)) ordered.unshift(...ordered.splice(first, 1));
  const entries: Entry[] = [];
  ordered.forEach(([frame, ids], i) => {
    if (i > 0 || frame !== defaultFrame) entries.push({ frame });
    // A sub-section's blocks keep their order: its heading first.
    entries.push(...ids.map((id) => ({ id })));
  });
  return { entries };
}

/** The slide's content grouped by frame, in order of first appearance (`_frame` lines left out). */
function groupsOf(slide: Slide): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const it of slide.items) {
    if (it.directive) {
      if (!groups.has(it.frame)) groups.set(it.frame, []);
      continue;
    }
    if (!groups.has(it.frame)) groups.set(it.frame, []);
    groups.get(it.frame)!.push(it.id);
  }
  return [...groups.entries()];
}

/**
 * Sends blocks to another frame: "next" puts them at the start of the next frame,
 * "prev" at the end of the previous one, or a frame by name (at its end).
 */
export function sendToFrame(slide: Slide, ids: string[], target: "next" | "prev" | string, layouts: Layouts): Rewrite {
  const frames = layouts[slide.layout] ?? BUILTIN_LAYOUTS.default;
  const content = contentFrames(frames);
  const moving = slide.items.filter((it) => ids.includes(it.id) && !it.directive);
  if (!moving.length) return { error: "Put the cursor in a block of the slide's content to move it." };
  if (moving.some((it) => it.sub)) return { error: "A block in a sub-section stays in its frame: this ymprint reads _frame only directly under the slide's heading. ymprint 0.28 reads it anywhere." };
  const from = moving[0].frame;
  const order = content.includes(from) ? content : frames.map((f) => f.name);
  let to: string;
  if (target === "next" || target === "prev") {
    const i = order.indexOf(from) + (target === "next" ? 1 : -1);
    if (i < 0 || i >= order.length) return { error: `${from} is the ${target === "next" ? "last" : "first"} frame of ${slide.layout}.` };
    to = order[i];
  } else {
    if (!frames.some((f) => f.name === target)) return { error: `${slide.layout} has no frame ${target}.` };
    to = target;
  }
  const movingIds = new Set(moving.map((it) => it.id));
  const groups = groupsOf(slide).map(([f, list]) => [f, list.filter((id) => !movingIds.has(id))] as [string, string[]]);
  let target_ = groups.find(([f]) => f === to);
  if (!target_) {
    target_ = [to, []];
    // A new frame goes where the layout has it among the others.
    const rank = (f: string) => frames.findIndex((x) => x.name === f);
    const at = groups.findIndex(([f]) => rank(f) > rank(to));
    groups.splice(at < 0 ? groups.length : at, 0, target_);
  }
  const moved = moving.map((it) => it.id);
  target_[1] = target === "next" ? [...moved, ...target_[1]] : [...target_[1], ...moved];
  const subIds = new Set(slide.items.filter((it) => it.sub).map((it) => it.id));
  const out = writeFrames(groups, content[0], subIds);
  return "error" in out ? out : { ...out, note: `${moved.length === 1 ? "Block" : `${moved.length} blocks`} sent to ${to}` };
}

/**
 * How a slide's frames map onto another layout: by name first, then by order
 * among the content frames (the last frame takes any left over).
 */
export function frameMapping(fromFrames: LayoutFrame[], toFrames: LayoutFrame[], used: string[]): Map<string, string> {
  const toNames = toFrames.map((f) => f.name);
  const fromContent = contentFrames(fromFrames);
  const toContent = contentFrames(toFrames);
  const map = new Map<string, string>();
  for (const f of used) {
    if (toNames.includes(f)) map.set(f, f);
    else {
      const k = fromContent.indexOf(f);
      map.set(f, toContent[Math.min(Math.max(k, 0), toContent.length - 1)]);
    }
  }
  return map;
}

/** The slide's content on another layout, and a note of what moved where. */
export function relayout(slide: Slide, layout: string, layouts: Layouts): Rewrite & { mapping?: Map<string, string> } {
  const toFrames = layouts[layout];
  if (!toFrames) return { error: `No layout ${layout}.` };
  const fromFrames = layouts[slide.layout] ?? BUILTIN_LAYOUTS.default;
  const groups = groupsOf(slide).filter(([, ids]) => ids.length);
  const mapping = frameMapping(fromFrames, toFrames, groups.map(([f]) => f));
  const merged = new Map<string, string[]>();
  for (const [f, ids] of groups) {
    const to = mapping.get(f)!;
    merged.set(to, [...(merged.get(to) ?? []), ...ids]);
  }
  const subIds = new Set(slide.items.filter((it) => it.sub).map((it) => it.id));
  const out = writeFrames([...merged.entries()], contentFrames(toFrames)[0], subIds);
  if ("error" in out) return out;
  const moves = [...mapping.entries()].filter(([a, b]) => a !== b).map(([a, b]) => `${a} → ${b}`);
  return { ...out, mapping, note: `Layout ${layout}${moves.length ? `: ${moves.join(", ")}` : ""}` };
}

/** Each block's frame on a layout being previewed (the picker), without changing anything. */
export function previewFrames(slide: Slide, layout: string, layouts: Layouts): Map<string, string> | null {
  const r = relayout(slide, layout, layouts);
  if ("error" in r || !r.mapping) return null;
  const out = new Map<string, string>();
  for (const it of slide.items) if (!it.directive) out.set(it.id, r.mapping.get(it.frame) ?? it.frame);
  return out;
}

/** The `_slide` value for another layout, keeping its other settings. */
export function withLayout(value: unknown, layout: string): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) return { ...(value as object), layout };
  return layout;
}

// --- moving whole slides ------------------------------------------------------------

/** Where the slide at 'index' goes to move one place up or down: the id to put its blocks after or before. */
export function slideMoveTarget(slides: Slide[], index: number, dir: -1 | 1): { ref: string; place: "before" | "after" } | null {
  const other = slides[index + dir];
  if (!other) return null;
  return dir < 0 ? { ref: other.headingId, place: "before" } : { ref: other.blockIds[other.blockIds.length - 1], place: "after" };
}
