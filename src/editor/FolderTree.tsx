/**
 * The folders of a project (or of an opened folder) as a tree: open a file, make a
 * folder, rename or move a file or folder (drag it, or Ctrl Shift D to move it by
 * keyboard), delete a file. In a project, ymprint renames and moves (as `ymproj
 * rename`), so the project config's entries follow; for a folder, every entry under it.
 *
 * Headless Tree (MIT) does the keyboard, selection, drag and rename; every row is ours.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  dragAndDropFeature, hotkeysCoreFeature, keyboardDragAndDropFeature, renamingFeature,
  selectionFeature, syncDataLoaderFeature, type DragTarget, type ItemInstance,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import type { Host } from "../host/host";
import { joinPath } from "../core/paths";
import { FolderPlusIcon } from "./paneIcons";

const ROOT = "\u0000root";
const EXPANDED = "ym.treeOpen.";

export type FileKind = "document" | "data" | "python" | "yaml" | "other";

export interface TreeFile {
  /** What a click does: open it (as data, or a document), or null when YmStudio can't open it */
  open: (() => void) | null;
  /** Its icon: a document the build makes, a data source, Python, other YAML */
  kind?: FileKind;
  /** A build status pill, a role, or nothing */
  badge?: ReactNode;
  title?: string;
  /** More things its menu offers: [label, keys, action] */
  actions?: [string, string, () => void][];
}

const GLYPH: Record<FileKind, string> = { document: "▤", data: "◫", python: "Py", yaml: "▤", other: "·" };

function Icon({ kind, open }: { kind: FileKind | "folder"; open?: boolean }) {
  if (kind === "folder") {
    return (
      <svg className="pj-ic folder" viewBox="0 0 16 16" aria-hidden="true">
        {open
          ? <path d="M1.5 4.5v8a1 1 0 0 0 1 1h10.2a1 1 0 0 0 .95-.7l1.6-5a.7.7 0 0 0-.66-.9H4.3a1 1 0 0 0-.95.7L1.5 12.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          : <path d="M1.5 3.5a1 1 0 0 1 1-1h3.3l1.5 1.6h6.2a1 1 0 0 1 1 1v7.4a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />}
      </svg>
    );
  }
  return <span className={`pj-ic k-${kind}`} aria-hidden="true">{GLYPH[kind]}</span>;
}

const kindByName = (rel: string): FileKind => (/\.py$/i.test(rel) ? "python" : /\.ya?ml$/i.test(rel) ? "yaml" : "other");

/** Between a status message's short form and its full text (see statusText). */
export const DETAIL = "\u241E";

/**
 * A status message: short enough for the pane's two-line status bar ("Renamed notes to calcs.
 * Config: 3 entries updated."), with the full text after DETAIL, shown on hover.
 */
export function statusText(first: string, changes: string[] = [], notes: string[] = []): string {
  const n = changes.length;
  const short = [first, n ? `Config: ${n} ${n === 1 ? "entry" : "entries"} updated.` : "", notes.length ? "More on hover." : ""].filter(Boolean).join(" ");
  const full = [first, ...changes.map((c) => `Project config: ${c}.`), ...notes].join("\n");
  return full === first ? first : short + DETAIL + full;
}

const baseOf = (p: string) => p.split("/").pop() ?? p;
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const extOf = (p: string) => { const b = baseOf(p); const i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; };
const byName = (a: string, b: string) => baseOf(a).localeCompare(baseOf(b), undefined, { numeric: true, sensitivity: "base" });

