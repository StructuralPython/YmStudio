/**
 * The project around the open document (a `*.ymprint.yml` at or above it): its
 * documents and scripts with what `ym build` would do with each, a way to add a
 * document as `ymproj add` does, and `ym build` with each step's result as it
 * finishes. Everything goes through the ym command's daemon (ymprint 0.22+).
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { BuildResult, BuildStep, Host, ProjectInfo, ProjectStep } from "../host/host";
import { joinPath } from "../core/paths";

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

export function ProjectPanel({ host, docPath, folder, onOpen, refreshKey, focusRequest = 0, onClose }: {
  host: Host;
  /** The open document, if any */
  docPath: string | null;
  /** A project folder opened without a document */
  folder: string | null;
  onOpen: (path: string) => void;
  /** Bumped after a save, so statuses are read again */
  refreshKey: number;
  /** Bumped to focus the first document once the pane has loaded */
  focusRequest?: number;
  onClose: () => void;
}) {
  const [project, setProject] = useState<Project | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [live, setLive] = useState<Record<string, BuildStep>>({});
  const [result, setResult] = useState<BuildResult | null>(null);
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  // An opened project (folder) wins over the project around the document, as in VS Code.
  const where = folder ?? docPath;
  // A folder that isn't a ymprint project: its documents, to open, and a way to make it one.
  const [listing, setListing] = useState<{ root: string; files: string[]; truncated: boolean } | null>(null);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    if (!where) return;
    const n = ++seq.current;
    try {
      const p = await host.project(where);
      if (n !== seq.current) return;
      if (p.root) {
        setProject(p as Project);
        setNote(null);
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
    (pane?.querySelector<HTMLElement>(".pj-file:not(:disabled)") ?? pane)?.focus();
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
    if (!/\.(ya?ml|py)$/i.test(rel)) rel += ".yml";
    try {
      const r = await host.addToProject(joinPath(project.root, rel));
      setAdding(false);
      setNewPath("");
      await refresh();
      if (/\.ya?ml$/i.test(r.path)) onOpen(r.path);
      setNote(r.notes.length ? r.notes.join(" ") : null);
    } catch (e: any) {
      setNote(String(e?.message ?? e));
    }
  };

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
        onOpen(path);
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
    const groups = groupPaths(listing.files);
    const current = docPath && samePath(docPath);
    return (
      <nav className="project" id="project-pane" aria-label="Folder" tabIndex={-1} onKeyDown={onFolderKey} aria-keyshortcuts="N P">
        <header>
          <b title={folder}>{folder.split(/[\\/]/).filter(Boolean).pop()}</b>
          <button className="x" onClick={onClose} title="Hide (Ctrl B)">×</button>
        </header>
        <div className="pj-actions">
          <button onClick={() => setAdding((a) => !a)} title="A new document in this folder">+ <u>N</u>ew</button>
          <button onClick={makeProject} title="Start a ymprint project here, as ymproj init: then ym build, and new documents registered">Make it a <u>p</u>roject</button>
          <button onClick={refresh} title="Read the folder again">↻</button>
        </div>
        {adding && (
          <form className="pj-add" onSubmit={(e) => { e.preventDefault(); create(); }}>
            <input autoFocus placeholder="folder/name.yml" value={newPath} onChange={(e) => setNewPath(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setAdding(false)} />
            <small>In {folder}.</small>
          </form>
        )}
        <p className="pj-note">Not a ymprint project yet: its documents are listed here.</p>
        {note && <p className="pj-note">{note}</p>}
        {!listing.files.length && <p className="pj-note">No .yml documents in this folder.</p>}
        <ul className="pj-list">
          {groups.map(([dir, files]) => (
            <li key={dir || "."} className="pj-dir">
              {dir && <span className="pj-dirname">{dir}/</span>}
              <ul>
                {files.map((f) => {
                  const abs = joinPath(folder, f);
                  return (
                    <li key={f} className={["pj-item", current && current(abs) ? "on" : "", "document"].join(" ")}>
                      <button className="pj-file" onClick={() => onOpen(abs)} title={f}>{f.split("/").pop()}</button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
        {listing.truncated && <p className="pj-note">Only the first {listing.files.length} documents are listed.</p>}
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
  const others = (listing?.files ?? []).filter((f) => !inBuild.has(f));
  const statusOf = (s: ProjectStep) => live[s.id]?.status ?? s.status;
  const current = docPath && samePath(docPath);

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
      <div className="pj-actions">
        <button className="primary" onClick={() => build(false)} disabled={building} title="ym build: render what is out of date, in dependency order">
          {building ? "Building…" : <><u>B</u>uild</>}
        </button>
        <button onClick={() => build(true)} disabled={building} title="ym build --all: rebuild everything"><u>A</u>ll</button>
        <button onClick={() => setAdding((a) => !a)} title="Add a document to the project, as ymproj add">+ <u>N</u>ew</button>
        <button onClick={() => onOpen(project.config)} title="Edit the project config: house style, data sources, build">Config</button>
        <button onClick={refresh} title="Read the project again">↻</button>
      </div>
      {adding && (
        <form className="pj-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input autoFocus placeholder="folder/name.yml" value={newPath} onChange={(e) => setNewPath(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setAdding(false)} />
          <small>In {project.root}. The project's naming rules apply.</small>
        </form>
      )}
      {project.problem && <p className="pj-note warn">{project.problem}</p>}
      {note && <p className="pj-note">{note}</p>}
      {(result || building) && <BuildSummary result={result} live={live} building={building} />}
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
                    <button className="pj-file" disabled={s.kind !== "document"} onClick={() => onOpen(s.path)}
                      title={[s.id, s.reasons.join("; ")].filter(Boolean).join("\n")}>
                      {s.id.split("/").pop()}
                    </button>
                    <span className={`pj-status s-${status.replace(/\s+/g, "-")}`}>{STATUS_LABEL[status] ?? status}</span>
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
      {others.length > 0 && (
        <>
          <p className="pj-others" title="Documents in the project folder that ym build doesn't make: + New registers new ones, or add them to _build in the project config">Not in the build</p>
          <ul className="pj-list">
            {groupPaths(others).map(([dir, files]) => (
              <li key={dir || "."} className="pj-dir">
                {dir && <span className="pj-dirname">{dir}/</span>}
                <ul>
                  {files.map((f) => {
                    const abs = joinPath(project.root, f);
                    return (
                      <li key={f} className={["pj-item", current && current(abs) ? "on" : "", "document"].join(" ")}>
                        <button className="pj-file" onClick={() => onOpen(abs)} title={f}>{f.split("/").pop()}</button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
    </nav>
  );
}

function BuildSummary({ result, live, building }: { result: BuildResult | null; live: Record<string, BuildStep>; building: boolean }) {
  if (building) {
    const done = Object.values(live);
    return <p className="pj-build busy">Building… {done.length} step{done.length === 1 ? "" : "s"} done</p>;
  }
  if (!result) return null;
  if (result.error && !result.steps.length) return <pre className="pj-error">{result.error.text || result.error.message}</pre>;
  const c = result.counts ?? {};
  const parts = [`${c.built ?? 0} built`, `${c["up-to-date"] ?? 0} up to date`, ...(c.failed ? [`${c.failed} failed`] : [])];
  return (
    <p className={result.ok ? "pj-build ok" : "pj-build bad"}>
      {result.ok ? "✓" : "✗"} {parts.join(", ")}{result.seconds != null ? ` in ${result.seconds.toFixed(1)} s` : ""}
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
