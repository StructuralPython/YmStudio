/**
 * The bridge between the page and the main process. Only plain data crosses it
 * (strings, bytes); src/host/electronHost.ts turns it into the editor's Host.
 */
import { contextBridge, ipcRenderer } from "electron";

const docArg = process.argv.find((a) => a.startsWith("--ym-doc="))?.slice("--ym-doc=".length);
const invoke = (name: string, ...args: unknown[]) => ipcRenderer.invoke(`ym:${name}`, ...args);

contextBridge.exposeInMainWorld("ymBridge", {
  initial: () => invoke("initial", docArg),
  pick: () => invoke("pick"),
  open: (path: string) => invoke("open", path),
  save: (path: string, text: string) => invoke("save", path, text),
  schema: (doc: string) => invoke("schema", doc),
  fonts: (doc: string) => invoke("fonts", doc),
  image: (doc: string, bytes: Uint8Array, mime: string, name?: string) => invoke("image", doc, bytes, mime, name),
  apps: () => invoke("apps"),
  drawing: (doc: string, source: string) => invoke("drawing", doc, source),
  saveDrawing: (doc: string, svg: string, source?: string) => invoke("save-drawing", doc, svg, source),
  drawingRequest: (doc: string, source: string | null, what: string, args: Record<string, unknown>) => invoke("drawing-request", doc, source, what, args),
  render: (doc: string, text?: string) => invoke("render", doc, text),
  lastRender: (doc: string) => invoke("last-render", doc),
  pickFolder: (purpose?: string) => invoke("pick-folder", purpose),
  newDoc: (at?: string) => invoke("new", at),
  pickSaveAs: (from: string, folder?: string | null) => invoke("pick-save-as", from, folder),
  saveAs: (from: string, to: string, text: string) => invoke("save-as", from, to, text),
  discard: (path: string) => invoke("discard", path),
  listFolder: (path: string) => invoke("list-folder", path),
  completePython: (doc: string, source: string, line: number, column: number) => invoke("complete-python", doc, source, line, column),
  signaturePython: (doc: string, source: string, line: number, column: number) => invoke("signature-python", doc, source, line, column),
  renameFile: (path: string, stem: string) => invoke("rename-file", path, stem),
  deleteFile: (path: string) => invoke("delete-file", path),
  createFolder: (path: string) => invoke("create-folder", path),
  movePath: (path: string, to: string) => invoke("move-path", path, to),
  blockChoices: (doc: string, code: string, value: unknown) => invoke("block-choices", doc, code, value),
  blockPartial: (path: string, code: string, remove?: boolean) => invoke("block-partial", path, code, Boolean(remove)),
  initProject: (folder: string) => invoke("init-project", folder),
  recent: () => invoke("recent"),
  project: (path: string) => invoke("project", path),
  projectAdd: (path: string, partial?: boolean, data?: boolean) => invoke("project-add", path, partial, data),
  // Each finished step comes as an event tagged with this build's token.
  projectBuild: (path: string, all: boolean, onStep: (s: unknown) => void) => {
    const token = `${Date.now()}-${Math.random()}`;
    const listener = (_e: unknown, t: string, step: unknown) => t === token && onStep(step);
    ipcRenderer.on("ym:build-step", listener);
    return invoke("project-build", path, all, token).finally(() => ipcRenderer.removeListener("ym:build-step", listener));
  },
  vars: (doc: string, text: string) => invoke("vars", doc, text),
  partial: (doc: string, ref: string) => invoke("partial", doc, ref),
  imageUrl: (doc: string, url: string) => invoke("image-url", doc, url),
  about: () => invoke("about"),
  settingsGet: () => invoke("settings-get"),
  settingsSet: (s: { ymSource?: string; ymCommand?: string; ymPython?: string }) => invoke("settings-set", s),
  envStatus: () => invoke("env-status"),
  // Each line of the set-up's output comes as an event tagged with this run's token.
  envBuild: (how: "tested" | "latest" | "repair", onLine: (line: string) => void) => {
    const token = `${Date.now()}-${Math.random()}`;
    const listener = (_e: unknown, t: string, line: string) => t === token && onLine(line);
    ipcRenderer.on("ym:env-line", listener);
    return invoke("env-build", how, token).finally(() => ipcRenderer.removeListener("ym:env-line", listener));
  },
  envCancel: () => invoke("env-cancel"),
  envOptions: (o: { extras: string[]; indexUrl: string }) => invoke("env-options", o),
  launcherInstall: () => invoke("launcher-install"),
  launcherRemove: () => invoke("launcher-remove"),
  envUndo: () => invoke("env-undo"),
  envRemove: () => invoke("env-remove"),
  logSet: (enabled: boolean) => invoke("log-set", enabled),
  logOpen: () => invoke("log-open"),
  onMenu: (fn: (action: string) => void) => ipcRenderer.on("ym:menu", (_e, action) => fn(action)),
  onYmChanged: (fn: () => void) => {
    const listener = () => fn();
    ipcRenderer.on("ym:changed", listener);
    return () => ipcRenderer.removeListener("ym:changed", listener);
  },
});
