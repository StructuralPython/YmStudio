/**
 * What the editor needs from the machine. The desktop app provides it over
 * Electron IPC; the dev server provides it over HTTP, for working in a browser.
 */
import type { BuildResult, BuildStep, FontInfo, PartialInfo, ProjectInfo, RenderErrorAt, SlideMap } from "../../host-node/fsHost";
export type { BuildResult, BuildStep, FontInfo, ProjectInfo, ProjectStep, RenderErrorAt, PartialInfo, SlideMap } from "../../host-node/fsHost";

export interface RenderResult {
  ok: boolean;
  log: string;
  ms: number;
  /** Where a failed render went wrong: the block (and which one with that key), or the YAML line */
  error?: RenderErrorAt;
  /** A render of unsaved text that this ymprint can't do (older than 0.22) */
  unsupported?: boolean;
  /** This ymprint can render unsaved text: the editor can preview as you type */
  canRenderText?: boolean;
  /** What rendered it: the ym command's daemon, or a `ym convert` run. */
  via?: "daemon" | "convert";
  pdfUrl?: string;
  pageUrls?: string[];
  /** A slide deck's layouts and where its slides' frames landed (ymprint 0.27+). */
  slides?: SlideMap;
  /** `_frame` works anywhere in a slide's content, not only under its heading (ymprint 0.28+). */
  nestedFrames?: boolean;
  /** The page and the box content may fill (ymprint 0.29+; also on a failed render): for the drawing editor. */
  page?: PageBox;
  /** What an inspection reports, from this same render (ymprint 0.35+; also on a failed render). */
  report?: VarReport;
  /**
   * Set when this is the PDF an earlier render left, shown on opening: when it was made, and whether the
   * document has changed since. 'sure' is false when no record of that render says what it was made from.
   */
  earlier?: { renderedAt: number; stale: boolean; sure: boolean };
}

/** A bundled app (the drawing editor, ymdraw): where it's served and the messages it speaks. */
export interface BundledApp {
  name: string;
  version: string;
  protocol: string;
  url: string;
}

/** The page, the first template's margins and the content box a block may fill, in points (from ymprint). */
export interface PageBox {
  size: [number, number];
  margins: { top: number; right: number; bottom: number; left: number };
  content: { width: number; height: number };
}

/** What About YmStudio shows: the versions, as text to copy into a bug report. */
export interface AboutInfo {
  ymstudio: string;
  ymprint: string | null;
  /** Further lines: Python, Electron, the system, where ymprint comes from */
  details: string[];
  /** Why the ymprint version couldn't be read */
  error?: string | null;
}

