# Slides: frame lanes, the layout picker, preview outlines, board view and the slide strip

Sections 1–5 of the frames-and-slides plan. The document stays a list of blocks;
frames show up as lanes in it, and every action writes the `_slide` / `_frame`
lines an author would.

## Where the facts come from

- **What the YAML says** (certain, as you type): `src/core/slides.ts` reads the
  slides from the editor's top-level blocks. A slide is a level-1 heading and what
  follows; leading `_slide` / `_textstyle` blocks are its settings; `_frame: x`
  switches frames; before any `_frame`, content goes to the layout's first frame
  other than `title` (ymprint's rule).
- **What only the render knows**: ymprint 0.27 adds a *slide map* to each render
  (`event.slides`, sent by `ym daemon` as `slides` on `rendered`). It lists the
  deck's layouts, including those from config files, with each frame as a fraction
  of the content box. For each slide it gives the page and the frame boxes in
  points from the page's top-left, plus the scale the content was shrunk to. The
  outlines, the strip's thumbnails and "shrunk" badges, and the board's geometry
  come from it. Without it (older ymprint), layouts come from the built-ins plus
  the front matter's `_doc.layouts`, and the preview shows no outlines.
- ReportLab's `KeepInFrame` keeps how much it shrank as a **divisor** (`_scale`
  3.5 draws at 1/3.5). The map reports `1 / _scale`, so below 1 means shrunk.
- A slide's absolute position comes from `canv._currentMatrix` in
  `SlideFlowable.draw` (a canvas state attribute, saved and restored with the state).

## Lanes are decorations, not DOM attributes

Setting attributes on BlockNote's DOM by hand doesn't last: ProseMirror redraws a
node and drops them. The lanes are a ProseMirror plugin (`slides/lanes.ts`):

- node decorations on each top-level `blockContainer` set its lane class and
  `data-frame`;
- the divider is a CSS `::before` showing `attr(data-frame)`;
- the layout chip is a widget at the start of the heading's container.

The app computes the lanes and passes them in with `setLanes`, which dispatches a
meta-only transaction (`addToHistory: false`). That transaction doesn't change the
document, so it doesn't fire `onChange` and can't loop.

## Sub-headings limit where `_frame` can go

In the flat editor, everything after a level-2 heading in a slide is inside that
sub-section. ymprint reads `_frame` only directly under the slide's heading, so
a `_frame` there is an error. Therefore:

- a block in a sub-section stays in its frame (moving it is refused, with a note);
- when the content is rewritten, the frame that holds sub-headings goes last;
- two frames with sub-headings can't be written, which is also refused.

## Rewriting a slide

Every change (Ctrl ] / [, Ctrl Shift ], a new layout, the board) produces a list
of entries: blocks and `_frame` lines. `writeFrames` writes a `_frame` line before
each frame except a leading default frame, so a frame left empty loses its line.
The app replaces the slide's content in one `editor.transact`, which makes it one
undo step, and keeps the blocks' ids so the cursor can follow the moved block.

Changing the layout maps frames by name first. Any other frame goes to the
content frame at the same position in the new layout, or to its last one. The
picker shows that mapping on the lanes before it's applied (`previewFrames`);
Esc drops it.

## Board view

The board gives each frame its own small BlockNote editor (same schema, no
lanes). It is seeded with the frame's blocks; 250 ms after an edit, all frames
are written back through `writeFrames`, leaving out empty paragraphs. Since the
board editors are seeded with the same block ids, the write-back removes the
originals and inserts the board's blocks with those ids. The board shows where
content goes, not how ymprint will fit it.

## Keys

| Keys | What |
|---|---|
| Ctrl ] / Ctrl [ | Send to the next / previous frame |
| Ctrl Shift ] | Send to a frame by name |
| Ctrl Shift L | Pick the layout |
| Ctrl Shift Enter | New slide |
| Ctrl Shift B | Board view |
| Ctrl 7 | Slide strip |
| F5 | Present |

They work only in a deck, and not while an overlay is open. Ctrl Enter (Render
PDF) now ignores Shift, so Ctrl Shift Enter is free for a new slide.

Duplicating a slide gives the copy the same heading. YAML can't hold two equal
keys, so the save writes the second as "Title (2)", the same as for any repeated
heading.
