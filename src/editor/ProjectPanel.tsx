/**
 * The project around the open document (a `*.ymprint.yml` at or above it): its
 * documents and scripts with what `ym build` would do with each, a way to add a
 * document as `ymproj add` does, and `ym build` with each step's result as it
 * finishes. Everything goes through the ym command's daemon (ymprint 0.22+).
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { BuildResult, BuildStep, Host, ProjectInfo, ProjectStep } from "../host/host";
import { dirName, joinPath, outsideRoot, resolvePath } from "../core/paths";
import { DETAIL, FolderTree, statusText, type TreeFile } from "./FolderTree";
import { AllIcon, BuildIcon, ConfigIcon, FilePlusIcon, ProjectIcon, RefreshIcon } from "./paneIcons";

type Project = Extract<ProjectInfo, { config: string }>;

const STATUS_LABEL: Record<string, string> = {
  "up-to-date": "up to date",
  "would build": "stale",
  built: "built",
  failed: "failed",
  missing: "missing",
  unknown: "unknown",
  planned: "planned",
};

export function ProjectPanel({ host, docPath, folder: openedFolder, onOpen, refreshKey, focusRequest = 0, onClose, beforeFileChange, onRenamed, onDeleted }: {
  host: Host;
  /** The open document, if any */
  docPath: string | null;
  /** A project folder opened without a document */
  folder: string | null;
  /** 'data': open it as a data file; 'created': it was just made, so the editor takes the focus */
  onOpen: (path: string, opts?: { data?: boolean; created?: boolean; maybeData?: boolean; shared?: boolean }) => void;
  /** Bumped after a save, so statuses are read again */
  refreshKey: number;
  /** Bumped to focus the first document once the pane has loaded */
  focusRequest?: number;
  onClose: () => void;
  /** Before a file is renamed or deleted: the open document is saved first */
  beforeFileChange?: (path: string) => Promise<void>;
  onRenamed?: (from: string, to: string) => void;
  onDeleted?: (path: string) => void;
}) {
  const [project, setProject] = useState<Project | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [live, setLive] = useState<Record<string, BuildStep>>({});
  const [result, setResult] = useState<BuildResult | null>(null);
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState("");
  // What + New makes in a project: a document (the project's `_add` rules apply) or a partial.
  const [newKind, setNewKind] = useState<"document" | "partial" | "data">("document");
  const newPathInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  /** "Python files" folded away (kept between sessions). */
  const [pyFolded, setPyFolded] = useState(() => {
    try { return localStorage.getItem("ym.pyFolded") === "1"; } catch { return false; }
  });
  const foldPy = (folded: boolean) => {
    setPyFolded(folded);
    try { localStorage.setItem("ym.pyFolded", folded ? "1" : "0"); } catch { /* private mode */ }
  };
  /** "Data sources" folded away (kept between sessions). */
  const [dataFolded, setDataFolded] = useState(() => {
    try { return localStorage.getItem("ym.dataFolded") === "1"; } catch { return false; }
  });
  const foldData = (folded: boolean) => {
    setDataFolded(folded);
    try { localStorage.setItem("ym.dataFolded", folded ? "1" : "0"); } catch { /* private mode */ }
  };
  /** "Partials" folded away (kept between sessions). */
  const [partialsFolded, setPartialsFolded] = useState(() => {
    try { return localStorage.getItem("ym.partialsFolded") === "1"; } catch { return false; }
  });
  const foldPartials = (folded: boolean) => {
    setPartialsFolded(folded);
    try { localStorage.setItem("ym.partialsFolded", folded ? "1" : "0"); } catch { /* private mode */ }
  };
  /** "Not in the build" folded away (kept between sessions). */
  const [othersFolded, setOthersFolded] = useState(() => {
    try {
      return localStorage.getItem(OTHERS_FOLDED) === "1";
    } catch {
      return false;
    }
  });
  const foldOthers = (folded: boolean) => {
    setOthersFolded(folded);
    try {
      localStorage.setItem(OTHERS_FOLDED, folded ? "1" : "0");
    } catch {
      /* not kept */
    }
  };
  /** A shared data source opened from this project's pane: the pane stays on the project, not the file's folder */
  const [sharedFrom, setSharedFrom] = useState<{ path: string; root: string } | null>(null);
  const viaShared = sharedFrom && docPath === sharedFrom.path ? sharedFrom.root : null;
  // An opened project (folder) wins over the project around the document, as in VS Code.
  const where = openedFolder ?? viaShared ?? docPath;
  // Outside any project, the pane lists the opened folder, else the document's own.
  const folder = openedFolder ?? viaShared ?? (docPath ? dirName(docPath) : null);
  // A folder that isn't a ymprint project: its documents, to open, and a way to make it one.
  const [listing, setListing] = useState<{ root: string; files: string[]; others?: string[]; dirs?: string[]; truncated: boolean } | null>(null);
  /** In a project: the build view, or the folders as a tree (kept between sessions). */
  const [view, setView] = useState<"project" | "folders">(() => {
    try { return localStorage.getItem("ym.pjView") === "folders" ? "folders" : "project"; } catch { return "project"; }
  });
  const showView = (v: "project" | "folders") => {
    setView(v);
    try { localStorage.setItem("ym.pjView", v); } catch { /* not kept */ }
  };
  const seq = useRef(0);
  // Right click (or the Menu key, Shift F10) on a document: rename, delete.
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  /**
   * A file in the folder tree that isn't a build step: a document, Python file or
   * project config opens, a text data file (JSON, CSV…) opens as data, and anything
   * else (PDFs, images, Markdown) is listed but YmStudio can't open it.
   */
  const looseFile = (rel: string, abs: string): TreeFile => {
    if (CONFIG.test(rel) || PY.test(rel)) return { open: () => onOpen(abs), title: rel, kind: PY.test(rel) ? "python" : "yaml" };
    if (TEXT_DATA.test(rel)) return { open: () => onOpen(abs, { maybeData: true }), title: rel };
    return { open: null, kind: "other", title: `${rel}\nYmStudio doesn't open this kind of file` };
  };

  // A note to show after the next refresh, which would clear it: opening the file just added reads the project again.
  const keptNote = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    if (!where) return;
    const n = ++seq.current;
    try {
      const p = await host.project(where);
      if (n !== seq.current) return;
      if (p.root) {
        setProject(p as Project);
        setNote(keptNote.current);
        keptNote.current = null;
        // Its documents that `ym build` doesn't make, listed so they can be opened too.
        const l = await host.listFolder(p.root).catch(() => null);
        if (n === seq.current) setListing(l);
      } else {
        setProject(null);
        setNote("unsupported" in p && p.unsupported ? p.unsupported : null);
        const l = folder ? await host.listFolder(folder).catch(() => null) : null;
        if (n === seq.current) setListing(l);
      }
    } catch (e: any) {
      if (n === seq.current) setNote(String(e?.message ?? e));
    }
  }, [host, where, folder]);

  useEffect(() => { refresh(); }, [refresh, refreshKey]);
  const focused = useRef(0);
  useEffect(() => {
    if (focusRequest === focused.current || (!project && !listing)) return;
    focused.current = focusRequest;
    const pane = document.getElementById("project-pane");
    (pane?.querySelector<HTMLElement>(".pj-file:not(:disabled), .pj-row[tabindex='0']") ?? pane)?.focus();
  }, [focusRequest, project, listing]);

  const build = async (all = false) => {
    if (!project || building) return;
    setBuilding(true);
    setLive({});
    setResult(null);
    try {
      const r = await host.buildProject(project.root, (s) => setLive((m) => ({ ...m, [s.step]: s })), all);
      setResult(r);
    } catch (e: any) {
      setResult({ ok: false, seconds: null, steps: [], error: { message: String(e?.message ?? e) } });
    } finally {
      setBuilding(false);
      refresh();
    }
  };

  const add = async () => {
    if (!project || !newPath.trim()) return;
    let rel = newPath.trim().replace(/\\/g, "/");
    const partial = newKind === "partial", data = newKind === "data";
    if (!/\.(ya?ml|py)$/i.test(rel) && !(data && DATA_EXT.test(rel))) rel += ".yml";
    if (partial && !/\.ya?ml$/i.test(rel)) { setNote("A partial is a document: name it .yml."); return; }
    try {
      const r = await host.addToProject(joinPath(project.root, rel), { partial, data });
      setAdding(false);
      setNewPath("");
      const told = partial || data
        ? [...r.registered.map((l) => `Project config: ${l.replace(/`/g, "")}.`), `Include it with _include: ${partialName(r.path)}.`]
        .filter((l) => partial || !l.startsWith("Include"))
        : [];
      const message = [...told, ...r.notes].join(" ") || null;
      keptNote.current = message;
      await refresh();
      if (/\.ya?ml$/i.test(r.path)) {
        keptNote.current = message;
        onOpen(r.path, data ? { data: true, created: true } : { created: true });
      }
    } catch (e: any) {
      setNote(String(e?.message ?? e));
    }
  };

  /** What a rename or delete did to the project config, for the note under the buttons. */
  const told = (first: string, r: { changes: string[]; notes: string[] }) => statusText(first, r.changes, r.notes);
  const doRename = async (path: string, stem: string) => {
    setRenaming(null);
    if (!stem.trim() || stem.trim() === stemOf(path)) return;
    try {
      await beforeFileChange?.(path);
      const r = await host.renameFile(path, stem);
      const to = r.path;
      onRenamed?.(path, to);
      await refresh();
      setNote(told(`Renamed to ${baseOf(to)}.`, r));
      focusFile(to);
    } catch (e: any) {
      setNote(String(e?.message ?? e));
    }
  };
  const doDelete = async (path: string) => {
    setDeleting(null);
    try {
      await beforeFileChange?.(path);
      const r = await host.deleteFile(path);
      onDeleted?.(path);
      await refresh();
      setNote(told(`${baseOf(path)} ${r.trashed ? "moved to the trash" : "deleted"}.`, r));
    } catch (e: any) {
      setNote(String(e?.message ?? e));
    }
  };
  /** A note from the folder tree outlives the re-read that opening a moved document makes. */
  const treeNote = (n: string | null) => { keptNote.current = n; setNote(n); };

  // Making a partial a block, or taking a block out: ymprint changes `_blocks`, then the
  // open document is read again, so its schema has the block.
  const [blockForm, setBlockForm] = useState<{ rel: string; code: string } | null>(null);
  const blockChanged = (message: string) => {
    treeNote(message);
    refresh();
    window.dispatchEvent(new CustomEvent("ym:blocks-changed"));
  };
  const makeBlock = async (rel: string, code: string) => {
    const root = project?.root ?? null;
    if (!root) return;
    try {
      const r = await host.blockPartial(joinPath(root, rel), code.startsWith("_") ? code : "_" + code);
      setBlockForm(null);
      const params = r.params.length ? ` Its fields: ${r.params.join(", ")}.` : "";
      blockChanged(statusText(`${baseOf(rel)} is now the block ${r.code}: /${r.code.slice(1)} in any document.${params}`, r.changes, r.notes));
    } catch (e: any) {
      setNote(String(e?.message ?? e));
    }
  };
  const unblock = async (rel: string, code: string) => {
    const root = project?.root ?? null;
    if (!root) return;
    try {
      const r = await host.blockPartial(joinPath(root, rel), code, true);
      blockChanged(statusText(`${code} is no longer a block; ${baseOf(rel)} is still a partial.`, r.changes, r.notes));
    } catch (e: any) {
      setNote(String(e?.message ?? e));
    }
  };
  const focusFile = (path: string) => requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(`#project-pane .pj-file[data-path="${CSS.escape(path)}"]`)?.focus());

  /** A document in the pane: opens on click; F2 renames, Delete deletes, right click for both. */
  const fileEntry = (abs: string, label: string, title: string, extra?: React.ReactNode, disabled = false, data = false, maybeData = false) => {
    if (renaming === abs) {
      return <RenameField path={abs} onDone={(stem) => (stem === null ? (setRenaming(null), focusFile(abs)) : doRename(abs, stem))} />;
    }
    return (
      <>
        <button className="pj-file" data-path={abs} disabled={disabled} onClick={() => onOpen(abs, data ? { data: true } : maybeData ? { maybeData: true } : undefined)} title={title}
          onContextMenu={(e) => { e.preventDefault(); setDeleting(null); setMenu({ path: abs, x: e.clientX, y: e.clientY }); }}
          onKeyDown={(e) => {
            if (e.key === "F2") { setRenaming(abs); e.preventDefault(); e.stopPropagation(); }
            else if (e.key === "Delete") { setDeleting(abs); e.preventDefault(); e.stopPropagation(); }
            else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ path: abs, x: r.left + 24, y: r.bottom });
              e.preventDefault(); e.stopPropagation();
            }
          }}>
          {label}
        </button>
        {extra}
        {deleting === abs && (
          <div className="pj-confirm" role="alertdialog" aria-label={`Delete ${baseOf(abs)}?`}>
            <span>Delete {baseOf(abs)}?{project ? " It's taken out of the project config too, as ymproj remove does." : ""}{abs === docPath ? " It's open: it will be closed." : ""}</span>
            <button className="danger" autoFocus onClick={() => doDelete(abs)}
              onKeyDown={(e) => { if (e.key === "Escape") { setDeleting(null); focusFile(abs); } }}>Delete</button>
            <button onClick={() => { setDeleting(null); focusFile(abs); }}>Cancel</button>
          </div>
        )}
      </>
    );
  };
  const menuEl = menu && (
    <FileMenu x={menu.x} y={menu.y} onClose={() => { setMenu(null); focusFile(menu.path); }}
      items={[
        ["Rename", "F2", () => { setMenu(null); setRenaming(menu.path); }],
        ["Delete", "Del", () => { setMenu(null); setDeleting(menu.path); }],
      ]} />
  );

  // ↑ ↓ move between the documents in the pane, Home and End to the ends.
  const arrows = (e: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || (e.target as HTMLElement).closest("input")) return false;
    const all = Array.from((e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".pj-file:not(:disabled)"));
    if (!all.length) return false;
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1
      : i < 0 ? 0 : Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
    all[next].focus();
    e.preventDefault();
    return true;
  };

  if (!project && folder && listing) {
    const makeProject = async () => {
      try {
        const r = await host.initProject(folder);
        setNote(`Started the project ${r.config.split(/[\\/]/).pop()}.`);
        await refresh();
      } catch (e: any) {
        setNote(String(e?.message ?? e));
      }
    };
    const create = async () => {
      if (!newPath.trim()) return;
      try {
        const path = await host.newDocument(joinPath(folder, newPath.trim().replace(/\\/g, "/")));
        setAdding(false);
        setNewPath("");
        await refresh();
        onOpen(path, { created: true });
      } catch (e: any) {
        setNote(String(e?.message ?? e));
      }
    };
    const onFolderKey = (e: KeyboardEvent) => {
      if (arrows(e) || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest("input")) return;
      const k = e.key.toLowerCase();
      if (k === "n") setAdding(true);
      else if (k === "p") makeProject();
      else return;
      e.preventDefault();
    };
    const current = docPath && samePath(docPath);
    return (
      <nav className="project" id="project-pane" aria-label="Folder" tabIndex={-1} onKeyDown={onFolderKey} aria-keyshortcuts="N P">
        <header>
          <b title={folder}>{folder.split(/[\\/]/).filter(Boolean).pop()}</b>
          <button className="x" onClick={onClose} title="Hide (Ctrl B)">×</button>
        </header>
        <FolderTree host={host} root={listing.root} files={[...listing.files, ...(listing.others ?? [])]} dirs={dirsOf(listing)} docPath={docPath} inProject={false}
          isCurrent={(a) => Boolean(current && current(a))}
          fileInfo={(rel) => looseFile(rel, joinPath(listing.root, rel))}
          onNote={treeNote} onChanged={refresh} beforeChange={beforeFileChange} onMoved={onRenamed} onDelete={doDelete}
          toolbar={<>
            <button onClick={() => setAdding((a) => !a)} title="A new document in this folder"><FilePlusIcon /><u>N</u>ew</button>
            <button onClick={makeProject} title="Make this folder a ymprint project (P), as ymproj init: then ym build, and new documents registered" aria-label="Make it a project"><ProjectIcon /><u>P</u>roject</button>
            <button className="icon-only" onClick={refresh} title="Read the folder again" aria-label="Read the folder again"><RefreshIcon /></button>
          </>}>
          {adding && (
            <form className="pj-add" onSubmit={(e) => { e.preventDefault(); create(); }}>
              <input autoFocus placeholder="folder/name.yml" value={newPath} onChange={(e) => setNewPath(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setAdding(false)} />
              <small>In {folder}.</small>
            </form>
          )}
          <StatusBar note={note} hint={listing.files.some((f) => !PY.test(f)) ? "Not a ymprint project yet: its documents are listed here." : "Not a ymprint project yet, and no .yml documents in this folder."} />
        </FolderTree>
        {listing.truncated && <p className="pj-note">Only the first {listing.files.length} documents are listed.</p>}
        {menuEl}
      </nav>
    );
  }

  if (!project) {
    if (!note) return null;
    return (
      <nav className="project" id="project-pane" aria-label="Project" tabIndex={-1}>
        <header><b>Project</b><button className="x" onClick={onClose} title="Hide">×</button></header>
        <p className="pj-note">{note}</p>
      </nav>
    );
  }

  const steps = groupByFolder(project.steps);
  const inBuild = new Set(project.steps.map((s) => s.id));
  // The project's `_data` read from files (not made by a build step: those are steps
  // above). One outside the project's folder is likely shared: it opens read-only.
  const allSources = (project.sources ?? []).filter((x) => !x.produced).map((x) => {
    const rel = x.origin.replace(/^\.\//, "");
    const one = !/[*?[]|, /.test(rel);
    return { ...x, rel, shared: outsideRoot(rel), path: one ? resolvePath(project.root, rel) : null };
  });
  // ymprint 0.47.1+ says which are partials (documents, opened as cards); with an
  // older one they're all listed as data sources and told apart when opened.
  const slashed = (p: string) => p.replace(/\\/g, "/");
  const blockByAbs = new Map((project.blocks ?? []).filter((b) => b.code && b.path).map((b) => [slashed(b.path!), b]));
  const partialSources = allSources.filter((x) => x.partial === true);
  const dataSources = allSources.filter((x) => x.partial !== true);
  const sourceFiles = new Set(allSources.filter((x) => !x.shared).map((x) => x.rel));
  /** The Partials or Data sources list: name, file, and missing or shared */
  const sourceList = (kind: "partials" | "data", items: typeof allSources) => {
    if (!items.length) return null;
    const folded = kind === "data" ? dataFolded : partialsFolded;
    const known = items.some((x) => x.partial !== undefined);
    return (
      <>
        <button
          type="button"
          className="pj-others"
          aria-expanded={!folded}
          onClick={() => (kind === "data" ? foldData : foldPartials)(!folded)}
          title={kind === "data"
            ? "The project config's _data that are data: values documents read by name, edited as YAML. One outside the project's folder is shared with other projects, and opens read-only. Click to show or hide them."
            : "The project config's _data that are partials: content other documents include with _include, edited as documents. One outside the project's folder is shared, and opens read-only. Click to show or hide them."}
        >
          <span className="pj-fold" aria-hidden="true">{folded ? "▸" : "▾"}</span> {kind === "data" ? "Data sources" : "Partials"} <span className="pj-count">{items.length}</span>
        </button>
        <ul className="pj-list pj-data">
          {(folded ? items.filter((x) => x.path && current && current(x.path)) : items).map((x) => {
            const openable = Boolean(x.path) && x.exists;
            const why = !x.exists ? "\nIts file isn't there" : !x.path ? "\nMore than one file: open them from the Folders tab" : x.shared ? "\nOutside the project: shared, so it opens read-only" : "";
            const block = x.path ? blockByAbs.get(slashed(x.path)) : undefined;
            return (
              <li key={x.name} className={["pj-item", kind === "data" ? "data" : "document", x.path && current && current(x.path) ? "on" : ""].join(" ")}>
                <button className="pj-file" data-path={x.path ?? undefined} disabled={!openable} title={`${x.name}: ${x.rel}${why}`}
                  onClick={() => {
                    if (!x.path) return;
                    setSharedFrom(x.shared ? { path: x.path, root: project.root } : null);
                    // A partial is a document; data always opens as YAML (told by its text only with an older ymprint).
                    onOpen(x.path, kind === "partials" ? { shared: x.shared } : known ? { data: true, shared: x.shared } : { maybeData: true, shared: x.shared });
                  }}>
                  {x.name}
                </button>
                <span className="pj-src" title={x.rel}>{x.rel}</span>
                {!x.exists ? <span className="pj-status s-failed">missing</span>
                  : x.shared ? <span className="pj-status s-shared">shared</span>
                  : block?.code ? <span className="pj-status s-block" title={`The block ${block.code}`}>block</span> : <span />}
              </li>
            );
          })}
        </ul>
      </>
    );
  };
  const notBuilt = (listing?.files ?? []).filter((f) => !inBuild.has(f) && !sourceFiles.has(f));
  const others = notBuilt.filter((f) => !PY.test(f));
  const pyFiles = notBuilt.filter((f) => PY.test(f));
  const statusOf = (s: ProjectStep) => live[s.id]?.status ?? s.status;
  const current = docPath && samePath(docPath);

  const nDocs = project.steps.filter((x) => x.kind === "document").length;
  const nPartials = (project.sources ?? []).filter((x) => x.partial === true).length;
  const nData = (project.sources ?? []).length - nPartials;
  const nBlocks = (project.blocks ?? []).filter((b) => b.code).length;
  const summary = `${nDocs} document${nDocs === 1 ? "" : "s"} in the build, ${nPartials ? `${nPartials} partial${nPartials === 1 ? "" : "s"}, ` : ""}${nData} data source${nData === 1 ? "" : "s"}${nBlocks ? `, ${nBlocks} block${nBlocks === 1 ? "" : "s"}` : ""}.`;
  const statusBar = <StatusBar note={note} build={buildStatus(result, live, building)} problem={project.problem} hint={summary} />;
  const actionButtons = <>
    <button className="primary" onClick={() => build(false)} disabled={building} title="ym build: render what is out of date, in dependency order">
          <BuildIcon />{building ? "Building…" : <><u>B</u>uild</>}
        </button>
        <button onClick={() => build(true)} disabled={building} title="ym build --all: rebuild everything"><AllIcon /><u>A</u>ll</button>
        <button onClick={() => setAdding((a) => !a)} title="Add a document to the project, as ymproj add"><FilePlusIcon /><u>N</u>ew</button>
        <button className="icon-only" onClick={() => onOpen(project.config)} title="Edit the project config: house style, data sources, build" aria-label="Project config"><ConfigIcon /></button>
        <button className="icon-only" onClick={refresh} title="Read the project again" aria-label="Read the project again"><RefreshIcon /></button>
  </>;
  const addForm = (adding && (
        <form className="pj-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <div className="pj-kind" role="radiogroup" aria-label="What to make">
            {(["document", "partial", "data"] as const).map((k) => (
              <label key={k} title={k === "partial"
                ? "Content that documents include with _include: declared in _data by its file, not built"
                : k === "data" ? "Values documents read by name (YAML, CSV...): declared in _data by its file"
                : "A document ym build makes"}>
                <input type="radio" name="pj-kind" checked={newKind === k}
                  onChange={() => setNewKind(k)}
                  // On click, not change: choosing the kind already chosen keeps the name box's focus too.
                  onClick={() => newPathInput.current?.focus()} />
                {k === "document" ? "Document" : k === "partial" ? "Partial" : "Data"}
              </label>
            ))}
          </div>
          <input autoFocus ref={newPathInput} placeholder={newKind === "partial" ? "lib/name.yml" : newKind === "data" ? "data/name.yml" : "folder/name.yml"} value={newPath}
            onChange={(e) => setNewPath(e.target.value)} aria-label="New file"
            onKeyDown={(e) => e.key === "Escape" && setAdding(false)} />
          <small>{newKind === "partial"
            ? <>In {project.root}. Documents include it by its file's name: <code>_include: {partialName(newPath)}</code>.</>
            : newKind === "data"
            ? <>In {project.root}. Documents read it by its file's name: <code>{"{{ "}{partialName(newPath)}{" }}"}</code>.</>
            : <>In {project.root}. The project's naming rules apply.</>}</small>
        </form>
      ));

  // The Folders tab: every file listed, and the build steps (data files of any kind too).
  const stepByRel = new Map(project.steps.filter((s) => !s.id.startsWith("../")).map((s) => [s.id, s]));
  const treeFiles = [...new Set([...(listing?.files ?? []), ...(listing?.others ?? []), ...stepByRel.keys()])];
  // Data sources read from a file, by path: their rows say which name documents use.
  const sourceByRel = new Map((project.sources ?? []).filter((x) => !x.produced && x.origin).map((x) => [x.origin.replace(/^\.\//, ""), x.name]));
  const partialRels = new Set((project.sources ?? []).filter((x) => x.partial === true).map((x) => x.origin.replace(/^\.\//, "")));
  const inConfig = [...stepByRel.keys(), ...sourceByRel.keys()];
  const folderNote = (rel: string) => {
    const n = inConfig.filter((p) => p.startsWith(rel + "/")).length;
    return n ? `${n} in config` : "";
  };
  // Blocks made from partials (`_blocks`, ymprint 0.46+), by the partial's path.
  const rootSlash = project.root.replace(/\\/g, "/").replace(/\/$/, "") + "/";
  const blockByRel = new Map((project.blocks ?? []).filter((b) => b.code && b.path).map((b) => [b.path!.replace(/\\/g, "/").replace(rootSlash, ""), b]));
  const blockActions = (rel: string): [string, string, () => void][] => {
    if (!/\.ya?ml$/i.test(rel) || stepByRel.get(rel)?.kind === "document" || /\.ymprint\.ya?ml$/i.test(rel)) return [];
    const block = blockByRel.get(rel);
    return block
      ? [["Stop using as block", "", () => unblock(rel, block.code!)]]
      : [["Use as block…", "", () => setBlockForm({ rel, code: defaultCode(rel) })]];
  };
  const treeInfo = (rel: string): TreeFile => ({ ...treeInfoOf(rel), actions: blockActions(rel) });
  const treeInfoOf = (rel: string): TreeFile => {
    const abs = joinPath(project.root, rel);
    const s = stepByRel.get(rel);
    const source = sourceByRel.get(rel);
    const block = blockByRel.get(rel);
    if (!s && block) {
      return {
        open: () => onOpen(abs, { maybeData: true }), kind: "document",
        title: `${rel}\nThe block ${block.code}${block.params.length ? `: ${block.params.join(", ")}` : ""}${block.problem ? `\n${block.problem}` : ""}`,
        badge: <span className={block.problem ? "pj-role bad" : "pj-role block"}>block: {block.code}</span>,
      };
    }
    if (!s && source && partialRels.has(rel)) {
      return { open: () => onOpen(abs), kind: "document", title: `${rel}\nA partial, in _data as ${source}`, badge: <span className="pj-role">partial: {source}</span> };
    }
    if (!s && source) {
      return {
        open: TEXT_DATA.test(rel) ? () => onOpen(abs, { maybeData: true }) : null, kind: "data", title: `${rel}\nIn _data as ${source}`,
        badge: <span className="pj-role">data: {source}</span>,
      };
    }
    if (!s) return looseFile(rel, abs);
    const status = statusOf(s);
    const inert = s.kind !== "document" && !(s.kind === "data" && TEXT_DATA.test(s.path)) && !PY.test(s.path);
    return {
      kind: s.kind === "document" ? "document" : s.kind === "data" ? "data" : PY.test(rel) ? "python" : "other",
      open: inert ? null : () => onOpen(s.path, s.kind === "data" ? { data: true } : undefined),
      title: [s.id, s.reasons.join("; ")].filter(Boolean).join("\n"),
      badge: <span className={`pj-status s-${status.replace(/\s+/g, "-")}`}>{STATUS_LABEL[status] ?? status}</span>,
    };
  };

  // With focus in the pane (Ctrl 8), single letters run its buttons: b, a, n.
  const onKey = (e: KeyboardEvent) => {
    if (arrows(e) || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest("input, textarea")) return;
    const k = e.key.toLowerCase();
    if (k === "b") build(false);
    else if (k === "a") build(true);
    else if (k === "n") setAdding(true);
    else return;
    e.preventDefault();
  };

  return (
    <nav className="project" id="project-pane" aria-label="Project" tabIndex={-1} onKeyDown={onKey}
      aria-keyshortcuts="B A N">
      <header>
        <b title={project.config}>{project.name.replace(/\.ymprint\.ya?ml$/, "")}</b>
        <button className="x" onClick={onClose} title="Hide the project">×</button>
      </header>
      <div className="pj-tabs" role="tablist" aria-label="Show">
        {(["project", "folders"] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? "on" : ""} onClick={() => showView(v)}
            title={v === "project" ? "What ym build makes, and its status" : "The project's folders: make, rename and move folders and files"}>
            {v === "project" ? "Project" : "Folders"}
          </button>
        ))}
      </div>
      {view === "folders" ? (
        <FolderTree host={host} root={project.root} files={treeFiles} dirs={dirsOf(listing, treeFiles)} docPath={docPath} inProject
          isCurrent={(a) => Boolean(current && current(a))} fileInfo={treeInfo} folderNote={folderNote}
          onNote={treeNote} onChanged={refresh} beforeChange={beforeFileChange} onMoved={onRenamed} onDelete={doDelete}
          toolbar={actionButtons}>
          {addForm}
          {blockForm && (
            <form className="pj-block-form" onSubmit={(e) => { e.preventDefault(); makeBlock(blockForm.rel, blockForm.code); }}>
              <label>Use <b>{baseOf(blockForm.rel)}</b> as the block
                <input autoFocus value={blockForm.code} aria-label="The block's code" spellCheck={false}
                  onChange={(e) => setBlockForm({ ...blockForm, code: e.target.value.replace(/[^A-Za-z0-9_]/g, "") })}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); setBlockForm(null); } }} />
              </label>
              <button type="submit" className="primary">Make block</button>
              <button type="button" onClick={() => setBlockForm(null)}>Cancel</button>
              <p className="pj-hint">Its <code>_vars</code> become the block's fields. Letters and digits after the underscore.</p>
            </form>
          )}
          {statusBar}
        </FolderTree>
      ) : <>
      <div className="pj-actions">{actionButtons}</div>
      {addForm}
      {statusBar}
      <ul className="pj-list">
        {steps.map(([dir, items]) => (
          <li key={dir || "."} className="pj-dir">
            {dir && <span className="pj-dirname">{dir}/</span>}
            <ul>
              {items.map((s) => {
                const status = statusOf(s);
                const step = live[s.id] ?? result?.steps.find((x) => x.step === s.id);
                const failed = status === "failed";
                return (
                  <li key={s.id} className={["pj-item", current && current(s.path) ? "on" : "", s.kind].join(" ")}>
                    {fileEntry(s.path, s.id.split("/").pop()!, [s.id, s.reasons.join("; ")].filter(Boolean).join("\n"),
                      <span className={`pj-status s-${status.replace(/\s+/g, "-")}`}>{STATUS_LABEL[status] ?? status}</span>,
                      s.kind !== "document" && !(s.kind === "data" && TEXT_DATA.test(s.path)) && !PY.test(s.path), s.kind === "data")}
                    {failed && step && (
                      <button className="pj-why" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? "hide" : "why"}</button>
                    )}
                    {failed && step && open === s.id && (
                      <pre className="pj-error">{step.error?.text || step.failures.join("\n") || step.detail || "Failed"}</pre>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      {sourceList("partials", partialSources)}
      {sourceList("data", dataSources)}
      {others.length > 0 && (
        <>
          <button
            type="button"
            className="pj-others"
            aria-expanded={!othersFolded}
            onClick={() => foldOthers(!othersFolded)}
            title="Documents in the project folder that ym build doesn't make: + New registers new ones, or add them to _build in the project config. Click to show or hide them."
          >
            <span className="pj-fold" aria-hidden="true">{othersFolded ? "▸" : "▾"}</span> Not in the build <span className="pj-count">{others.length}</span>
          </button>
          <ul className="pj-list">
            {/* Folded: only the open document, if it is one of them. */}
            {groupPaths(othersFolded ? others.filter((f) => Boolean(current && current(joinPath(project.root, f)))) : others).map(([dir, files]) => (
              <li key={dir || "."} className="pj-dir">
                {dir && <span className="pj-dirname">{dir}/</span>}
                <ul>
                  {files.map((f) => {
                    const abs = joinPath(project.root, f);
                    return (
                      <li key={f} className={["pj-item", current && current(abs) ? "on" : "", "document"].join(" ")}>
                        {fileEntry(abs, f.split("/").pop()!, f, undefined, false, false, true)}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
      {pyFiles.length > 0 && (
        <>
          <button
            type="button"
            className="pj-others"
            aria-expanded={!pyFolded}
            onClick={() => foldPy(!pyFolded)}
            title="The project's Python files that aren't build steps: modules a document's _py can import. Click one to edit it."
          >
            <span className="pj-fold" aria-hidden="true">{pyFolded ? "▸" : "▾"}</span> Python files <span className="pj-count">{pyFiles.length}</span>
          </button>
          <ul className="pj-list">
            {groupPaths(pyFolded ? pyFiles.filter((f) => Boolean(current && current(joinPath(project.root, f)))) : pyFiles).map(([dir, files]) => (
              <li key={dir || "."} className="pj-dir">
                {dir && <span className="pj-dirname">{dir}/</span>}
                <ul>
                  {files.map((f) => {
                    const abs = joinPath(project.root, f);
                    return (
                      <li key={f} className={["pj-item", current && current(abs) ? "on" : "", "python"].join(" ")}>
                        {fileEntry(abs, f.split("/").pop()!, f)}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
      </>}
      {menuEl}
    </nav>
  );
}

/** Folders of a listing (an older host gives none: those that hold its files). */
function dirsOf(listing: { dirs?: string[]; files: string[] } | null, files: string[] = listing?.files ?? []): string[] {
  const parent = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const out = new Set(listing?.dirs ?? []);
  for (const f of files) for (let d = parent(f); d; d = parent(d)) out.add(d);
  return [...out];
}

/** Data files YmStudio edits as text. */
const TEXT_DATA = /\.(ya?ml|json|csv|toml|txt)$/i;
const PY = /\.py$/i;
const CONFIG = /\.ymprint\.ya?ml$/i;
const DATA_EXT = /\.(ya?ml|json|csv|toml|txt|xlsx)$/i;
const baseOf = (p: string) => p.split(/[\\/]/).pop() ?? p;
/** A block's code from its partial's name: `beam-check.yml` -> `_beamcheck`. */
const defaultCode = (rel: string) => "_" + (baseOf(rel).replace(/\.ya?ml$/i, "").replace(/[^A-Za-z0-9]/g, "") || "block");
const OTHERS_FOLDED = "ym.othersFolded";
const extOf = (p: string) => { const b = baseOf(p); const i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; };
const stemOf = (p: string) => { const b = baseOf(p); return b.slice(0, b.length - extOf(p).length); };

/** The name without its extension, which stays as it is (shown, not editable). */
function RenameField({ path, onDone }: { path: string; onDone: (stem: string | null) => void }) {
  const [stem, setStem] = useState(stemOf(path));
  const done = useRef(false);
  const finish = (v: string | null) => { if (!done.current) { done.current = true; onDone(v); } };
  return (
    <form className="pj-rename" onSubmit={(e) => { e.preventDefault(); finish(stem); }}>
      <input autoFocus value={stem} aria-label={`New name for ${baseOf(path)}`} onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setStem(e.target.value.replace(/[\\/]/g, ""))}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); finish(null); } }}
        onBlur={() => finish(stem)} />
      <span className="pj-ext">{extOf(path)}</span>
    </form>
  );
}

/** A small menu at the pointer: ↑ ↓ and Enter, Esc closes, a click outside closes. */
function FileMenu({ x, y, items, onClose }: { x: number; y: number; items: [string, string, () => void][]; onClose: () => void }) {
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("button")?.focus();
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: KeyboardEvent) => {
    const all = Array.from(box.current?.querySelectorAll<HTMLElement>("button") ?? []);
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
    else if (e.key === "Escape" || e.key === "Tab") onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <ul className="pj-menu" role="menu" ref={box} style={{ left: x, top: y }} onKeyDown={onKey}>
      {items.map(([label, keys, run]) => (
        <li key={label} role="none"><button role="menuitem" onClick={run}>{label}<kbd>{keys}</kbd></button></li>
      ))}
    </ul>
  );
}

/** What the last build did, for the status bar. */
function buildStatus(result: BuildResult | null, live: Record<string, BuildStep>, building: boolean): { text: string; tone: "busy" | "ok" | "bad" } | null {
  if (building) {
    const n = Object.values(live).length;
    return { text: `Building… ${n} step${n === 1 ? "" : "s"} done`, tone: "busy" };
  }
  if (!result) return null;
  if (result.error && !result.steps.length) {
    const full = result.error.text || result.error.message || "";
    return { text: `✗ The build failed: ${full.trim().split("\n")[0]}${DETAIL}${full}`, tone: "bad" };
  }
  const c = result.counts ?? {};
  const parts = [`${c.built ?? 0} built`, `${c["up-to-date"] ?? 0} up to date`, ...(c.failed ? [`${c.failed} failed (why: on each)`] : [])];
  return { text: `${result.ok ? "✓" : "✗"} ${parts.join(", ")}${result.seconds != null ? ` in ${result.seconds.toFixed(1)} s` : ""}`, tone: result.ok ? "ok" : "bad" };
}

/**
 * The pane's status, always two lines high so the list below never moves: the last
 * note, else the build, else a problem with the project, else a hint. A long message
 * shows its short form (statusText); the full text is on hover.
 */
function StatusBar({ note, build, problem, hint }: { note: string | null; build?: { text: string; tone: string } | null; problem?: string | null; hint?: string }) {
  const [text, tone] = note ? [note, "note"] : build ? [build.text, build.tone] : problem ? [problem, "warn"] : [hint ?? "", "hint"];
  const [short, full] = text.includes(DETAIL) ? text.split(DETAIL) : [text, text];
  return (
    <p className={`pj-status-bar t-${tone}`} role="status" aria-live="polite" title={full || undefined}>
      {short}
    </p>
  );
}

function groupByFolder(steps: ProjectStep[]): [string, ProjectStep[]][] {
  const groups = new Map<string, ProjectStep[]>();
  for (const s of steps) {
    const dir = s.id.includes("/") ? s.id.slice(0, s.id.lastIndexOf("/")) : "";
    groups.set(dir, [...(groups.get(dir) ?? []), s]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
}

function groupPaths(files: string[]): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const f of files) {
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
    groups.set(dir, [...(groups.get(dir) ?? []), f]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
}

/** Compares paths as the OS would (Windows: any separator, any case). */
function samePath(a: string) {
  const norm = (p: string) => (/^[A-Za-z]:/.test(p) ? p.replace(/\//g, "\\").toLowerCase() : p);
  const na = norm(a);
  return (b: string) => norm(b) === na;
}

/** The name a partial at 'path' gets, as ymprint makes it from the file's name: `lib/mr-calc.yml` is `mr_calc`. */
export function partialName(path: string): string {
  const stem = (path.trim().split(/[\\/]/).pop() ?? "").replace(/\.[^.]*$/, "");
  const name = stem.replace(/[^\p{L}\p{N}_]/gu, "_");
  return !name ? "name" : /^\d/.test(name) ? `_${name}` : name;
}
