import type { AboutInfo, BundledApp, FontInfo, Host } from "./host";

/** What electron/preload.ts exposes: plain data only. */
export interface YmBridge {
  initial(): Promise<string | null>;
  pick(): Promise<string | null>;
  open(path: string): Promise<{ path: string; text: string }>;
  save(path: string, text: string): Promise<{ path: string; savedAt: string }>;
  schema(doc: string): Promise<{ schema: any; from: string }>;
  fonts(doc: string): Promise<FontInfo[]>;
  image(doc: string, bytes: Uint8Array, mime: string, name?: string): Promise<{ source: string }>;
  apps(): Promise<BundledApp[]>;
  drawing(doc: string, source: string): Promise<string | null>;
  saveDrawing(doc: string, svg: string, source?: string): Promise<{ source: string }>;
  drawingRequest(doc: string, source: string | null, what: string, args: Record<string, unknown>): Promise<unknown>;
  render(doc: string, text?: string): Promise<any>;
  lastRender(doc: string): Promise<any>;
  pickFolder(purpose?: string): Promise<string | null>;
  newDoc(at?: string): Promise<string>;
  pickSaveAs(from: string, folder?: string | null): Promise<string | null>;
  saveAs(from: string, to: string, text: string): Promise<any>;
  discard(path: string): Promise<void>;
  listFolder(path: string): Promise<any>;
  completePython(doc: string, source: string, line: number, column: number): Promise<any>;
  signaturePython(doc: string, source: string, line: number, column: number): Promise<any>;
  renameFile(path: string, stem: string): Promise<{ path: string; changes: string[]; notes: string[] }>;
  deleteFile(path: string): Promise<{ trashed: boolean; changes: string[]; notes: string[] }>;
  createFolder(path: string): Promise<{ path: string }>;
  movePath(path: string, to: string): Promise<{ path: string; changes: string[]; notes: string[] }>;
  blockChoices(doc: string, code: string, value: unknown): Promise<{ fields: Record<string, { choices: { value: unknown; label: string }[]; note: string | null }>; error: string | null }>;
  blockPartial(path: string, code: string, remove?: boolean): Promise<{ code: string; source: string; params: string[]; changes: string[]; notes: string[] }>;
  initProject(folder: string): Promise<any>;
  recent(): Promise<string[]>;
  project(path: string): Promise<any>;
  projectAdd(path: string, partial?: boolean, data?: boolean): Promise<any>;
  projectBuild(path: string, all: boolean, onStep: (s: any) => void): Promise<any>;
  vars(doc: string, text: string): Promise<any>;
  partial(doc: string, ref: string): Promise<any>;
  imageUrl(doc: string, url: string): Promise<{ source: string }>;
  about(): Promise<AboutInfo>;
  settingsGet(): Promise<SettingsState>;
  settingsSet(s: ToolChoice): Promise<SettingsState>;
  envStatus(): Promise<EnvStatus>;
  envBuild(how: "tested" | "latest" | "repair", onLine: (line: string) => void): Promise<EnvStatus | { error: string; status: EnvStatus }>;
  envCancel(): Promise<boolean>;
  envOptions(o: { extras: string[]; indexUrl: string }): Promise<EnvStatus>;
  launcherInstall(): Promise<EnvStatus & { launcherOnPath: boolean }>;
  launcherRemove(): Promise<EnvStatus>;
  envUndo(): Promise<EnvStatus>;
  envRemove(): Promise<EnvStatus>;
  logSet(enabled: boolean): Promise<LogState>;
  logOpen(): Promise<string>;
  onMenu(fn: (action: string) => void): void;
  /** The ymprint in use changed; returns a function that stops listening. */
  onYmChanged?(fn: () => void): () => void;
}

/** Which ymprint to use: one found on this computer (by its path), a command or app, or YmStudio's own. */
export interface ToolChoice {
  ymSource?: "system" | "command" | "bundled";
  ymCommand?: string;
  ymPython?: string;
}