export function FolderTree({ host, root, files, dirs, fileInfo, folderNote, isCurrent, docPath, inProject, toolbar, children, onNote, onChanged, beforeChange, onMoved, onDelete }: {
  host: Host;
  /** The folder the tree shows, absolute */
  root: string;
  /** Files and folders under it, relative with "/" */
  files: string[];
  dirs: string[];
  fileInfo: (rel: string) => TreeFile;
  /** What a folder holds of the project config ("4 in config"), shown on its row */
  folderNote?: (rel: string) => string;
  isCurrent: (abs: string) => boolean;
  docPath: string | null;
  inProject: boolean;
  /** Buttons of the pane's own, before the tree's */
  toolbar?: ReactNode;
  /** Between the buttons and the tree: the pane's form and notes */
  children?: ReactNode;
  onNote: (note: string | null) => void;
  /** Something moved or was made: read the folder again */
  onChanged: () => Promise<void>;
  /** Before a file or folder holding the open document moves: it is saved first */
  beforeChange?: (abs: string) => Promise<void>;
  /** The open document moved (with its folder, or itself) */
  onMoved?: (from: string, to: string) => void;
  /** Delete a file (the pane asks first) */
  onDelete: (abs: string) => void;
}) {
  const dirSet = useRef(new Set<string>());
  dirSet.current = new Set(dirs);
  const kids = useRef(new Map<string, string[]>());
  {
    const m = new Map<string, string[]>();
    const put = (parent: string, child: string) => m.set(parent, [...(m.get(parent) ?? []), child]);
    for (const d of dirs) put(dirOf(d), d);
    for (const f of files) put(dirOf(f), f);
    for (const [k, v] of m) m.set(k, [...v.filter((x) => dirSet.current.has(x)).sort(byName), ...v.filter((x) => !dirSet.current.has(x)).sort(byName)]);
    kids.current = m;
  }
  const abs = (rel: string) => (rel ? joinPath(root, rel) : root);
  const relOf = (p: string) => {
    const r = p.slice(root.length).replace(/\\/g, "/").replace(/^\/+/, "");
    return r;
  };

  // Folders open last time (per folder), and those holding the open document.
  const initialOpen = () => {
    let kept: string[] = [];
    try { kept = JSON.parse(localStorage.getItem(EXPANDED + root) ?? "[]"); } catch { /* none */ }
    const here = docPath && docPath.startsWith(root) ? relOf(docPath) : "";
    const up: string[] = [];
    for (let d = dirOf(here); d; d = dirOf(d)) up.push(d);
    return [ROOT, ...new Set([...kept, ...up])];
  };
  const [confirm, setConfirm] = useState<string | null>(null);

  const act = async (run: () => Promise<string | null>) => {
    try {
      const note = await run();
      await onChanged();
      onNote(note);
    } catch (e: any) {
      onNote(String(e?.message ?? e));
    }
  };

  /** Moves 'rel' to 'toRel' (a new name or another folder): the open document follows. */
  const move = async (rel: string, toRel: string) => {
    if (rel === toRel) return null;
    const from = abs(rel), to = abs(toRel);
    const holdsDoc = docPath && (docPath === from || docPath.startsWith(from + (from.includes("\\") ? "\\" : "/")));
    if (holdsDoc) await beforeChange?.(docPath!);
    const r = await host.movePath(from, to);
    if (holdsDoc) onMoved?.(docPath!, r.path + docPath!.slice(from.length));
    // The tree's own state (selection, focus, open folders) follows to the new path.
    const follow = (id: string) => (id === rel ? toRel : id.startsWith(rel + "/") ? toRel + id.slice(rel.length) : id);
    const st = tree.getState();
    tree.applySubStateUpdate("selectedItems", (st.selectedItems ?? []).map(follow));
    tree.applySubStateUpdate("expandedItems", (st.expandedItems ?? []).map(follow));
    if (st.focusedItem) tree.applySubStateUpdate("focusedItem", follow(st.focusedItem));
    const what = dirOf(rel) === dirOf(toRel) ? `Renamed ${baseOf(rel)} to ${baseOf(toRel)}.` : `Moved ${baseOf(rel)} to ${dirOf(toRel) || "the top folder"}.`;
    return { what, changes: r.changes, notes: r.notes };
  };

  /** Where a drop on this row goes: into a folder, or beside a file (in its folder). */
  const dropDir = (item: ItemInstance<string>) => {
    const id = item.getId();
    return id === ROOT ? "" : dirSet.current.has(id) ? id : dirOf(id);
  };
  /** Not where they are already, and no folder into itself. */
  const allowed = (items: ItemInstance<string>[], dir: string) =>
    items.length > 0 && items.every((i) => i.getId() !== ROOT && dirOf(i.getId()) !== dir && !(dir + "/").startsWith(i.getId() + "/"));

  const tree = useTree<string>({
    rootItemId: ROOT,
    initialState: { expandedItems: initialOpen() },
    getItemName: (item) => (item.getId() === ROOT ? "" : baseOf(item.getId())),
    isItemFolder: (item) => item.getId() === ROOT || dirSet.current.has(item.getId()),
    dataLoader: {
      getItem: (id) => id,
      getChildren: (id) => kids.current.get(id === ROOT ? "" : id) ?? [],
    },
    indent: 14,
    canReorder: false,
    onPrimaryAction: (item) => { if (!item.isFolder()) fileInfo(item.getId()).open?.(); },
    onRename: (item, value) => {
      const rel = item.getId(), name = value.trim();
      if (!name || name === baseOf(rel)) return;
      if (/[\\/]/.test(name)) { onNote("A name can't hold / or \\: drag it to move it into another folder."); return; }
      act(async () => { const r = await move(rel, joinRel(dirOf(rel), name)); return r && statusText(r.what, r.changes, r.notes); });
    },
    canDrop: (items, target) => allowed(items, dropDir(target.item)),
    // Headless Tree looks for the first target below the row: from the last row there is none, so look above.
    onStartKeyboardDrag: (items) => setTimeout(() => {
      const st = tree.getState().dnd;
      if (!st || st.dragTarget) return;
      const all = tree.getItems();
      for (let i = all.indexOf(tree.getFocusedItem()) - 1; i >= 0; i--) {
        if (all[i].getId() !== ROOT && allowed(items, dropDir(all[i]))) {
          tree.applySubStateUpdate("dnd", { draggedItems: items, dragTarget: { item: all[i] } });
          all[i].setFocused();
          return;
        }
      }
    }, 0),
    onDrop: (items: ItemInstance<string>[], target: DragTarget<string>) => {
      const dir = dropDir(target.item);
      act(async () => {
        const done = [];
        for (const i of items) { const r = await move(i.getId(), joinRel(dir, baseOf(i.getId()))); if (r) done.push(r); }
        if (dir) tree.getItemInstance(dir)?.expand();
        if (!done.length) return null;
        const what = done.length === 1 ? done[0].what : `Moved ${done.length} items to ${dir || "the top folder"}.`;
        return statusText(what, done.flatMap((r) => r.changes), done.flatMap((r) => r.notes));
      });
    },
    hotkeys: {
      // Ctrl Shift D moves the focused row, or the selection when the focused row is in it (as in VS Code),
      // not an old selection plus the focused row.
      startDrag: {
        hotkey: "Control+Shift+KeyD",
        preventDefault: true,
        isEnabled: (t) => !t.getState().dnd,
        handler: (_e, t) => {
          const f = t.getFocusedItem();
          if (!f || f.getId() === ROOT) return;
          const sel = t.getSelectedItems();
          t.startKeyboardDrag(sel.some((i) => i.getId() === f.getId()) ? sel : [f]);
        },
      },
    },
    features: [syncDataLoaderFeature, selectionFeature, hotkeysCoreFeature, dragAndDropFeature, keyboardDragAndDropFeature, renamingFeature],
  });

  // The listing changed: read the tree again.
  const listingKey = files.length + ":" + dirs.length + ":" + files.join("|") + dirs.join("|");
  useEffect(() => {
    // What is gone (moved or deleted elsewhere) is no longer selected or open.
    const there = (id: string) => id === ROOT || dirSet.current.has(id) || files.includes(id);
    const st = tree.getState();
    if ((st.selectedItems ?? []).some((id) => !there(id))) tree.applySubStateUpdate("selectedItems", st.selectedItems.filter(there));
    if ((st.expandedItems ?? []).some((id) => !there(id))) tree.applySubStateUpdate("expandedItems", st.expandedItems.filter(there));
    tree.rebuildTree();
  }, [listingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep which folders are open.
  const expanded = tree.getState().expandedItems;
  useEffect(() => {
    try { localStorage.setItem(EXPANDED + root, JSON.stringify(expanded.filter((x) => x !== ROOT))); } catch { /* not kept */ }
  }, [expanded, root]);

  /** The folder a new folder goes in: the focused folder, or the focused file's. */
  const here = () => {
    const f = tree.getFocusedItem();
    if (!f || f.getId() === ROOT) return "";
    return f.isFolder() ? f.getId() : dirOf(f.getId());
  };
  const newFolder = (inDir = here()) => act(async () => {
    let name = "New folder";
    for (let n = 2; dirSet.current.has(joinRel(inDir, name)) || files.includes(joinRel(inDir, name)); n++) name = `New folder ${n}`;
    const rel = joinRel(inDir, name);
    await host.createFolder(abs(rel));
    // Once the tree has it: open its parent, then name it.
    setTimeout(() => {
      if (inDir) tree.getItemInstance(inDir)?.expand();
      setTimeout(() => { const it = tree.getItemInstance(rel); it?.setFocused(); it?.startRenaming(); }, 0);
    }, 0);
    return null;
  });

  // Right click or the Menu key: what can be done to this row.
  const [menu, setMenu] = useState<{ rel: string; x: number; y: number } | null>(null);
  const menuItems = (rel: string): [string, string, () => void][] => {
    const it = tree.getItemInstance(rel);
    const folder = dirSet.current.has(rel);
    return [
      ...(folder ? [["New folder in it", "", () => newFolder(rel)] as [string, string, () => void]] : []),
      ["Rename", "F2", () => { it.setFocused(); it.startRenaming(); }],
      ["Move by keyboard", "Ctrl Shift D", () => { it.setFocused(); tree.startKeyboardDrag([it]); }],
      ...(!folder ? [["Delete", "Del", () => setConfirm(rel)] as [string, string, () => void]] : []),
      ...(!folder ? fileInfo(rel).actions ?? [] : []),
    ];
  };

  // The folder a drop would go into is the one shown: a row's own, or the whole tree for the top folder.
  const dragTarget = tree.getState().dnd?.dragTarget;
  const targetDir = dragTarget ? dropDir(dragTarget.item) : null;

  return (
    <div className="pj-tree-wrap">
      <div className="pj-actions">
        {toolbar}
        <button onClick={() => newFolder()} title="A new folder in the selected folder (F)"><FolderPlusIcon /><u>F</u>older</button>
      </div>
      {children}
      <div className={targetDir === "" ? "pj-tree drop" : "pj-tree"} {...tree.getContainerProps(inProject ? "Project folders" : "Folder")}
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).closest("input")) return;
          const f = tree.getFocusedItem();
          if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) { newFolder(); e.preventDefault(); e.stopPropagation(); }
          else if (e.key === "Delete" && f && f.getId() !== ROOT && !f.isFolder()) { setConfirm(f.getId()); e.preventDefault(); e.stopPropagation(); }
          else if ((e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) && f && f.getId() !== ROOT) {
            const r = (e.target as HTMLElement).getBoundingClientRect();
            setMenu({ rel: f.getId(), x: r.left + 24, y: r.bottom });
            e.preventDefault(); e.stopPropagation();
          }
        }}>
        {tree.getItems().filter((i) => i.getId() !== ROOT).map((item) => {
          const rel = item.getId();
          const folder = item.isFolder();
          const info = folder ? null : fileInfo(rel);
          const level = item.getItemMeta().level;
          return (
            <div key={rel} className={["pj-node", !folder && isCurrent(abs(rel)) ? "on" : ""].join(" ")} style={{ ["--level" as any]: level }}>
              {item.isRenaming() ? (
                <div className="pj-row editing">
                  <span className="pj-twisty" />
                  <Icon kind={folder ? "folder" : info?.kind ?? kindByName(rel)} open={item.isExpanded()} />
                  <input className="pj-rename-input" {...item.getRenameInputProps()} autoFocus aria-label={`New name for ${baseOf(rel)}`}
                    onFocus={(e) => { const v = e.currentTarget.value, d = v.lastIndexOf("."); e.currentTarget.setSelectionRange(0, d > 0 && !folder ? d : v.length); }} />
                </div>
              ) : (
                <button {...item.getProps()}
                  className={["pj-row", folder ? "folder" : extOf(rel) === ".py" ? "python" : "document", item.isFocused() && "foc", item.isSelected() && "sel", folder && targetDir === rel && "drop", info && !info.open && "inert"].filter(Boolean).join(" ")}
                  title={info?.title ?? (folder ? rel : undefined)}
                  // Focus from elsewhere (the pane's own focusing, a script) is the tree's focus too.
                  onFocus={() => { if (!item.isFocused()) item.setFocused(); }}
                  onContextMenu={(e) => { e.preventDefault(); item.setFocused(); setMenu({ rel, x: e.clientX, y: e.clientY }); }}>
                  <span className="pj-twisty" aria-hidden="true">{folder && kids.current.get(rel)?.length ? (item.isExpanded() ? "▾" : "▸") : ""}</span>
                  <Icon kind={folder ? "folder" : info?.kind ?? kindByName(rel)} open={item.isExpanded()} />
                  <span className="pj-name">{baseOf(rel)}</span>
                  {folder ? (folderNote?.(rel) ? <span className="pj-role">{folderNote(rel)}</span> : null) : info?.badge}
                </button>
              )}
              {confirm === rel && (
                <div className="pj-confirm" role="alertdialog" aria-label={`Delete ${baseOf(rel)}?`}>
                  <span>Delete {baseOf(rel)}?{inProject ? " It's taken out of the project config too, as ymproj remove does." : ""}{abs(rel) === docPath ? " It's open: it will be closed." : ""}</span>
                  <button className="danger" autoFocus onClick={() => { setConfirm(null); onDelete(abs(rel)); }}
                    onKeyDown={(e) => { if (e.key === "Escape") { setConfirm(null); item.setFocused(); item.getElement()?.focus(); } }}>Delete</button>
                  <button onClick={() => { setConfirm(null); item.getElement()?.focus(); }}>Cancel</button>
                </div>
              )}
            </div>
          );
        })}
        <div style={tree.getDragLineStyle()} className="pj-dragline" />
      </div>
      {menu && (
        <TreeMenu x={menu.x} y={menu.y} items={menuItems(menu.rel)}
          onClose={() => { const it = tree.getItemInstance(menu.rel); setMenu(null); it?.getElement()?.focus(); }} />
      )}
    </div>
  );
}

const joinRel = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** A small menu at the pointer: ↑ ↓ and Enter, Esc closes, a click outside closes. */
function TreeMenu({ x, y, items, onClose }: { x: number; y: number; items: [string, string, () => void][]; onClose: () => void }) {
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("button")?.focus();
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <ul className="pj-menu" role="menu" ref={box} style={{ left: x, top: y }}
      onKeyDown={(e) => {
        const all = Array.from(box.current?.querySelectorAll<HTMLElement>("button") ?? []);
        const i = all.indexOf(document.activeElement as HTMLElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
        else if (e.key === "Escape" || e.key === "Tab") onClose();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}>
      {items.map(([label, keys, run]) => (
        <li key={label} role="none"><button role="menuitem" onClick={() => { onClose(); run(); }}>{label}{keys && <kbd>{keys}</kbd>}</button></li>
      ))}
    </ul>
  );
}
