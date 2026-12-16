/**
 * A deck's slide commands as buttons, above the page: what the cursor's slide and
 * block can do (a new slide, its layout, sending the block to another frame, the
 * board, presenting). Each button names its shortcut.
 */
export function SlideBar({ layout, frame, frames, onRun }: {
  /** The cursor's slide's layout, if the cursor is in a slide */
  layout: string | null;
  /** The frame the cursor's block is in */
  frame: string | null;
  /** How many content frames the layout has: one leaves nowhere to send a block */
  frames: number;
  onRun: (id: string) => void;
}) {
  const inSlide = layout !== null;
  const canSend = inSlide && frames > 1;
  // Why the frame buttons are off, said where they are.
  const why = !inSlide ? "Put the cursor in a slide's block to send it to another frame" : frames < 2 ? `${layout} has one frame: pick a layout with more to send blocks between them` : null;
  const b = (id: string, label: React.ReactNode, title: string, enabled = true, cls = "") => (
    <button type="button" className={cls} disabled={!enabled} title={title} onMouseDown={(e) => e.preventDefault()} onClick={() => onRun(id)}>{label}</button>
  );
  return (
    <div className="slide-bar" role="toolbar" aria-label="Slide">
      <div className="sb-group">
        {b("new-slide", "+ Slide", "A new slide after this one (Ctrl Shift Enter)")}
        {b("layout", <>Layout <b>{layout ?? "—"}</b></>, "Pick this slide's layout, seeing each as a picture (Ctrl Shift L)", inSlide)}
      </div>
      <div className="sb-group" aria-label="Frame">
        {b("frame-prev", "‹", why ?? "Send this block to the previous frame (Ctrl [)", canSend, "sb-arrow")}
        {b("frame-pick", <>Frame <b>{frame ?? "—"}</b></>, why ?? "Send this block to a frame by name (Ctrl Shift ])", canSend)}
        {b("frame-next", "›", why ?? "Send this block to the next frame (Ctrl ])", canSend, "sb-arrow")}
      </div>
      <div className="sb-group">
        {b("board", "Board", "The slide's frames side by side, each editable (Ctrl Shift B)", inSlide)}
        {b("present", "▶ Present", "Full screen from this slide; arrows move, Esc ends (F5)")}
      </div>
    </div>
  );
}