export interface SettingsState {
  settings: ToolChoice;
  detected: { ym: string; python: string; version: string | null; error: string | null; jedi: string | null };
  log: LogState;
  /** The ym commands found on this computer. */
  candidates: string[];
  /** The chosen ym's path, when it has gone. */
  missing: string | null;
  /** How to upgrade the ymprint in use, when it works. */
  upgrade: string | null;
  /** The uv YmStudio carries, for setting up its own ymprint; null when it has none. */
  bundledUv: { path: string; version: string | null } | null;
}

/** YmStudio's own ymprint: whether it's set up, and what it was built from. */
export interface EnvStatus {
  home: string;
  uv: { path: string; version: string | null } | null;
  current: {
    env: string; ym: string | null; ymprint: string | null; mode: "tested" | "latest"; builtBy: string; builtAt: string;
    previous: string | null; extras: string[]; indexUrl: string | null;
  } | null;
  building: boolean;
  /** Another YmStudio's process id, while it sets up ymprint. */
  busyElsewhere: number | null;
  /** This YmStudio's tested set differs from the one the environment was built from (and is newer). */
  offerTested: boolean;
  extras: string[];
  indexUrl: string;
  /** The `ym` command for terminals: its path when installed, and where it goes. */
  launcher: { installed: string | null; path: string };
}

/** The log file: on or off, this launch's file ("" when off) and the folder of them. */
export interface LogState {
  enabled: boolean;
  file: string;
  dir: string;
}

declare global {
  interface Window {
    ymBridge?: YmBridge;
  }
}

export function electronHost(b: YmBridge): Host {
  return {
    kind: "electron",
    about: () => b.about(),
    initialDocument: () => b.initial(),
    pickDocument: () => b.pick(),
    openDocument: (p) => b.open(p),
    saveDocument: (p, t) => b.save(p, t),
    loadSchema: (d) => b.schema(d),
    listFonts: (d) => b.fonts(d),
    // A Blob can't cross the context bridge; its bytes can.
    saveImage: async (d, blob, name) => b.image(d, new Uint8Array(await blob.arrayBuffer()), blob.type, name),
    assetUrl: (d, source) => `ymasset://file/?${new URLSearchParams({ doc: d, source })}`,
    apps: () => b.apps(),
    renderPdf: (d, o) => b.render(d, o?.text),
    lastRender: (d) => b.lastRender(d),
    pickFolder: (purpose) => b.pickFolder(purpose),
    newDocument: (at) => b.newDoc(at),
    pickSaveAs: (from, folder) => b.pickSaveAs(from, folder),
    saveDocumentAs: (from, to, text) => b.saveAs(from, to, text),
    discardUntitled: (p) => b.discard(p),
    listFolder: (p) => b.listFolder(p),
    completePython: (d, source, line, column) => b.completePython(d, source, line, column),
    signaturePython: (d, source, line, column) => b.signaturePython(d, source, line, column),
    renameFile: (p, stem) => b.renameFile(p, stem),
    deleteFile: (p) => b.deleteFile(p),
    createFolder: (p) => b.createFolder(p),
    movePath: (p, to) => b.movePath(p, to),
    blockChoices: (doc, code, value) => b.blockChoices(doc, code, value),
    blockPartial: (p, code, remove) => b.blockPartial(p, code, remove),
    initProject: (f) => b.initProject(f),
    recentDocuments: () => b.recent(),
    project: (p) => b.project(p),
    addToProject: (p, opts) => b.projectAdd(p, !!opts?.partial, !!opts?.data),
    buildProject: (p, onStep, all) => b.projectBuild(p, !!all, onStep),
    inspectVars: (d, t) => b.vars(d, t),
    partialInfo: (d, r) => b.partial(d, r),
    saveImageFromUrl: (d, url) => b.imageUrl(d, url),
    readDrawing: (d, source) => b.drawing(d, source),
    saveDrawing: (d, svg, source) => b.saveDrawing(d, svg, source),
    drawingRequest: (d, source, what, args) => b.drawingRequest(d, source, what, args),
  };
}
