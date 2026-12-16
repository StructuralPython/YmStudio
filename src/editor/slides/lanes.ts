/**
 * Frame lanes: in a slide deck, each block carries its frame's colour stripe, a
 * frame's first block a labelled divider (dashed for the layout's first frame,
 * which needs no `_frame` line), and each slide's heading a chip with its layout
 * and a small map of its frames, the cursor's lit. All decorations: the document
 * is not changed. The app computes the lanes and hands them over with setLanes.
 */
import { createExtension } from "@blocknote/core";
import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import type { LayoutFrame } from "../../core/slides";

export interface LaneInfo {
  /** Colour index of the frame (its place in the layout) */
  lane: number;
  frame: string;
  /** The first block of a frame: "solid" after a `_frame` line, "dashed" for the default frame */
  start?: "solid" | "dashed";
  /** Shown as the layout being picked would place it */
  preview?: boolean;
}

export interface ChipInfo {
  layout: string;
  frames: LayoutFrame[];
  /** The frame the cursor is in */
  current: string | null;
  preview?: boolean;
}

export interface Lanes {
  byBlock: Map<string, LaneInfo>;
  chips: Map<string, ChipInfo>;
}

const EMPTY: Lanes = { byBlock: new Map(), chips: new Map() };
const key = new PluginKey<DecorationSet>("ymSlideLanes");
let lanes: Lanes = EMPTY;

/** A small picture of a layout's frames, as SVG markup; 'current' is lit. */
export function layoutSvg(frames: LayoutFrame[], current: string | null, w = 44, h = 25): string {
  const rects = frames
    .map((f, i) => {
      const [x, y, fw, fh] = f.box;
      const on = f.name === current;
      return `<rect x="${(x * w).toFixed(1)}" y="${(y * h).toFixed(1)}" width="${Math.max(fw * w - 1, 1).toFixed(1)}" height="${Math.max(fh * h - 1, 1).toFixed(1)}" rx="1" class="lf lf-${laneOf(frames, f.name)}${on ? " on" : ""}"><title>${escapeXml(f.name)}</title></rect>`;
    })
    .join("");
  return `<svg class="layout-map" viewBox="-0.5 -0.5 ${w + 1} ${h + 1}" width="${w + 1}" height="${h + 1}" aria-hidden="true"><rect x="-0.5" y="-0.5" width="${w + 1}" height="${h + 1}" class="lf-page"/>${rects}</svg>`;
}

/** A frame's colour: title is grey (0), the others 1, 2, … in the layout's order. */
export function laneOf(frames: LayoutFrame[], name: string): number {
  if (name === "title") return 0;
  const content = frames.filter((f) => f.name !== "title");
  const i = content.findIndex((f) => f.name === name);
  return i < 0 ? 0 : (i % 6) + 1;
}

function escapeXml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function chipDom(headingId: string, chip: ChipInfo): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = `slide-chip${chip.preview ? " preview" : ""}`;
  el.contentEditable = "false";
  el.tabIndex = -1;
  el.title = `Layout ${chip.layout}${chip.current ? `; the cursor is in ${chip.current}` : ""}. Change it: Ctrl Shift L`;
  el.innerHTML = `<span class="sc-name">${escapeXml(chip.layout)}</span>${layoutSvg(chip.frames, chip.current)}`;
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("click", (e) => {
    e.preventDefault();
    window.dispatchEvent(new CustomEvent("ym:layout-picker", { detail: headingId }));
  });
  return el;
}

function decorate(doc: PMNode): DecorationSet {
  if (!lanes.byBlock.size && !lanes.chips.size) return DecorationSet.empty;
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "blockContainer") return true;
    const id = node.attrs.id as string;
    const lane = lanes.byBlock.get(id);
    if (lane) {
      const attrs: Record<string, string> = {
        class: `lane lane-${lane.lane}${lane.preview ? " lane-preview" : ""}${lane.start ? ` frame-start frame-${lane.start}` : ""}`,
        "data-frame": lane.frame,
      };
      decos.push(Decoration.node(pos, pos + node.nodeSize, attrs));
    }
    const chip = lanes.chips.get(id);
    if (chip) {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: "slide-head" }));
      const stamp = `${chip.layout}|${chip.current}|${chip.preview ? 1 : 0}|${chip.frames.map((f) => f.name + f.box.join(",")).join(";")}`;
      decos.push(Decoration.widget(pos + 1, () => chipDom(id, chip), { side: -1, key: `chip-${id}-${stamp}`, ignoreSelection: true, stopEvent: () => true }));
    }
    // Lanes are the slide's own blocks: the top level.
    return false;
  });
  return DecorationSet.create(doc, decos);
}

/** Shows these lanes in the editor (an empty Lanes clears them). */
export function setLanes(view: EditorView | undefined, next: Lanes) {
  lanes = next;
  if (!view) return;
  view.dispatch(view.state.tr.setMeta(key, true).setMeta("addToHistory", false));
}

export const noLanes = (): Lanes => EMPTY;

export const slideLanes = createExtension({
  key: "ymSlideLanes",
  prosemirrorPlugins: [
    new Plugin<DecorationSet>({
      key,
      state: {
        init: (_config, state: EditorState) => decorate(state.doc),
        apply: (tr, old) => (tr.docChanged || tr.getMeta(key) ? decorate(tr.doc) : old),
      },
      props: {
        decorations(state) {
          return key.getState(state);
        },
      },
    }),
  ],
});
