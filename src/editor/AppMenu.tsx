/**
 * The app's one menu: every command, in groups, each with its shortcut. A keyboard
 * shortcut is a quicker way to something that is always here too (as in VS Code's
 * menu bar, folded into one button). Arrow keys move, Enter runs, Esc closes.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

export interface MenuCommand {
  id: string;
  label: string;
  keys?: string;
  group?: string;
  /** A choice among others (a radio item): whether it is the one chosen */
  checked?: boolean;
  disabled?: boolean;
}

export const MENU_GROUPS = ["File", "Edit", "View", "Slides", "Render", "Help"] as const;

export function AppMenu({ commands, onRun }: { commands: MenuCommand[]; onRun: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = commands.filter((c) => c.group);
  const groups = MENU_GROUPS.map((g) => [g, items.filter((c) => c.group === g)] as const).filter(([, list]) => list.length);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled), [role=menuitemradio]")?.focus());
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    // Esc closes it wherever the focus is (it may not have moved into the menu yet).
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", away); window.removeEventListener("keydown", esc, true); };
  }, [open]);

  const run = (id: string) => {
    setOpen(false);
    // After the menu has gone, so the command acts where the cursor was.
    requestAnimationFrame(() => onRun(id));
  };
  const onKey = (e: KeyboardEvent) => {
    const all = [...(box.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => all[(n + all.length) % all.length]?.focus();
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Tab") setOpen(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="app-menu">
      <button ref={button} className="menu-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        title="Menu: every command and its shortcut (the command palette: Ctrl Shift P)">
        <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden>
          <path d="M1 2h14M1 7h14M1 12h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Menu" ref={box} onKeyDown={onKey}>
          {groups.map(([g, list]) => (
            <section key={g} role="group" aria-label={g}>
              <h3>{g}</h3>
              {list.map((c) => (
                <button key={c.id} type="button" role={c.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={c.checked}
                  disabled={c.disabled} onClick={() => run(c.id)}>
                  <span className="mi-check" aria-hidden>{c.checked ? "●" : ""}</span>
                  <span className="mi-label">{c.label}</span>
                  {c.keys && <kbd>{c.keys}</kbd>}
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