export interface Host {
  kind: "electron" | "http";
  /** The versions in use, for About YmStudio. */
  about(): Promise<AboutInfo>;
  /** The document to open at start (from the command line, or the last one). */
  initialDocument(): Promise<string | null>;
  pickDocument(): Promise<string | null>;
  /** 'untitled': a New File not yet given a place (Save As does that). */
  openDocument(path: string): Promise<{ path: string; text: string; untitled?: boolean }>;
  /** A new empty document: the file 'at' (which must not exist), or an untitled one. Returns its path. */
  newDocument(at?: string): Promise<string>;
  /** Asks where to save 'from' (Save As); null if cancelled. 'folder': where the dialog starts. */
  pickSaveAs(from: string, folder?: string | null): Promise<string | null>;
  /** Writes 'text' to 'to', copying the `_graphics/` images it uses; an untitled 'from' is removed. */
  saveDocumentAs(from: string, to: string, text: string): Promise<{ path: string; savedAt: string; copied: string[] }>;
  /** Removes an untitled document left empty. */
  discardUntitled(path: string): Promise<void>;
  /** The YAML documents in a folder and its subfolders, relative to it. */
  /** 'dirs': every folder under it (empty ones too), relative with "/"; not from an older host */
  listFolder(path: string): Promise<{ root: string; files: string[]; others?: string[]; dirs?: string[]; truncated: boolean }>;
  /** Makes a folder; an existing one is an error */
  createFolder(path: string): Promise<{ path: string }>;
  /** Renames or moves a file or folder; in a project the config's entries follow */
  movePath(path: string, to: string): Promise<{ path: string; changes: string[]; notes: string[] }>;
  /** Makes the partial 'path' the block 'code' of its project; with 'remove', takes that block out (ymprint 0.46+) */
  /** The choices of each field of a block with `x-ym-choices`, given its value (ymprint 0.47+). */
  blockChoices(doc: string, code: string, value: unknown): Promise<{ fields: Record<string, { choices: { value: unknown; label: string }[]; note: string | null }>; error: string | null }>;
  blockPartial(path: string, code: string, remove?: boolean): Promise<{ code: string; source: string; params: string[]; changes: string[]; notes: string[] }>;
  /** Python completions at 'line' (from 1) and 'column' (from 0): Jedi's if ymprint's Python has it, else names only. */
  completePython(docPath: string, source: string, line: number, column: number): Promise<{ jedi: boolean; items: { name: string; complete: string; type: string; description: string }[] }>;
  /** The call the cursor is in: each signature's parameters, and the one the cursor is at (null: none). */
  signaturePython(docPath: string, source: string, line: number, column: number): Promise<{ jedi: boolean; items: { name: string; params: string[]; active: number | null; doc: string }[] }>;
  /** Renames a file in its folder; 'stem' is the new name without the extension, which stays. Returns the new path. */
  renameFile(path: string, stem: string): Promise<{ path: string; changes: string[]; notes: string[] }>;
  /** Deletes a file, as `ymproj remove --delete` (out of the project config first): to the system trash in the desktop app. */
  deleteFile(path: string): Promise<{ trashed: boolean; changes: string[]; notes: string[] }>;
  /** Starts a ymprint project in 'folder' (made if needed), as `ymproj init`. */
  initProject(folder: string): Promise<{ config: string; copied: string[] }>;
  /** Recently opened documents, newest first. */
  recentDocuments(): Promise<string[]>;
  saveDocument(path: string, text: string): Promise<{ path: string; savedAt: string }>;
  loadSchema(docPath: string): Promise<{ schema: any; from: string }>;
  /** The font families a document can name (`ym fonts --json`), this computer's included; none with an older ymprint. */
  listFonts(docPath: string): Promise<FontInfo[]>;
  saveImage(docPath: string, data: Blob, name?: string): Promise<{ source: string }>;
  /** A URL the editor can show for an image `source` of the document. */
  assetUrl(docPath: string, source: string): string;
  /** A drawing's SVG text (null: no file yet), for `source` relative to the document. */
  /** The bundled apps the editor can open (host-node/apps.ts): an app that isn't here has its features hidden. */
  apps(): Promise<BundledApp[]>;
  readDrawing(docPath: string, source: string): Promise<string | null>;
  /** Writes a drawing over `source`, or as a new file in _drawings/; returns its source. */
  saveDrawing(docPath: string, svg: string, source?: string): Promise<{ source: string }>;
  /** What the drawing editor asks of YmStudio (ymdraw's "ymdraw:request": PDFs to draw over), for the drawing `source` (null: not saved yet). */
  drawingRequest(docPath: string, source: string | null, what: string, args: Record<string, unknown>): Promise<unknown>;
  /** Renders the saved document, or with 'text' the unsaved text (to a preview copy). */
  renderPdf(docPath: string, opts?: { text?: string }): Promise<RenderResult>;
  /** The PDF an earlier render left beside the document, or null. Runs nothing. */
  lastRender(docPath: string): Promise<RenderResult | null>;
  /** Asks for a folder: one to open, or ("new-project") one to start a project in, which may be made in the dialog. */
  pickFolder(purpose?: "open" | "new-project"): Promise<string | null>;
  /** The project around a document or folder; root null outside one. */
  project(path: string): Promise<ProjectInfo>;
  /**
   * Creates and registers a document in its project, as `ymproj add`; returns its path.
   * With 'partial', a partial (`ymproj add --partial`), declared in `_data` under its file's name.
   */
  addToProject(path: string, opts?: { partial?: boolean; data?: boolean }): Promise<{ path: string; registered: string[]; notes: string[] }>;
  /** Runs `ym build` on the project around 'path'; 'onStep' hears each finished step. */
  buildProject(path: string, onStep: (s: BuildStep) => void, all?: boolean): Promise<BuildResult>;
  /** Downloads an image URL into _graphics/ (done by the host: no CORS, and the bytes never pass the page). */
  saveImageFromUrl(docPath: string, url: string): Promise<{ source: string }>;
  /** Renders the unsaved text once and reports its variables. */
  inspectVars(docPath: string, text: string): Promise<VarReport>;
  /** What the partial an `_include` names takes and gives; "" lists the document's partials only. */
  partialInfo(docPath: string, ref: string): Promise<PartialInfo>;
}

export interface VarInfo {
  name: string;
  type: string;
  repr: string;
  /** "_vars", "_data", "ym", "import", or the block that created it ("_py") */
  source?: string;
  json?: string | number | boolean | null;
  children?: VarInfo[];
  length?: number;
  /** For a child: how it's reached, "item" ($x['k'] or $x.k), "index" ($x[0]) or "attr" */
  step?: "item" | "index" | "attr";
}

export interface VarReport {
  vars: VarInfo[];
  /** Each block as it ran: the variables it could use, and those it created */
  /** Each block as it ran; `include` marks a block from an `_include` partial, which the editor doesn't show */
  blocks: { key: string; available: string[]; defined: string[]; include?: boolean; outputs?: OutputItem[]; ms?: number | null }[];
  /** Each `{{ }}` ymprint rendered, by normalized expression, in render order */
  templates?: Record<string, TemplateEval[]>;
  error: string | null;
}

/** What a `_py` block printed and showed (ymprint.outputs): editor-only, never in the PDF. */
export type OutputItem =
  | { type: "stream"; name: "stdout" | "stderr"; text: string }
  | { type: "display"; mime: string; data: string; type_name?: string; note?: string }
  | { type: "error"; text: string };

export interface TemplateEval {
  /** The text the PDF shows for it (an undefined name prints as written) */
  output?: string;
  /** Set when a name in it is undefined at that point */
  undefined?: string;
  /** Set when it can't be evaluated (a bad filter, a syntax error) */
  error?: string;
  /** "prose" (headings, paragraphs, list items), else the block that rendered it ("_p") or ymprint's function */
  where: string;
  /** The plain text of the line it's in, as the editor shows it */
  text?: string;
  /** Its position among the `{{ }}` of that line, from 0 */
  pos?: number;
}

