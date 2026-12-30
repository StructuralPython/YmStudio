import type { Host } from "./host";

/** The host over HTTP, served by `server/dev-host.ts` (Vite proxies /api to it). */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/${path}`, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
}

const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
// Recently opened documents, kept in the browser (the desktop app keeps its own list).
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem("ym.recent") ?? "[]"); } catch { return []; } };
function remember(path: string) {
  try { localStorage.setItem("ym.recent", JSON.stringify([path, ...recent().filter((p) => p !== path)].slice(0, 20))); } catch { /* not kept */ }
}
const post = <T,>(path: string, data: unknown) =>
  call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });

export const httpHost: Host = {
  kind: "http",
  about: () => call("about"),
  async initialDocument() {
    const fromUrl = new URLSearchParams(location.search).get("doc");
    if (fromUrl) return fromUrl;
    return (await call<{ path: string | null }>("initial")).path;
  },
  async pickDocument() {
    return prompt("Path of a .yml document to open:");
  },
  async openDocument(path) {
    const doc = await call<{ path: string; text: string; untitled?: boolean }>(`open?${q({ path })}`);
    remember(doc.path);
    return doc;
  },
  saveDocument: (path, text) =>
    call("save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, text }) }),
  loadSchema: (docPath) => call(`schema?${q({ doc: docPath })}`),
  listFonts: (docPath) => call(`fonts?${q({ doc: docPath })}`),
  saveImage: (docPath, data, name) =>
    call(`image?${q({ doc: docPath, mime: data.type, ...(name ? { name } : {}) })}`, { method: "POST", body: data }),
  assetUrl: (docPath, source) => `/api/asset?${q({ doc: docPath, source })}`,
  apps: () => call("apps"),
  readDrawing: async (docPath, source) => (await call<{ svg: string | null }>(`drawing?${q({ doc: docPath, source })}`)).svg,
  saveDrawing: (docPath, svg, source) => post("save-drawing", { doc: docPath, svg, source: source ?? null }),
  drawingRequest: (docPath, source, what, args) => post("drawing-request", { doc: docPath, source, what, args }),
  saveImageFromUrl: (docPath, url) =>
    call("image-url", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doc: docPath, url }) }),
  inspectVars: (docPath, text) =>
    call("vars", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doc: docPath, text }) }),
  partialInfo: (docPath, ref) =>
    call("partial", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doc: docPath, ref }) }),
  renderPdf: (docPath, opts) =>
    call("render", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doc: docPath, text: opts?.text }) }),
  lastRender: (docPath) => post("last-render", { doc: docPath }),
  async pickFolder(purpose) {
    return prompt(purpose === "new-project" ? "Folder for the new project (made if needed):" : "Path of the project folder to open:");
  },
  newDocument: (at) => post("new", { at }),
  completePython: (doc, source, line, column) => post("complete-python", { doc, source, line, column }),
  signaturePython: (doc, source, line, column) => post("signature-python", { doc, source, line, column }),
  renameFile: (path, stem) => post("rename-file", { path, stem }),
  deleteFile: (path) => post("delete-file", { path }),
  createFolder: (path) => post("create-folder", { path }),
  movePath: (path, to) => post("move-path", { path, to }),
  blockChoices: (doc, code, value) => post("block-choices", { doc, code, value }),
  blockPartial: (path, code, remove) => post("block-partial", { path, code, remove: Boolean(remove) }),
  async pickSaveAs(from) {
    return prompt("Save the document as (full path):", from);
  },
  async saveDocumentAs(from, to, text) {
    const r = await post<{ path: string; savedAt: string; copied: string[] }>("save-as", { from, to, text });
    remember(r.path);
    return r;
  },
  discardUntitled: (path) => post("discard", { path }),
  listFolder: (path) => call(`list-folder?${q({ path })}`),
  initProject: (folder) => post("init-project", { folder }),
  recentDocuments: async () => recent(),
  project: (path) => call(`project?${q({ path })}`),
  addToProject: (path, opts) =>
    call("project-add", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, partial: !!opts?.partial, data: !!opts?.data }) }),
  async buildProject(path, onStep, all) {
    const r = await call<any>("project-build", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, all }) });
    for (const s of r.steps ?? []) onStep(s);
    return r;
  },
};
