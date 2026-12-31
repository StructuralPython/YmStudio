import {
  filterSuggestionItems,
  insertOrUpdateBlockForSlashMenu,
  type PartialBlock,
} from "@blocknote/core";
import { BlockNoteView } from "@blocknote/mantine";
import {
  SuggestionMenuController,
  useCreateBlockNote,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { imgAsDrawing, readSchema, starterValue, type SchemaInfo } from "../core/schema";
import { ProjectPanel, partialName } from "./ProjectPanel";
import { looksLikeData } from "../core/dataFile";
import { DEFAULT_LINE_WIDTH, locateBlock, parseYmDocument, serializeYmDocument, type EditorBlock, type EditorDoc } from "../core/yamlDoc";
import { availableAt, complete } from "../core/vars";
import { baseName, dirName, joinPath } from "../core/paths";
import { QuickOpen, type QuickItem } from "./QuickOpen";
import { focusMain, focusMainSoon, focusFirst, setLeaveEditor } from "./blockui/focus";
import { fromPointer, useBlockModes } from "./blockModes";
import { conditionalsAround, markConditionScope } from "./blockui/Conditional";
import { BlockInspector } from "./blockui/Inspector";
import { BLOCK_UIS, setBlockUi, setEnv as setEnvStore, useEnv as useEnvStore, type BlockUi } from "./store";
import type { BundledApp, Host, RenderResult, VarReport } from "../host/host";
import { getEnv, setEnv, setHideOutputs, useEnv, type BlockOutputs } from "./store";
import { normalJson, PY_KEY } from "./OutputArea";
import { Inspector } from "./vars/Inspector";
import { VarHover } from "./vars/VarHover";
import { VarsEditor } from "./vars/VarsEditor";
import { includeRefs, useIncludeParams, type IncludeParam } from "./vars/includeParams";
import { addVar, readVars, removeVar } from "../core/frontVars";
import { ConfigEditor } from "./ConfigEditor";
import { TracebackPanel, nextTrace, errorPlace, type TraceEntry } from "./TracebackPanel";
import { type FontChoice, frontMatterSchema, isProjectConfig, projectConfigSchema, withFonts } from "../core/frontSchema";
import { classifyPaste, type PasteChoice } from "../core/paste";
import { PasteToast, readClipboard, type PasteState } from "./paste/smartPaste";
import { blockDiff, yamlProblems, type Problem } from "../core/sync";
import { YamlPane } from "./yaml/YamlPane";
import type { VarsMessage } from "./vars/VarsWindow";
import { schema, type Editor } from "./editorSchema";
import {
  BUILTIN_LAYOUTS, contentFrames, deckLayouts, isDeck, previewFrames, readSlides, relayout, sendToFrame, slideAt,
  slideMoveTarget, withLayout, writeFrames, type Entry, type FlatBlock, type Slide,
} from "../core/slides";
import { laneOf, noLanes, setLanes, slideLanes, type ChipInfo, type LaneInfo } from "./slides/lanes";
import { LayoutPicker } from "./slides/LayoutPicker";
import { Presenter, SlideStrip } from "./slides/SlideStrip";
import { Board, isEmptyBlock, type BoardFrame } from "./slides/Board";
import { SlideBar } from "./slides/SlideBar";
import { htmlToMarkdown, markdownMarks, wrapSelection } from "./markdownMarks";
import { AppMenu, type MenuCommand } from "./AppMenu";
import { AboutDialog } from "./AboutDialog";
import { PyFileEditor } from "./code/PyFileEditor";
import { PaneResizer, fitWidth, usePaneWidths, widthAt } from "./PaneResizer";
import { DrawingEditor, YMDRAW_PROTOCOL, type DrawingTarget } from "./DrawingEditor";


// --- editor blocks <-> the document model ------------------------------------------

function toEditor(blocks: EditorBlock[]): PartialBlock<any, any, any>[] {
  return blocks.map((b) => {
    if (b.type === "bulletListItem" || b.type === "numberedListItem") return { ...b, children: toEditor(b.children) } as any;
    if (b.type === "ym" && b.children) return { ...b, children: toEditor(b.children) } as any;
    // A clause always has a block to type in: an empty paragraph saves as nothing.
    if (b.type === "ymClause") return { ...b, children: b.children.length ? toEditor(b.children) : [{ type: "paragraph" }] } as any;
    return b as any;
  });
}

/**
 * ymprint's account of a failed block, short enough for the block's card: up to
 * the traceback, plus its last line (the exception). The Traceback tab has all of it.
 */
export function briefError(log: string): string {
  // ymprint before 0.29 reads a drawing (.svg) as a picture, and Pillow can't.
  if (/UnidentifiedImageError/.test(log) && /\.svg\b/i.test(log))
    return 'This ymprint can\'t print drawings: they need ymprint 0.29 or later. Upgrade it, then render again:\n  uv tool install --force "ymprint[hc,drawings]" --with forallpeople';
  const lines = log.trimEnd().split("\n");
  const tb = lines.findIndex((l) => /^\s*Traceback\b/.test(l));
  if (tb > 0) return [...lines.slice(0, tb), lines[lines.length - 1].trim()].join("\n");
  return lines.length > 8 ? [...lines.slice(0, 8), "…"].join("\n") : lines.join("\n");
}

/** The YAML tab's line widths, in turn. */
/** A data file has no schema: any YAML is fine. */
const ANY_YAML = { root: {}, defs: {} };
const WIDTHS = [60, 80, 100, 120];
const nextWidth = (n: number) => WIDTHS.find((w) => w > n) ?? WIDTHS[0];
/** The ways a block's other fields show (Ctrl .), in turn. */
const nextUi = (u: BlockUi) => BLOCK_UIS[(BLOCK_UIS.findIndex((x) => x.id === u) + 1) % BLOCK_UIS.length].id;
const uiName = (u: BlockUi) => (BLOCK_UIS.find((x) => x.id === u)?.name ?? u).replace(/^. · /, "");

/** How long typing must pause before the document is saved. */
const AUTOSAVE_DELAY_MS = 700;

function fromEditor(blocks: any[]): EditorBlock[] {
  const out: EditorBlock[] = [];
  for (const b of blocks) {
    const content = (b.content ?? []).map((c: any) =>
      c.type === "link" ? { type: "link", href: c.href, content: c.content.map(styled) } : styled(c),
    );
    switch (b.type) {
      case "heading":
        out.push({ type: "heading", props: { level: b.props.level }, content });
        break;
      case "paragraph":
        out.push({ type: "paragraph", content });
        break;
      case "bulletListItem":
      case "numberedListItem":
        out.push({ type: b.type, content, children: fromEditor(b.children ?? []) });
        continue;
      case "ym":
        if (b.children?.some((c: any) => c.type === "ymClause")) {
          // A `_conditional` card: its clauses hold the branches.
          out.push({ type: "ym", id: b.id, props: { key: b.props.key, value: b.props.value }, children: fromEditor(b.children) });
          continue;
        }
        out.push({ type: "ym", id: b.id, props: { key: b.props.key, value: b.props.value } });
        break;
      case "ymClause":
        {
          // A clause's lone empty paragraph is only somewhere to type: the branch is empty.
          const kids = fromEditor(b.children ?? []);
          const blank = kids.every((k) => k.type === "paragraph" && !k.content.some((c: any) => (c.text ?? "").trim()));
          out.push({ type: "ymClause", props: { branch: b.props.branch === "else" ? "else" : "content", shape: b.props.shape ?? "list" }, children: blank ? [] : kids });
        }
        continue;
    }
    // Children of a non-list block (an indented paragraph) are kept, flattened after it.
    if (b.children?.length) out.push(...fromEditor(b.children));
  }
  return out;
}

function styled(c: any) {
  const styles: any = {};
  for (const k of ["bold", "italic", "code"]) if (c.styles?.[k]) styles[k] = true;
  return { type: "text" as const, text: c.text, styles };
}

// --- slash menu: one item per block in the schema --------------------------------------

/** Slash items that aren't blocks of their own: what they do lives in the app. */
interface SlashActions {
  /** `_export` lives in the front matter: add it there (or find it) and go to it. */
  addExport(): void;
  /** In a deck: the frames of the cursor's slide's layout, and the cursor's frame (null outside a deck). */
  deckFrames(): { frames: string[]; current: string | null } | null;
  newSlide(): void;
  /** Opens the drawing editor on a new drawing, which goes after the cursor's block when saved; null: no drawing editor here. */
  newDrawing: (() => void) | null;
}

function slashItems(editor: Editor, info: SchemaInfo | null, actions: SlashActions): DefaultReactSuggestionItem[] {
  const text: DefaultReactSuggestionItem[] = [
    ...[1, 2, 3, 4].map((level) => ({
      title: `Heading ${level}`,
      subtext: level === 1 ? "A top-level section" : `A section ${level} levels deep`,
      aliases: ["h" + level, "section", "heading"],
      group: "Text",
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "heading", props: { level: level as any } }),
    })),
    { title: "Paragraph", subtext: "Plain text", aliases: ["p", "text"], group: "Text",
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "paragraph" }) },
    { title: "Bullet list", subtext: "_ul", aliases: ["ul", "_ul", "list"], group: "Text",
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "bulletListItem" }) },
    { title: "Numbered list", subtext: "_ol", aliases: ["ol", "_ol", "list"], group: "Text",
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "numberedListItem" }) },
  ];
  // With the drawing editor here, "Drawing" (below) makes a _drawing block, drawn first.
  const specs = (info?.blocks ?? []).filter((spec) => !(spec.code === "_drawing" && actions.newDrawing));
  const blocks = specs.map<DefaultReactSuggestionItem>((spec) => ({
    title: spec.title,
    subtext: spec.description,
    badge: spec.code,
    aliases: [spec.code, spec.code.slice(1)],
    group: `${info!.appName} blocks`,
    onItemClick: () => {
      const block = insertOrUpdateBlockForSlashMenu(editor, {
        type: "ym",
        props: { key: spec.code, value: JSON.stringify(starterValue(spec)) },
      });
      // Straight into the new block's main field (its source): no mouse needed.
      focusMainSoon(block.id);
    },
  }));
  const app = info?.appName ?? "ym";
  const structure: DefaultReactSuggestionItem[] = [
    { title: "Include", subtext: "Insert a partial: a snippet of another document, with its parameters", badge: "_include",
      aliases: ["_include", "include", "partial", "snippet"], group: `${app} blocks`,
      onItemClick: () => {
        const block = insertOrUpdateBlockForSlashMenu(editor, { type: "ym", props: { key: "_include", value: JSON.stringify("") } });
        focusMainSoon(block.id);
      } },
    ...(actions.newDrawing ? [{ title: "Drawing", subtext: "Draw to scale, with snaps and dimensions", badge: info?.byCode.has("_drawing") ? "_drawing" : "_drawings",
      aliases: ["drawing", "_drawing", "draw", "sketch", "dimension", "cad"], group: `${app} blocks`,
      onItemClick: actions.newDrawing }] : []),
    { title: "Conditional", subtext: "Content shown only when a condition holds, or other content when it doesn't", badge: "_conditional",
      aliases: ["_conditional", "conditional", "if", "else", "condition", "when"], group: `${app} blocks`,
      onItemClick: () => {
        const clause = (branch: string) => ({ type: "ymClause", props: { branch, shape: "list" }, children: [{ type: "paragraph" }] });
        const block = insertOrUpdateBlockForSlashMenu(editor, {
          type: "ym", props: { key: "_conditional", value: JSON.stringify({ condition: "" }) },
          children: [clause("content"), clause("else")],
        } as any);
        focusMainSoon(block.id);
      } },
    { title: "Export", subtext: "Values this document hands to later stages (front matter)", badge: "_export",
      aliases: ["_export", "export", "publish"], group: `${app} blocks`,
      onItemClick: () => actions.addExport() },
  ];
  const deck = actions.deckFrames();
  const slide: DefaultReactSuggestionItem[] = deck
    ? [
      ...deck.frames.map((f) => ({
        title: `Frame: ${f}`,
        subtext: f === deck.current ? "The frame you're in: start it again here" : `What follows goes to the ${f} frame`,
        badge: "_frame",
        aliases: ["frame", "_frame", f],
        group: "Slide",
        onItemClick: () => { insertOrUpdateBlockForSlashMenu(editor, { type: "ym", props: { key: "_frame", value: JSON.stringify(f) } }); },
      })),
      { title: "New slide", subtext: "After this one, with the same layout (Ctrl Shift Enter)", aliases: ["slide", "new slide"], group: "Slide",
        onItemClick: () => actions.newSlide() },
    ]
    : [];
  return [...text, ...slide, ...[...blocks, ...structure].sort((a, b) => a.title.localeCompare(b.title))];
}

// --- slides: helpers --------------------------------------------------------------------

/** What slides need of the editor's top-level blocks. */
function flatBlocks(blocks: any[]): FlatBlock[] {
  return blocks.map((b) => ({
    id: b.id,
    type: b.type,
    level: b.props?.level,
    key: b.type === "ym" ? b.props.key : undefined,
    value: b.type === "ym" ? b.props.value : undefined,
    text: b.type === "heading" ? (b.content ?? []).map((c: any) => c.text ?? "").join("") : undefined,
  }));
}

/** The top-level block a block is in (a list item's sub-items are in it). */
function topLevelId(editor: Editor, id: string): string {
  let at = id;
  for (let i = 0; i < 50; i++) {
    const parent = editor.getParentBlock(at);
    if (!parent) return at;
    at = parent.id;
  }
  return at;
}

/** A copy of a block, and its children, with no ids: new blocks when inserted. */
function withoutIds(b: any): any {
  if (!b) return b;
  const { id: _id, children, ...rest } = b;
  return { ...rest, children: (children ?? []).map(withoutIds) };
}

function slideLayoutName(block: any): string {
  try {
    const v = JSON.parse(block.props.value);
    return typeof v === "string" ? v : v?.layout ?? "default";
  } catch {
    return "default";
  }
}

/** A frame counts as shrunk below this scale: 99.5 % is a rounding, not a shrink. */
const SHRUNK = 0.995;

/** A heading's text without its inline markup (`**`, `<font …>`), for a list of slides. */
function plainTitle(text: string): string {
  return text.replace(/<[^>]+>/g, "").replace(/(\*\*|__|\*|`)/g, "").trim();
}

/** `_doc.page-size` when it is [width, height]; a 16:9 page otherwise. */
function pageSizeOf(front: string): [number, number] {
  const m = /page-size:\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]/.exec(front);
  return m ? [Number(m[1]), Number(m[2])] : [960, 540];
}

// --- images from the clipboard or dropped files --------------------------------------

async function insertImages(editor: Editor, host: Host, docPath: string, files: File[], afterId?: string) {
  const ref = afterId ?? editor.getTextCursorPosition().block.id;
  let last = ref;
  for (const file of files) {
    const { source } = await host.saveImage(docPath, file, file.name && file.name !== "image.png" ? file.name : undefined);
    const [inserted] = editor.insertBlocks(
      [{ type: "ym", props: { key: "_img", value: JSON.stringify({ source }) } }],
      last,
      "after",
    );
    last = inserted.id;
  }
  setEnv({ assetsVersion: getEnv().assetsVersion + 1 });
  // An empty paragraph the image was pasted into is not kept.
  const at = editor.getBlock(ref);
  if (at?.type === "paragraph" && !(at.content as any[])?.length) editor.removeBlocks([ref]);
}

function imageFiles(list: DataTransfer | null): File[] {
  return Array.from(list?.files ?? []).filter((f) => f.type.startsWith("image/"));
}

// --- the app ----------------------------------------------------------------------------

/** The YAML wrap width: a setting for now, remembered in this browser or app. */
function storedLineWidth(): number {
  try {
    const n = Number(localStorage.getItem("ym.lineWidth"));
    return n >= 20 && n <= 400 ? n : DEFAULT_LINE_WIDTH;
  } catch {
    return DEFAULT_LINE_WIDTH;
  }
}

export function App({ host }: { host: Host }) {
  const [docPath, setDocPath] = useState<string | null>(null);
  const [info, setInfo] = useState<SchemaInfo | null>(null);
  const [schemaFrom, setSchemaFrom] = useState("");
  /** ymprint's document schema as `ym schema` gives it, for the front matter and config schemas. */
  const [rawSchema, setRawSchema] = useState<any>(null);
  /** The fonts a document can name (`ym fonts`), this computer's included: suggested in the font fields. */
  const [fonts, setFonts] = useState<FontChoice[]>([]);
  const styledSchema = useMemo(() => withFonts(rawSchema ?? {}, fonts), [rawSchema, fonts]);
  const frontSchema = useMemo(() => frontMatterSchema(styledSchema), [styledSchema]);
  const configSchema = useMemo(() => projectConfigSchema(styledSchema), [styledSchema]);
  /** The text of an open project config (`*.ymprint.yml`), edited as YAML; null for a document. */
  const [configText, setConfigText] = useState<string | null>(null);
  /** When the text page is a data file, not the project config: its name in `_data` (from the file's). */
  const [dataFile, setDataFile] = useState<string | null>(null);
  /**
   * A file from outside the project (a shared data source): shown read-only, and never
   * saved, until "Edit this shared resource" unlocks it. Null for the project's own files.
   */
  const [shared, setShared] = useState<{ locked: boolean } | null>(null);
  /** For the YAML and Python editors' "Saved" mark: typed and waiting, being written, written (when), or failed */
  const [saveMark, setSaveMark] = useState<{ state: "pending" | "saving" | "saved" | "failed"; at?: string; error?: string }>({ state: "saved" });
  const sharedLocked = useRef(false);
  sharedLocked.current = Boolean(shared?.locked);
  /** The open file is a Python file of the project (a module or a build script), edited as text. */
  const [pyFile, setPyFile] = useState(false);
  /** Where the text page's caret goes (a new file: its end), as ConfigEditor's cursorAt */
  const [pageCursor, setPageCursor] = useState<{ pos: number; n: number } | undefined>(undefined);
  const configRef = useRef<string | null>(null);
  const [doc, setDoc] = useState<Omit<EditorDoc, "blocks"> | null>(null);
  const [yaml, setYaml] = useState("");
  const [savedYaml, setSavedYaml] = useState("");
  const savedRef = useRef(savedYaml);
  savedRef.current = savedYaml;
  const [status, setStatus] = useState("Opening…");
  const [panel, setPanel] = useState<"yaml" | "pdf" | "vars" | "block" | "settings" | "traceback">("yaml");
  /** The current error (the Traceback tab), if the latest render stopped at one, and whether it's new since the tab was looked at. */
  const [trace, setTrace] = useState<TraceEntry | null>(null);
  const [traceUnseen, setTraceUnseen] = useState(false);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  useEffect(() => { if (panel === "traceback") setTraceUnseen(false); }, [panel]);
  const { blockUi } = useEnvStore();
  const { vars, hideOutputs } = useEnv();
  const [varsBusy, setVarsBusy] = useState(false);
  const [varsError, setVarsError] = useState<string | null>(null);
  const [cursorId, setCursorId] = useState<string | null>(null);
  const afterBlock = useRef(new Map<string, Set<string>>());
  const [lineWidth, setLineWidth] = useState(storedLineWidth);
  const widthRef = useRef(lineWidth);
  widthRef.current = lineWidth;
  const [render, setRender] = useState<RenderResult | null>(null);
  const dirtyRef = useRef(false);
  // The project sidebar: shown when the document is in a project (or a project folder was opened).
  // A project opened with Open Project (any folder: one that isn't a project yet lists its
  // documents); kept for the next start, as an editor keeps its open folder.
  const [projectFolder, setFolderState] = useState<string | null>(() => { try { return localStorage.getItem("ym.folder"); } catch { return null; } });
  const setProjectFolder = (f: string | null) => {
    setFolderState(f);
    try { if (f) localStorage.setItem("ym.folder", f); else localStorage.removeItem("ym.folder"); } catch { /* not kept */ }
  };
  // A New File that Save As hasn't given a place yet.
  const [untitled, setUntitled] = useState(false);
  const untitledRef = useRef(false);
  untitledRef.current = untitled;
  // Quick Open (Ctrl P): its starting text ("" or ">" for commands), null when closed.
  const [quick, setQuick] = useState<string | null>(null);
  const [about, setAbout] = useState(false);
  const [drawing, setDrawing] = useState<DrawingTarget | null>(null);
  // The drawing editor, if this YmStudio has one it can talk to (a bundled app: host-node/apps.ts).
  const [drawingApp, setDrawingApp] = useState<BundledApp | null>(null);
  useEffect(() => {
    let live = true;
    host.apps()
      .then((list) => live && setDrawingApp(list.find((a) => a.name === "ymdraw" && a.protocol === YMDRAW_PROTOCOL) ?? null))
      .catch(() => live && setDrawingApp(null));
    return () => { live = false; };
  }, [host]);
  useEffect(() => {
    setEnv({ editDrawing: drawingApp ? (blockId, source) => setDrawing({ blockId, source }) : null });
    return () => setEnv({ editDrawing: null });
  }, [drawingApp]);
  const [quickFiles, setQuickFiles] = useState<QuickItem[]>([]);
  const [recentDocs, setRecentDocs] = useState<string[]>([]);
  // The side pane (YAML, PDF, ...): hidden with Ctrl \ for a page as wide as the window.
  const [showSide, setShowSide] = useState(() => { try { return localStorage.getItem("ym.side") !== "0"; } catch { return true; } });
  const toggleSide = (on: boolean) => {
    setShowSide(on);
    try { localStorage.setItem("ym.side", on ? "1" : "0"); } catch { /* not kept */ }
  };
  // The panes' widths, set by dragging the dividers between them (PaneResizer).
  const [paneWidths, setPaneWidths] = usePaneWidths();
  const mainRef = useRef<HTMLElement>(null);
  const paneEl = (pane: "project" | "side") => mainRef.current?.querySelector<HTMLElement>(pane === "project" ? ":scope > nav.project" : ":scope > aside.side");
  const paneWidth = (pane: "project" | "side") => paneEl(pane)?.getBoundingClientRect().width ?? 0;
  const otherPane = (pane: "project" | "side") => paneWidth(pane === "project" ? "side" : "project");
  const dragPane = (pane: "project" | "side", x: number) => {
    const row = mainRef.current?.getBoundingClientRect();
    if (row) setPaneWidths({ ...paneWidths, [pane]: widthAt(pane, x, row, otherPane(pane)) });
  };
  const sizePane = (pane: "project" | "side", w: number | null) => {
    const row = mainRef.current?.getBoundingClientRect();
    setPaneWidths({ ...paneWidths, [pane]: w === null || !row ? null : fitWidth(pane, w, row.width, otherPane(pane)) });
  };
  const [showProject, setShowProject] = useState(() => { try { return localStorage.getItem("ym.project") !== "0"; } catch { return true; } });
  const [projectTick, setProjectTick] = useState(0);
  // Bumped to move focus to the pane's first document once it has loaded (Open Project).
  const [focusPane, setFocusPane] = useState(0);
  const toggleProject = (on: boolean) => {
    setShowProject(on);
    try { localStorage.setItem("ym.project", on ? "1" : "0"); } catch { /* not kept */ }
  };
  const [rendering, setRendering] = useState(false);
  const editor = useCreateBlockNote({
    schema,
    extensions: [markdownMarks, slideLanes],
    // No link objects: a URL, or [label](url), stays text as typed.
    links: { isValidLink: () => false },
    pasteHandler: ({ event, defaultPasteHandler }) => {
      const files = imageFiles(event.clipboardData);
      const { host: h, docPath: d } = getEnv();
      if (files.length && h && d) {
        event.preventDefault();
        insertImages(editor, h, d, files).catch((e) => setStatus(String(e.message)));
        return true;
      }
      // Paste anything: tables, code, ymprint YAML and image URLs become blocks.
      const { schema: si } = getEnv();
      const clip = event.clipboardData && readClipboard(event.clipboardData);
      const guess = clip && si ? classifyPaste(clip, si) : null;
      if (!guess) {
        // Formatted text (Word, a web page): its bold, italic, code and links as Markdown.
        const md = htmlToMarkdown(event.clipboardData?.getData("text/html") ?? "");
        if (md) {
          event.preventDefault();
          const [first, ...rest] = md.split("\n");
          editor.insertInlineContent(first);
          if (rest.length) {
            const at = editor.getTextCursorPosition().block;
            editor.insertBlocks(rest.map((t) => ({ type: "paragraph", content: t })) as any, at, "after");
          }
          return true;
        }
        return defaultPasteHandler();
      }
      event.preventDefault();
      smartPasteRef.current(guess, clip!.text);
      return true;
    },
  });
  // Command mode and edit mode, as in Jupyter (blockModes.ts).
  const modes = useBlockModes(editor as any, configText === null);

  // The block the keyboard is in: the one highlighted in command mode, a card's
  // whose field has the focus, or the text cursor's.
  const keyboardBlock = useCallback((): string | null => {
    if (modes.command) return modes.command;
    const el = document.activeElement as HTMLElement | null;
    if (!el?.closest?.(".bn-editor")) return null;
    const card = el.closest<HTMLElement>(".bn-block[data-id]");
    if (card && el.closest(".ym-card")) return card.dataset.id ?? null;
    try { return editor.getTextCursorPosition().block.id; } catch { return null; }
  }, [editor, modes.command]);
  // The conditionals the keyboard is in are outlined, with their clauses.
  const updateScope = useCallback(() => {
    requestAnimationFrame(() => markConditionScope(conditionalsAround(editor, keyboardBlock())));
  }, [editor, keyboardBlock]);
  useEffect(() => {
    updateScope();
    const on = () => updateScope();
    document.addEventListener("focusin", on);
    document.addEventListener("focusout", on);
    return () => { document.removeEventListener("focusin", on); document.removeEventListener("focusout", on); };
  }, [updateScope]);

  // A card is in one of two states, command mode or edit mode. ProseMirror's own
  // "selected block" is turned into one of them: from a click (on a card's frame),
  // command mode; from the keyboard (an arrow onto it from the text), edit mode in
  // the card's main field, or command mode on a card with no field (and on a clause).
  const settleNodeSelection = useCallback(() => {
    const view = (editor as any).prosemirrorView;
    const node = view?.state.selection?.node;
    if (!node) return;
    // The selected node is the block's content; its id is on the block around it.
    let block: any;
    try { block = node.attrs?.id ? editor.getBlock(node.attrs.id) : editor.getTextCursorPosition().block; } catch { return; }
    if (!block || (block.type !== "ym" && block.type !== "ymClause")) return;
    if (document.activeElement !== view.dom) return; // already in a field, or in command mode
    requestAnimationFrame(() => {
      if (document.activeElement !== view.dom) return;
      if (block.type === "ym" && !fromPointer() && focusMain(block.id)) return;
      modes.toCommand(block.id);
    });
  }, [editor, modes]);

  // --- paste anything ---------------------------------------------------------------
  const [pasted, setPasted] = useState<PasteState | null>(null);
  /** Blocks for a choice; plain text is its lines as paragraphs, as ymprint reads them. */
  const blocksFor = (c: PasteChoice, text: string): any[] =>
    c.kind === "text"
      ? text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim()).map((l) => ({ type: "paragraph", content: l }))
      : toEditor(c.blocks);
  /** Puts blocks after the cursor's block, or in place of it when it is an empty paragraph. */
  const place = (blocks: any[], replace?: string[]) => {
    if (replace?.length) return editor.replaceBlocks(replace, blocks).insertedBlocks.map((b) => b.id);
    const at = editor.getTextCursorPosition().block;
    const empty = at.type === "paragraph" && !(at.content as any[])?.length;
    const ids = empty ? editor.replaceBlocks([at.id], blocks).insertedBlocks.map((b) => b.id)
      : editor.insertBlocks(blocks, at.id, "after").map((b) => b.id);
    return ids;
  };
  const smartPasteRef = useRef<(g: ReturnType<typeof classifyPaste> & {}, text: string) => void>(() => {});
  smartPasteRef.current = async (guess, text) => {
    const { host: h, docPath: d } = getEnv();
    if (guess.url) {
      if (!h || !d) return;
      setStatus("Downloading the image…");
      try {
        const { source } = await h.saveImageFromUrl(d, guess.url);
        guess.choices[0].blocks = [{ type: "ym", props: { key: "_img", value: JSON.stringify({ source }) } } as any];
        setEnv({ assetsVersion: getEnv().assetsVersion + 1 });
        setStatus(`Saved ${source}`);
      } catch (e: any) {
        setStatus(String(e.message));
        guess.choices.shift(); // only plain text is left
      }
    }
    const ids = place(blocksFor(guess.choices[0], text));
    setPasted({ choices: guess.choices, chosen: 0, ids, text });
  };
  const choosePaste = (i: number) => {
    if (!pasted) return;
    const ids = place(blocksFor(pasted.choices[i], pasted.text), pasted.ids);
    setPasted({ ...pasted, chosen: i, ids });
  };

  // The file's text as last read, saved or typed in the YAML tab: saving keeps its
  // comments and the layout of everything that didn't change.
  const baseText = useRef("");
  // Autosave: what's typed is saved a moment after typing stops, and before leaving.
  const edited = useRef(false);
  const loading = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flushSaveRef = useRef<() => Promise<void>>(async () => {});
  const loadRef = useRef<(p: string) => Promise<unknown>>(async () => {});
  const load = useCallback(
    async (path: string, opts: { data?: boolean; created?: boolean; maybeData?: boolean; shared?: boolean } = {}) => {
      // Leaving a document saves what's been typed in it first: nothing to discard. An
      // untitled document left empty is removed instead, as an editor drops an empty tab.
      const leaving = getEnv().docPath;
      if (leaving && untitledRef.current && leaving !== path && /^\s*(\{\})?\s*$/.test(currentRef.current())) {
        clearTimeout(saveTimer.current);
        edited.current = false;
        await host.discardUntitled(leaving).catch(() => {});
      } else await flushSaveRef.current();
      setStatus("Opening…");
      const [{ text, path: abs, untitled: isNew }, sch] = await Promise.all([host.openDocument(path), host.loadSchema(path)]);
      setUntitled(!!isNew);
      setShared(opts.shared ? { locked: true } : null);
      setSaveMark({ state: "saved" });
      sharedLocked.current = Boolean(opts.shared);
      setRawSchema(sch.schema);
      // Listing this computer's fonts can take seconds the first time: they join the suggestions when ready.
      host.listFonts(abs).then((list) => { if (getEnv().docPath === abs || !getEnv().docPath) setFonts(list); }).catch(() => {});
      // A file from the project pane that reads as values, not blocks, is a data file.
      // JSON, CSV and other text data are never documents; YAML is told by its shape.
      if (opts.maybeData && (!/\.ya?ml$/i.test(abs) || looksLikeData(text))) opts = { ...opts, data: true };
      const isPy = /\.py$/i.test(abs);
      setPyFile(isPy);
      if (isProjectConfig(abs) || opts.data || isPy) {
        // A project config is configuration, not a document: edited as YAML against its schema.
        // A data file is edited as text the same way, without a schema.
        configRef.current = text;
        setConfigText(text);
        setDataFile(opts.data && !isPy ? partialName(abs) : null);
        setSchemaFrom(sch.from);
        setDocPath(abs);
        setEnv({ host, docPath: abs, vars: null, blockError: null });
        baseText.current = text;
        setSavedYaml(text);
        setYaml(text);
        setRender(null);
        setLastGood(null);
        setStatus(isPy ? "Python file: saved as you type; documents import it afresh at their next render"
          : opts.data ? `${opts.shared ? "Shared data file, read-only" : "Data file"}: documents read it as ${partialName(abs)}` : "Project config: keys and values are offered as you type");
        if (opts.created) setPageCursor((c) => ({ pos: text.length, n: (c?.n ?? 0) + 1 }));
        return;
      }
      configRef.current = null;
      setConfigText(null);
      setDataFile(null);
      const si = readSchema(sch.schema);
      const parsed = parseYmDocument(text, si);
      setInfo(si);
      setSchemaFrom(sch.from);
      setDocPath(abs);
      setEnv({ schema: si, host, docPath: abs });
      setDoc({ preamble: parsed.preamble, front: parsed.front, contentKey: parsed.contentKey });
      loading.current = true;
      // Opening a document is not an edit: it stays out of undo, and the last
      // document's undo history goes (Ctrl Z would otherwise empty the page, or
      // replay another document's edits here).
      // Emptied first, in a step of its own: a card whose key and value match one already
      // shown (the same document opened again, after the project config, say) would
      // otherwise keep its old view, holding the old block's id, and its edits would
      // go nowhere ("Block … not found"), never saved.
      editor.transact((tr) => {
        tr.setMeta("addToHistory", false);
        editor.replaceBlocks(editor.document, [{ type: "paragraph", content: [] }] as any);
      });
      editor.transact((tr) => {
        tr.setMeta("addToHistory", false);
        editor.replaceBlocks(editor.document, toEditor(parsed.blocks.length ? parsed.blocks : [{ type: "paragraph", content: [] }]) as any);
      });
      freshHistory((editor as any).prosemirrorView);
    // A document opens at its start (the editor would otherwise leave the cursor at its end).
    const first = editor.document[0];
    if (first) { try { editor.setTextCursorPosition(first, "start"); } catch { /* a block with no text */ } }
      setTimeout(() => { loading.current = false; }, 0);
      baseText.current = text;
      const normalized = serializeYmDocument(parsed, { lineWidth: widthRef.current, original: text });
      setYaml(normalized);
      setSavedYaml(text === normalized ? text : "\u0000"); // a reformatted file counts as unsaved
      setStatus(`${si.blocks.length} blocks from ${baseName(sch.from)}`);
      setEnv({ vars: null, blockError: null });
      setRender(null);
      setLastGood(null);
      setTrace(null);
      setTraceUnseen(false);
      // Opening doesn't run the document: only Ctrl Enter does. The PDF its last render
      // left is shown, marked if the document has changed since.
      setRenderedYaml(null);
      if (text.trim()) {
        setPanel("pdf");
        void showLastRenderRef.current(abs, normalized);
      }
      // Just made (+ New): the caret goes in it, at the end, to start typing.
      // (After the page has drawn: coming from the config page, the editor was hidden.)
      if (opts.created) setTimeout(() => {
        let last: any = editor.document[editor.document.length - 1];
        // A template that ends in a card: a paragraph after it to type in.
        if (last && last.type !== "paragraph") last = editor.insertBlocks([{ type: "paragraph" }], last, "after")[0];
        try { if (last) editor.setTextCursorPosition(last, "end"); } catch { /* a block with no text */ }
        editor.focus();
      }, 120);
    },
    [editor, host], // eslint-disable-line react-hooks/exhaustive-deps
  );
  loadRef.current = load;

  // Another ymprint is in use (Settings, set up, undo): notes and errors from the old one no longer apply.
  useEffect(() => window.ymBridge?.onYmChanged?.(() => {
    setProjectTick((t) => t + 1);
    setTrace(null);
    setTraceUnseen(false);
    setStatus("ymprint changed: render again to use it");
  }), []);

  useEffect(() => {
    window.ymBridge?.onMenu((action) => runCommand(action));
  }, [host, load]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setEnv({ host });
    host.recentDocuments().then(setRecentDocs).catch(() => {});
    host.initialDocument().then((p) => (p ? load(p) : setStatus(""))).catch((e) => setStatus(String(e.message)));
  }, [host, load]);

  const current = useCallback(() => {
    if (configRef.current !== null) return configRef.current;
    if (!doc) return "";
    return serializeYmDocument({ ...doc, blocks: fromEditor(editor.document) }, { lineWidth, original: baseText.current });
  }, [doc, editor, lineWidth]);

  // --- variables ------------------------------------------------------------------

  // Python completions in a code field see the `_py` and `_hc` code that runs before its block.
  useEffect(() => {
    const pythonBefore = (blockId: string) => {
      const parts: string[] = [];
      let done = false;
      const walk = (blocks: any[]) => {
        for (const b of blocks) {
          if (done) return;
          if (b.id === blockId) { done = true; return; }
          if (b.type === "ym" && /^_(py|hc)(_.+)?$/.test(b.props.key)) {
            try {
              const v = JSON.parse(b.props.value);
              const src = typeof v === "string" ? v : v?.source;
              if (typeof src === "string" && !src.startsWith("$")) parts.push(src.endsWith("\n") ? src : src + "\n");
            } catch { /* not readable yet */ }
          }
          walk(b.children ?? []);
        }
      };
      walk(editor.document);
      return parts.join("");
    };
    setEnv({ pythonBefore });
  }, [editor]);

  /** Each ym block's value when the last report's run started, by key and occurrence ("_py#0"). */
  const ranValues = useRef(new Map<string, string>());
  const snapshotValues = useCallback(() => {
    const values = new Map<string, string>();
    const seen: Record<string, number> = {};
    const walk = (blocks: any[]) => {
      for (const b of blocks) {
        if (b.type === "ym") {
          const nth = (seen[b.props.key] = (seen[b.props.key] ?? -1) + 1);
          values.set(`${b.props.key}#${nth}`, normalJson(b.props.value));
        }
        walk(b.children ?? []);
      }
    };
    walk(editor.document);
    return values;
  }, [editor]);

  /** Which names each ym block can use, which exist after it, and each `_py` block's outputs, from a report. */
  const indexAvailability = useCallback((report: VarReport | null) => {
    const before = new Map<string, Set<string>>();
    const after = new Map<string, Set<string>>();
    const outputs = new Map<string, BlockOutputs>();
    if (report) {
      const seen: Record<string, number> = {};
      // Before any block: the document's _vars and data. A block the report doesn't have
      // (one added since it ran) sees what the block before it left.
      let last = new Set(report.vars.filter((v) => ["_vars", "_data", "ym", "import"].includes(v.source ?? "")).map((v) => v.name));
      const walk = (blocks: any[]) => {
        for (const b of blocks) {
          if (b.type === "ym") {
            const key = b.props.key;
            const nth = (seen[key] = (seen[key] ?? -1) + 1);
            const avail = availableAt(report, key, nth);
            const ran = report.blocks.filter((r) => r.key === key && !r.include)[nth];
            if (ran?.outputs) {
              outputs.set(b.id, { outputs: ran.outputs, ms: ran.ms, ran: ranValues.current.get(`${key}#${nth}`) });
            } else if (!ran && report.error && PY_KEY.test(key)) {
              outputs.set(b.id, { outputs: [], notRun: true, ran: ranValues.current.get(`${key}#${nth}`) });
            }
            if (avail) {
              before.set(b.id, avail);
              const run = report.blocks.filter((r) => r.key === key && !r.include)[nth];
              last = new Set([...avail, ...(run?.defined ?? [])]);
              after.set(b.id, last);
            } else {
              before.set(b.id, last);
            }
          }
          walk(b.children ?? []);
        }
      };
      walk(editor.document);
    }
    afterBlock.current = after;
    setEnv({ availableByBlock: before, outputsByBlock: outputs });
  }, [editor]);

  /** Takes in a report (from a render, or an inspection) whose run started with blocks as 'snapshot'. */
  const applyReport = useCallback((report: VarReport, snapshot: Map<string, string>) => {
    ranValues.current = snapshot;
    setEnv({ vars: report });
    indexAvailability(report);
    setVarsError(report.error);
  }, [indexAvailability]);
  const applyReportRef = useRef(applyReport);
  applyReportRef.current = applyReport;

  // Inspection renders the unsaved text, so it runs a moment after typing stops.
  const inspectSeq = useRef(0);
  const inspect = useCallback(async () => {
    const { host: h, docPath: d } = getEnv();
    if (!h || !d) return;
    const seq = ++inspectSeq.current;
    setVarsBusy(true);
    try {
      const snapshot = snapshotValues();
      const report = await h.inspectVars(d, currentRef.current());
      if (seq !== inspectSeq.current) return;
      applyReport(report, snapshot);
    } catch (e: any) {
      if (seq === inspectSeq.current) setVarsError(String(e.message));
    } finally {
      if (seq === inspectSeq.current) setVarsBusy(false);
    }
  }, [applyReport, snapshotValues]);
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;
  const currentRef = useRef(current);
  currentRef.current = current;

  // The names a `{{ }}` or `$var` at the cursor can use.
  /** The names that exist at a block: those after the last ym block above it. */
  const namesAt = useCallback((blockId: string | null): Set<string> | null => {
    const report = getEnv().vars;
    if (!report) return null;
    const base = new Set(report.vars.filter((v) => ["_vars", "_data", "ym"].includes(v.source ?? "")).map((v) => v.name));
    if (!blockId) return base;
    const own = getEnv().availableByBlock.get(blockId);
    if (own) return own;
    let last: Set<string> | null = null;
    const walk = (blocks: any[]): boolean => {
      for (const b of blocks) {
        if (b.id === blockId) return true;
        if (b.type === "ym" && afterBlock.current.has(b.id)) last = afterBlock.current.get(b.id)!;
        if (walk(b.children ?? [])) return true;
      }
      return false;
    };
    walk(editor.document);
    return last ?? base;
  }, [editor]);
  const atCursor = useMemo(() => (vars ? namesAt(cursorId) : null), [vars, cursorId, namesAt]);

  const insertVar = (path: string) => {
    editor.focus();
    const text = `{{ ${path} }}`;
    const at = editor.getTextCursorPosition().block;
    // A card (or any block without inline text) would be replaced by the inserted text:
    // the reference goes in a new paragraph after it instead.
    if (!Array.isArray((at as any).content)) {
      const [added] = editor.insertBlocks([{ type: "paragraph", content: text }] as any, at, "after");
      if (added) editor.setTextCursorPosition(added, "end");
      return;
    }
    editor.insertInlineContent(text);
  };

  /** /export: `_export` is front matter, so add it there (or find it) and put the cursor in it. */
  const [frontCursor, setFrontCursor] = useState<{ pos: number; n: number } | undefined>();
  const addExport = () => {
    if (!doc) return;
    let front = doc.front;
    let m = /^_export:[^\n]*\n?/m.exec(front);
    if (!m) {
      front = (front && !front.endsWith("\n") ? front + "\n" : front) + "_export:\n  ";
      applyFront(front);
      m = /^_export:[^\n]*\n?/m.exec(front)!;
    }
    // Just inside the mapping: the end of the `_export:` line's next line, or the new "  ".
    const after = m.index + m[0].length;
    const lineEnd = front.indexOf("\n", after);
    setFrontCursor((c) => ({ pos: lineEnd < 0 ? front.length : lineEnd, n: (c?.n ?? 0) + 1 }));
    setPanel("settings");
  };
  const addExportRef = useRef(addExport);
  addExportRef.current = addExport;

  const applyFront = (front: string) => {
    if (!doc) return;
    const next = { ...doc, front };
    setDoc(next);
    setYaml(serializeYmDocument({ ...next, blocks: fromEditor(editor.document) }, { lineWidth, original: baseText.current }));
    scheduleSave();
  };

  // The `_vars` editor in its own window, talking to this one with postMessage.
  const popup = useRef<Window | null>(null);
  const sendState = () => {
    if (!popup.current || popup.current.closed || !doc || !docPath) return;
    popup.current.postMessage({ type: "vars:state", front: doc.front, vars: getEnv().vars, doc: docPath } satisfies VarsMessage, "*");
  };
  const popOut = () => {
    popup.current = window.open("?view=vars", "ym-vars", "width=640,height=760");
  };
  useEffect(() => {
    const onMessage = (e: MessageEvent<VarsMessage>) => {
      if (!popup.current || e.source !== popup.current) return;
      if (e.data?.type === "vars:hello") sendState();
      if (e.data?.type === "vars:front") applyFront(e.data.front);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });
  useEffect(sendState, [doc?.front, vars, docPath]); // eslint-disable-line react-hooks/exhaustive-deps

  const varItems = useMemo(
    () => (q: string) => {
      const report = getEnv().vars;
      if (!report) return Promise.resolve([] as DefaultReactSuggestionItem[]);
      return Promise.resolve(
        complete(report.vars, q.trim(), atCursor ?? undefined, "").slice(0, 30).map((c) => ({
          title: c.label,
          subtext: c.detail,
          group: "Variables",
          onItemClick: () => editor.insertInlineContent(`{{ ${c.insert} }}`),
        })),
      );
    },
    [editor, atCursor],
  );

  // --- raw YAML, back to the blocks ------------------------------------------------
  const [problems, setProblems] = useState<Problem[]>([]);
  const [yamlNote, setYamlNote] = useState<string | null>(null);
  const yamlTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flash = (ids: string[]) =>
    requestAnimationFrame(() => ids.forEach((id) => {
      const el = document.querySelector(`.page [data-id="${id}"]`);
      if (!el) return;
      el.classList.remove("flash");
      void (el as HTMLElement).offsetWidth; // restart the animation
      el.classList.add("flash");
    }));
  const applyYaml = (text: string) => {
    const si = getEnv().schema;
    if (!si || !doc) return;
    const found = yamlProblems(text);
    setProblems(found);
    if (found.length) {
      setYamlNote(`Line ${found[0].line}: ${found[0].message}. The blocks keep the last YAML that parsed.`);
      return;
    }
    let parsed: EditorDoc;
    try {
      parsed = parseYmDocument(text, si);
    } catch (e: any) {
      setYamlNote(String(e.message).split("\n")[0]);
      return;
    }
    setYamlNote(null);
    baseText.current = text; // comments typed in the YAML tab are kept too
    if (parsed.front !== doc.front || parsed.preamble !== doc.preamble) {
      setDoc({ preamble: parsed.preamble, front: parsed.front, contentKey: parsed.contentKey });
      scheduleSave();
    }
    const next = parsed.blocks.length ? parsed.blocks : [{ type: "paragraph", content: [] } as EditorBlock];
    const patch = blockDiff(fromEditor(editor.document), next);
    if (!patch) return;
    const ids = editor.document.map((b) => b.id);
    const insert = toEditor(patch.insert);
    let made: string[] = [];
    if (patch.remove) {
      made = editor.replaceBlocks(ids.slice(patch.start, patch.start + patch.remove), insert as any).insertedBlocks.map((b) => b.id);
    } else if (insert.length) {
      made = (patch.start < ids.length
        ? editor.insertBlocks(insert as any, ids[patch.start], "before")
        : editor.insertBlocks(insert as any, ids[ids.length - 1], "after")).map((b) => b.id);
    }
    flash(made);
  };
  const pendingYaml = useRef<string | null>(null);
  const onYamlEdit = (text: string) => {
    pendingYaml.current = text;
    clearTimeout(yamlTimer.current);
    yamlTimer.current = setTimeout(() => { pendingYaml.current = null; applyYaml(text); }, 350);
  };
  const onYamlBlur = () => {
    // Apply what's pending, then (once React has the new state) show the YAML as it will be saved.
    clearTimeout(yamlTimer.current);
    const text = pendingYaml.current;
    pendingYaml.current = null;
    if (text !== null) applyYaml(text);
    setTimeout(() => { if (!yamlProblems(text ?? "").length) setYaml(currentRef.current()); }, 40);
  };

  // A new width rewraps the YAML view at once; the file changes on the next save.
  useEffect(() => {
    if (doc) setYaml(current());
  }, [lineWidth]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Leaves the open document without saving it again: it was renamed or deleted (saved first). */
  const forgetDoc = () => {
    clearTimeout(saveTimer.current);
    edited.current = false;
    configRef.current = null;
    setConfigText(null);
    setDocPath(null);
    setDoc(null);
    setEnv({ docPath: null, vars: null, blockError: null });
    setRender(null);
    setLastGood(null);
    setTrace(null);
    setTraceUnseen(false);
  };

  const save = useCallback(async () => {
    if (!docPath) return "";
    if (sharedLocked.current) { edited.current = false; return ""; } // a locked shared file is never written
    clearTimeout(saveTimer.current);
    edited.current = false;
    const text = current();
    setSaveMark({ state: "saving" });
    try {
      await host.saveDocument(docPath, text);
    } catch (e: any) {
      setSaveMark({ state: "failed", error: String(e?.message ?? e) });
      throw e;
    }
    setSaveMark({ state: "saved", at: new Date().toLocaleTimeString() });
    baseText.current = text;
    setSavedYaml(text);
    setYaml(text);
    setStatus(`Saved ${new Date().toLocaleTimeString()}`);
    return text;
  }, [current, docPath, host]);

  // --- rendering and live preview -----------------------------------------------------
  //
  // The document runs only when asked: "save" saves, then renders the file (Render PDF,
  // Ctrl Enter). Opening shows the PDF of an earlier render instead (showLastRender). Each
  // render also gives the variables, completions and hover values. "text" renders unsaved text
  // to a preview copy (ymprint 0.22+); autosave made it unused here, but the host keeps it.
  type RenderMode = "save" | "text";
  /** The YAML the PDF was last rendered from: the status bar says when the document differs. */
  const [renderedYaml, setRenderedYaml] = useState<string | null>(null);
  /** Counts the renders started and the documents opened: an earlier PDF that arrives after either is dropped. */
  const renderCount = useRef(0);
  const [findingLast, setFindingLast] = useState(false);
  const canText = useRef(false);
  const renderBusy = useRef(false);
  const renderQueued = useRef<RenderMode | null>(null);
  const [lastGood, setLastGood] = useState<RenderResult | null>(null);

  const markFailedBlock = useCallback((r: RenderResult) => {
    const at = r.error;
    if (r.ok || !at?.block || !at.occurrence || at.include_chain?.length || !doc) {
      setEnv({ blockError: null });
      return null;
    }
    const id = locateBlock({ ...doc, blocks: fromEditor(editor.document) }, at.block, at.occurrence);
    setEnv({ blockError: id ? { id, message: briefError(r.log) } : null });
    return id;
  }, [doc, editor]);

  const runRender = useCallback(async (mode: RenderMode) => {
    const d = getEnv().docPath;
    if (!d || configRef.current !== null) return;
    if (renderBusy.current) {
      // One render at a time; the latest request wins, and a save beats a preview.
      if (renderQueued.current !== "save") renderQueued.current = mode;
      return;
    }
    renderBusy.current = true;
    renderCount.current++;
    setFindingLast(false);
    setRendering(true);
    setEnv({ running: true });
    try {
      if (mode === "save") {
        await save();
        setProjectTick((t) => t + 1);
      }
      const ran = currentRef.current();
      const snapshot = snapshotValues();
      const r = await host.renderPdf(d, mode === "text" ? { text: ran } : undefined);
      // Another document was opened meanwhile: this PDF isn't its.
      if (getEnv().docPath !== d) return;
      if (r.unsupported) {
        canText.current = false;
        setStatus("Live preview of unsaved changes needs ymprint 0.22: save to render");
        return;
      }
      if (r.ok) {
        canText.current = !!r.canRenderText;
        setLastGood(r);
      }
      setRender(r);
      setRenderedYaml(ran);
      if (r.report) {
        // ymprint 0.35+: the render reported its variables and outputs itself.
        inspectSeq.current++;
        setVarsBusy(false);
        applyReportRef.current(r.report, snapshot);
      } else {
        void inspectRef.current();
      }
      const failedId = markFailedBlock(r);
      if (!r.ok) {
        // The block shows the short message; the whole traceback goes to the Traceback tab.
        setTrace((t) => nextTrace(t, { at: new Date(), log: r.log, brief: briefError(r.log), where: errorPlace(r.error), blockId: failedId }));
        setTraceUnseen(panelRef.current !== "traceback");
      } else {
        // Only the current error matters: a render that gets through clears it.
        setTrace(null);
        setTraceUnseen(false);
      }
      const took = r.ms < 1000 ? `${r.ms} ms` : `${(r.ms / 1000).toFixed(1)} s`;
      setStatus(r.ok ? `${mode === "text" ? "Previewed" : "Rendered"} in ${took}` : "Render failed");
    } catch (e: any) {
      setStatus(String(e?.message ?? e));
    } finally {
      // A PDF of an earlier render still on its way (showLastRender) is older than this one.
      if (getEnv().docPath === d) renderCount.current++;
      renderBusy.current = false;
      setRendering(false);
      setEnv({ running: false });
      const next = renderQueued.current;
      renderQueued.current = null;
      if (next) runRender(next);
    }
  }, [host, save, markFailedBlock, snapshotValues]);

  /** Shows the PDF an earlier render left, and what it said of the variables, for the document just opened as 'opened'. */
  const showLastRender = useCallback(async (path: string, opened: string) => {
    const count = ++renderCount.current;
    const current = () => count === renderCount.current && getEnv().docPath === path;
    // The blocks as opened, before any edit made while the pages load.
    const values = snapshotValues();
    setFindingLast(true);
    try {
      const r = await host.lastRender(path);
      if (!current()) return;
      if (!r) return;
      setRender(r);
      setLastGood(r);
      setRenderedYaml(r.earlier?.stale ? null : opened);
      if (r.report) {
        // With the document changed since, there's no telling which blocks: each output is marked as older.
        applyReportRef.current(r.report, r.earlier?.stale ? new Map([...values.keys()].map((k) => [k, ""])) : values);
      }
    } catch (e: any) {
      if (current()) setStatus(`The last PDF can't be shown: ${String(e?.message ?? e)}`);
    } finally {
      if (count === renderCount.current) setFindingLast(false);
    }
  }, [host, snapshotValues]);
  const showLastRenderRef = useRef(showLastRender);
  showLastRenderRef.current = showLastRender;

  const renderPdf = useCallback(async () => {
    setPanel("pdf");
    await runRender("save");
  }, [runRender]);

  /**
   * Autosave: a moment after typing stops the document is saved (not rendered: that's
   * Ctrl Enter). A change that leaves the YAML as saved (such as opening a file) isn't saved.
   */
  const flushSave = useCallback(async () => {
    clearTimeout(saveTimer.current);
    if (!edited.current || !getEnv().docPath) return;
    if (currentRef.current() === savedRef.current) { edited.current = false; setSaveMark((m) => (m.state === "pending" ? { state: "saved" } : m)); return; }
    await save();
  }, [save]);
  flushSaveRef.current = flushSave;
  const scheduleSave = useCallback(() => {
    if (loading.current) return;
    edited.current = true;
    if (!sharedLocked.current) setSaveMark((m) => (m.state === "pending" ? m : { state: "pending" }));
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { flushSaveRef.current().catch(() => {}); }, AUTOSAVE_DELAY_MS);
  }, []);
  // Closing the window: save first, then close.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!edited.current) return;
      e.preventDefault();
      e.returnValue = "";
      flushSaveRef.current().then(() => window.close());
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  // Concept C: Ctrl . in a block opens the Block panel and moves there.
  const inspectorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onInspect = () => {
      setPanel("block");
      const tryFocus = (n: number) => { if (!focusFirst(inspectorRef.current) && n > 0) requestAnimationFrame(() => tryFocus(n - 1)); };
      requestAnimationFrame(() => tryFocus(10));
    };
    window.addEventListener("ym:inspect", onInspect);
    return () => window.removeEventListener("ym:inspect", onInspect);
  }, []);
  // A card asks to open a file: a block's partial ("Open partial").
  useEffect(() => {
    const onOpenFile = (e: Event) => {
      const path = (e as CustomEvent<string>).detail;
      if (path) loadRef.current(path).catch((err) => setStatus(String(err?.message ?? err)));
    };
    window.addEventListener("ym:open", onOpenFile);
    return () => window.removeEventListener("ym:open", onOpenFile);
  }, []);
  // The project's blocks changed ("Use as block"): read the open document again, with
  // the new schema, so the slash menu and its cards know the block.
  const openRef = useRef<{ path: string | null; document: boolean }>({ path: null, document: false });
  openRef.current = { path: docPath, document: configText === null };
  useEffect(() => {
    const onBlocks = () => {
      const { path, document } = openRef.current;
      if (path && document) loadRef.current(path).catch((err) => setStatus(String(err?.message ?? err)));
    };
    window.addEventListener("ym:blocks-changed", onBlocks);
    return () => window.removeEventListener("ym:blocks-changed", onBlocks);
  }, []);
  useEffect(() => {
    if (blockUi !== "inspector" && panel === "block") setPanel("yaml");
  }, [blockUi, panel]);

  // Enter on a block selected in the document (arrowed onto) goes into its main field.
  useEffect(() => {
    setLeaveEditor(editor as any);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (!target.closest?.(".bn-editor") || target.closest(".ym-card")) return;
      const sel = (editor as any).prosemirrorView?.state.selection;
      const node = sel?.node;
      if (!node) return;
      const id = node.attrs?.id ?? editor.getTextCursorPosition().block.id;
      const block = editor.getBlock(id);
      if (block?.type !== "ym") return;
      e.preventDefault();
      e.stopPropagation();
      focusMain(block.id);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        renderPdf();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, renderPdf]);
  // Tab on a bullet with sub-bullets moves only that line in: its sub-bullets stay at
  // their depth (BlockNote would take them along, one level deeper). One undo step.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (!target.closest?.(".bn-editor") || target.closest(".ym-card")) return;
      const pos = editor.getTextCursorPosition();
      const block = pos.block;
      if (!/ListItem$/.test(block.type) || !block.children.length || !pos.prevBlock || !editor.canNestBlock()) return;
      e.preventDefault();
      e.stopPropagation();
      const kids = block.children;
      editor.transact(() => {
        editor.removeBlocks(kids.map((k) => k.id));
        editor.nestBlock();
        editor.insertBlocks(kids as any, block.id, "after");
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor]);

  // A block (such as _hc) placed inside a list would be saved as list text: it moves
  // out, to just after the list item it was put under, and keeps the cursor.
  const liftOutOfLists = useCallback(() => {
    const moves: { block: any; after: string }[] = [];
    for (const top of editor.document) {
      if (!/ListItem$/.test(top.type)) continue;
      const visit = (bs: any[]) => bs.forEach((b) => (b.type === "ym" ? moves.push({ block: b, after: top.id }) : visit(b.children ?? [])));
      visit(top.children);
    }
    if (!moves.length) return;
    editor.transact(() => {
      for (const m of moves.reverse()) {
        editor.removeBlocks([m.block.id]);
        editor.insertBlocks([m.block], m.after, "after");
      }
    });
    focusMainSoon(moves[moves.length - 1].block.id);
  }, [editor]);

  // A `_conditional` card holds exactly its two clauses, Then and Else, each with at
  // least one block to type in; a clause is never anywhere else. A drag, a paste or
  // an undo can leave it otherwise: this puts it back, in one step.
  const fixConditionals = useCallback(() => {
    const isCard = (b: any) => b.type === "ym" && b.children?.some((c: any) => c.type === "ymClause");
    const fixes: (() => void)[] = [];
    const visit = (blocks: any[], parent: any) => {
      for (const b of blocks) {
        if (b.type === "ymClause" && !(parent && isCard(parent))) {
          // A clause out of its card: its blocks, in its place.
          const kids = b.children ?? [];
          fixes.push(() => editor.replaceBlocks([b.id], kids.length ? kids : [{ type: "paragraph" }]));
          continue;
        }
        if (isCard(b)) {
          const clauses = b.children.filter((c: any) => c.type === "ymClause");
          const strays = b.children.filter((c: any) => c.type !== "ymClause");
          const then = clauses.find((c: any) => c.props.branch !== "else");
          const otherwise = clauses.find((c: any) => c.props.branch === "else");
          const extra = clauses.filter((c: any) => c !== then && c !== otherwise);
          const ordered = b.children.length === 2 && b.children[0] === then && b.children[1] === otherwise;
          const empty = clauses.filter((c: any) => !c.children?.length);
          if (!ordered || empty.length) {
            fixes.push(() => {
              const clause = (c: any, branch: string, more: any[] = []) => ({
                type: "ymClause", props: { ...(c?.props ?? { shape: "list" }), branch },
                children: [...(c?.children ?? []), ...more].length ? [...(c?.children ?? []), ...more] : [{ type: "paragraph" }],
              });
              // Blocks that landed beside the clauses (a Tab, a drop) go after the card.
              if (strays.length) {
                editor.removeBlocks(strays.map((s: any) => s.id));
                editor.insertBlocks(strays, b.id, "after");
              }
              editor.updateBlock(b.id, { children: [clause(then, "content"), clause(otherwise, "else", extra.flatMap((x: any) => x.children ?? []))] } as any);
            });
          }
        }
        if (b.children?.length) visit(b.children, b);
      }
    };
    visit(editor.document, null);
    if (fixes.length) editor.transact(() => fixes.forEach((f) => f()));
  }, [editor]);

  // Tab and Shift Tab don't cross a clause's edge: a block stays in its branch, or out of it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (!target.closest?.(".bn-editor") || target.closest(".ym-card")) return;
      const pos = editor.getTextCursorPosition();
      const parent = editor.getParentBlock(pos.block.id) as any;
      const prev = pos.prevBlock as any;
      const intoCard = !e.shiftKey && prev && (prev.type === "ymClause" || (prev.type === "ym" && prev.children?.some((c: any) => c.type === "ymClause")));
      const outOfClause = e.shiftKey && parent?.type === "ymClause";
      if (!intoCard && !outOfClause) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor]);

  // Focus keys. Ctrl B shows or hides the project pane; Ctrl 8 goes to it. Ctrl 0 goes
  // to the side pane, and again cycles its tabs; Ctrl 9 returns to the editor where
  // the cursor was. Captured first, so BlockNote's Ctrl B (bold) never sees it.
  // The Traceback tab is there when there is a traceback to read.
  const sidePanels = (["yaml", "pdf", "vars", ...(blockUi === "inspector" ? ["block" as const] : []), "settings", ...(trace || panel === "traceback" ? ["traceback" as const] : [])] as const);
  const focusKeys = useRef({ showProject, showSide, panel, sidePanels: sidePanels as readonly string[] });
  focusKeys.current = { showProject, showSide, panel, sidePanels };
  const lastInEditor = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const page = wrap.current;
    const remember = (e: FocusEvent) => { lastInEditor.current = e.target as HTMLElement; };
    page?.addEventListener("focusin", remember);
    const after = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn));
    const focusPanel = (p: string) => after(() => {
      const sel = { yaml: ".side .cm-content", pdf: ".side .pages", vars: ".vars-panel input", block: ".block-panel input, .block-panel", settings: ".front .cm-content", traceback: ".traceback-panel .tb-go, .traceback-panel pre" }[p];
      const el = (sel ? document.querySelector<HTMLElement>(sel) : null) ?? document.querySelector<HTMLElement>(".side .tabs button.on");
      el?.focus();
    });
    const toEditor = () => {
      const el = lastInEditor.current;
      if (el?.isConnected && !el.classList.contains("bn-editor")) el.focus();
      else editor.focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const { showProject: shown, showSide: sideShown, panel: now, sidePanels: panels } = focusKeys.current;
      const inSide = Boolean((document.activeElement as HTMLElement | null)?.closest(".side"));
      if (e.code === "KeyI") {
        // Italic is Markdown you can see: Ctrl I wraps the selection in *.
        const view = (editor as any).prosemirrorView;
        const t = document.activeElement as HTMLElement | null;
        if (!view || !t?.closest(".bn-editor") || t.closest(".ym-card")) return;
        wrapSelection(view, "*");
      } else if (e.code === "KeyB") {
        if (shown && document.activeElement?.closest("#project-pane")) toEditor();
        toggleProject(!shown);
      } else if (e.code === "Digit8") {
        if (!shown) toggleProject(true);
        after(() => (document.querySelector<HTMLElement>("#project-pane .pj-file:not(:disabled)") ?? document.querySelector<HTMLElement>("#project-pane"))?.focus());
      } else if (e.code === "Digit0") {
        if (!sideShown) toggleSide(true);
        const next = inSide ? panels[(panels.indexOf(now) + 1) % panels.length] : now;
        if (next !== now) setPanel(next as typeof now);
        focusPanel(next);
      } else if (e.code === "Digit9") {
        toEditor();
      } else if (e.code === "Backslash") {
        if (sideShown && inSide) toEditor();
        toggleSide(!sideShown);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); page?.removeEventListener("focusin", remember); };
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- slides: frame lanes, layouts, the strip, the board and presenting ---------------
  //
  // In a deck (`_doc.slides: true`, or a render that reported slides) each top-level
  // heading is a slide. Everything here reads the slides from the editor's blocks
  // and writes back what an author would: `_slide` and `_frame` lines.
  const [docTick, setDocTick] = useState(0);
  // The included partials' parameters, which the Variables pane offers to copy into `_vars`.
  const incRefs = useMemo(() => (doc ? includeRefs(editor.document as any[]) : []), [docTick, doc]); // eslint-disable-line react-hooks/exhaustive-deps
  const incParams = useIncludeParams(host, docPath, incRefs, vars);
  const varNames = useMemo(() => {
    try { return new Set(readVars(doc?.front ?? "").map((r) => r.name)); } catch { return new Set<string>(); }
  }, [doc?.front]);
  const toggleParams = (ps: IncludeParam[], on: boolean) => {
    if (!doc || !ps.length) return;
    let front = doc.front;
    try {
      for (const p of ps) front = on ? addVar(front, p.name, p.default, p.note, p.text) : removeVar(front, p.name);
    } catch (e: any) {
      setStatus(`Couldn't change _vars: ${e?.message ?? e}`);
      return;
    }
    applyFront(front);
    setStatus(on ? `Added to _vars: ${ps.map((p) => p.name).join(", ")}` : `Taken out of _vars: ${ps.map((p) => p.name).join(", ")}`);
  };
  const [topCursor, setTopCursor] = useState<string | null>(null);
  const shownRender = render?.ok ? render : lastGood;
  const slideMap = shownRender?.slides ?? null;
  const deck = !!doc && configText === null && isDeck(doc.front, slideMap);
  const layouts = useMemo(() => deckLayouts(doc?.front ?? "", slideMap), [doc?.front, slideMap]);
  // ymprint 0.28+ reads `_frame` anywhere in a slide; an older one only under the slide's heading.
  const nestedFrames = !!shownRender?.nestedFrames;
  const slides = useMemo(() => (deck ? readSlides(flatBlocks(editor.document), layouts, nestedFrames) : []),
    [deck, layouts, nestedFrames, docTick, editor]); // eslint-disable-line react-hooks/exhaustive-deps
  // Each slide's page in the last render: by its title, as slides move, are added or
  // deleted between renders (by position only when the titles agree).
  const pageOf = useMemo(() => {
    const pages = slideMap?.pages ?? [];
    const norm = (t: string) => plainTitle(t).replace(/\s+/g, " ").toLowerCase();
    const used = new Set<number>();
    const out = slides.map((s, i) => {
      const want = norm(s.title);
      if (pages[i] && norm(pages[i].title) === want && !used.has(i)) { used.add(i); return pages[i]; }
      return undefined;
    });
    return slides.map((s, i) => {
      if (out[i]) return out[i];
      const k = pages.findIndex((p, n) => !used.has(n) && norm(p.title) === norm(s.title));
      if (k < 0) return undefined;
      used.add(k);
      return pages[k];
    });
  }, [slides, slideMap]);
  const here = useMemo(() => slideAt(slides, topCursor), [slides, topCursor]);
  const [picker, setPicker] = useState<{ slide: number } | null>(null);
  const [pickPreview, setPickPreview] = useState<string | null>(null);
  const [board, setBoard] = useState<{ slide: number; n: number } | null>(null);
  const [presenting, setPresenting] = useState<number | null>(null);
  const [stripFocus, setStripFocus] = useState(0);
  const [frameMenu, setFrameMenu] = useState<QuickItem[] | null>(null);
  const deckRef = useRef({ deck, slides, layouts, here });
  deckRef.current = { deck, slides, layouts, here };

  // The lanes, the layout chips, and what `_slide` / `_frame` lines offer.
  useEffect(() => {
    const view = (editor as any).prosemirrorView;
    if (!deck) {
      setLanes(view, noLanes());
      if (getEnv().deck) setEnv({ deck: null });
      return;
    }
    const byBlock = new Map<string, LaneInfo>();
    const chips = new Map<string, ChipInfo>();
    const layoutOf = new Map<string, string>();
    for (const s of slides) {
      const previewing = picker?.slide === s.index && pickPreview ? pickPreview : null;
      const lay = previewing ?? s.layout;
      const frames = layouts[lay] ?? BUILTIN_LAYOUTS.default;
      const moved = previewing ? previewFrames(s, previewing, layouts) : null;
      const first = contentFrames(frames)[0];
      s.blockIds.forEach((id) => layoutOf.set(id, s.layout));
      let prev: string | null = null;
      let afterLine = false;
      for (const it of s.items) {
        if (it.directive) {
          if (!moved) byBlock.set(it.id, { lane: laneOf(frames, it.frame), frame: it.frame });
          prev = it.frame;
          afterLine = !moved;
          continue;
        }
        const frame = moved?.get(it.id) ?? it.frame;
        const start = frame !== prev ? (afterLine ? undefined : frame === first ? "dashed" : "solid") : undefined;
        byBlock.set(it.id, { lane: laneOf(frames, frame), frame, start, preview: !!moved });
        prev = frame;
        afterLine = false;
      }
      // One layout control per slide: its `_slide` line, or this chip when it has none.
      if (!s.slideBlockId || previewing) chips.set(s.headingId, { layout: lay, frames, current: here?.slide.index === s.index ? here.frame : null, preview: !!previewing });
    }
    const cur = here?.slide.slideBlockId ? { line: here.slide.slideBlockId, frame: here.frame } : null;
    setEnv({ deck: { layouts, layoutOf, current: cur } });
    setLanes(view, { byBlock, chips });
  }, [deck, slides, layouts, here, picker, pickPreview, editor]);

  /** A slide's content replaced: blocks (snapshots) and `_frame` lines; with 'layout', its `_slide` too. One undo step. */
  const rewriteSlide = (slide: Slide, entries: ({ block: any } | { frame: string })[], layout?: string) => {
    const anchor = slide.settingIds.length ? slide.settingIds[slide.settingIds.length - 1] : slide.headingId;
    const made = entries.map((e) => ("block" in e ? e.block : { type: "ym", props: { key: "_frame", value: JSON.stringify(e.frame) } }));
    editor.transact(() => {
      const ids = slide.items.map((it) => it.id).filter((id) => editor.getBlock(id));
      if (ids.length) editor.removeBlocks(ids);
      if (made.length) editor.insertBlocks(made as any, anchor, "after");
      if (layout !== undefined) {
        const own = slide.slideBlockId ? editor.getBlock(slide.slideBlockId) : undefined;
        if (own) {
          let v: unknown = null;
          try { v = JSON.parse((own.props as any).value); } catch { /* replaced */ }
          editor.updateBlock(own, { props: { value: JSON.stringify(withLayout(v, layout)) } as any });
        } else editor.insertBlocks([{ type: "ym", props: { key: "_slide", value: JSON.stringify(layout) } }] as any, slide.headingId, "after");
      }
    });
  };
  const snapshots = (entries: Entry[]) => entries.map((e) => ("id" in e ? { block: editor.getBlock(e.id) } : e));

  /** The top-level blocks an action applies to: those selected, else the cursor's (or the focused card's). */
  const targetBlocks = (): string[] => {
    const active = document.activeElement as HTMLElement | null;
    const card = active?.closest?.(".ym-card") ? active.closest(".page [data-id]")?.getAttribute("data-id") : null;
    const ids = card ? [card] : (editor.getSelection()?.blocks.map((b) => b.id) ?? [editor.getTextCursorPosition().block.id]);
    return [...new Set(ids.map((id) => topLevelId(editor, id)))];
  };
  const moveToFrame = (target: "next" | "prev" | string) => {
    const { slides: ss, layouts: ls } = deckRef.current;
    const ids = targetBlocks();
    const at = slideAt(ss, ids[0]);
    if (!at) return setStatus("Put the cursor in a slide's content to send it to another frame.");
    const r = sendToFrame(at.slide, ids, target, ls);
    if ("error" in r) return setStatus(r.error);
    rewriteSlide(at.slide, snapshots(r.entries));
    setStatus(r.note ?? "");
    requestAnimationFrame(() => {
      try { editor.setTextCursorPosition(ids[0], "end"); } catch { /* a block with no text */ }
      flash(ids);
    });
  };
  const openFrameMenu = () => {
    const { slides: ss, layouts: ls } = deckRef.current;
    const at = slideAt(ss, targetBlocks()[0]);
    if (!at) return setStatus("Put the cursor in a slide's content to send it to another frame.");
    const frames = ls[at.slide.layout] ?? BUILTIN_LAYOUTS.default;
    setFrameMenu(frames.map((f, i) => ({ label: `${i + 1}  ${f.name}`, detail: f.name === at.frame ? "here now" : undefined, run: () => moveToFrame(f.name) })));
  };
  const applyLayout = (index: number, layout: string) => {
    const s = deckRef.current.slides[index];
    if (!s) return;
    const r = relayout(s, layout, deckRef.current.layouts);
    if ("error" in r) return setStatus(r.error);
    rewriteSlide(s, snapshots(r.entries), layout);
    setStatus(`${r.note}. Ctrl Z undoes it.`);
  };
  const openPicker = (fromId?: string | null) => {
    const { slides: ss, here: h } = deckRef.current;
    const s = fromId ? slideAt(ss, topLevelId(editor, fromId))?.slide : h?.slide ?? ss[0];
    if (!s) return setStatus("Put the cursor in a slide to pick its layout.");
    setPickPreview(null);
    setPicker({ slide: s.index });
  };
  const newSlide = () => {
    const { slides: ss } = deckRef.current;
    const cur = topLevelId(editor, editor.getTextCursorPosition().block.id);
    const s = slideAt(ss, cur)?.slide;
    const after = s ? s.blockIds[s.blockIds.length - 1] : cur;
    const own = s?.slideBlockId ? editor.getBlock(s.slideBlockId) : undefined;
    const made = editor.insertBlocks([
      { type: "heading", props: { level: 1 }, content: "" },
      ...(own ? [{ type: "ym", props: { key: "_slide", value: (own.props as any).value } }] : []),
      { type: "paragraph", content: "" },
    ] as any, after, "after");
    editor.setTextCursorPosition(made[0].id, "start");
    editor.focus();
    setStatus(own ? `New slide, ${slideLayoutName(own)} like the one before: type its title` : "New slide: type its title");
  };
  const goToFrame = (index: number, frame: string) => {
    const s = deckRef.current.slides[index];
    if (!s) return;
    const it = s.items.find((x) => x.frame === frame && !x.directive);
    const id = it?.id ?? s.headingId;
    try { editor.setTextCursorPosition(id, it ? "start" : "end"); } catch { /* a block with no text */ }
    editor.focus();
    document.querySelector(`.page [data-id="${id}"]`)?.scrollIntoView({ block: "center" });
    flash([id]);
    if (!it && frame !== "title") setStatus(`${frame} is empty: Ctrl ] or Ctrl Shift ] sends a block there.`);
  };
  const stripActions = {
    show: (i: number) => {
      const s = deckRef.current.slides[i];
      if (s) document.querySelector(`.page [data-id="${s.headingId}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    },
    enter: (i: number) => {
      const s = deckRef.current.slides[i];
      if (!s) return;
      editor.setTextCursorPosition(s.headingId, "end");
      editor.focus();
    },
    move: (i: number, dir: -1 | 1) => {
      const { slides: ss } = deckRef.current;
      const t = slideMoveTarget(ss, i, dir);
      if (!t) return;
      const blocks = ss[i].blockIds.map((id) => editor.getBlock(id)).filter(Boolean);
      editor.transact(() => {
        editor.removeBlocks(ss[i].blockIds);
        editor.insertBlocks(blocks as any, t.ref, t.place);
      });
      setStatus(`Slide moved ${dir < 0 ? "up" : "down"}: Ctrl Z undoes it`);
    },
    duplicate: (i: number) => {
      const s = deckRef.current.slides[i];
      if (!s) return;
      const copies = s.blockIds.map((id) => withoutIds(editor.getBlock(id)));
      editor.insertBlocks(copies as any, s.blockIds[s.blockIds.length - 1], "after");
      setStatus("Slide duplicated");
    },
    remove: (i: number) => {
      const s = deckRef.current.slides[i];
      if (!s) return;
      editor.removeBlocks(s.blockIds);
      setStatus(`Deleted “${s.title || "Untitled"}”: Ctrl Z brings it back`);
    },
  };
  const present = () => {
    const pages = shownRender?.pageUrls ?? [];
    if (!pages.length) return setStatus("Render the deck first (Ctrl Enter): presenting shows its pages.");
    const page = here ? pageOf[here.slide.index]?.page : undefined;
    setPresenting(page ? page - 1 : 0);
  };
  const openBoard = () => {
    const { slides: ss, here: h } = deckRef.current;
    const s = h?.slide ?? ss[0];
    if (!s) return setStatus("Put the cursor in a slide to see it as a board.");
    setBoard((b) => ({ slide: s.index, n: (b?.n ?? 0) + 1 }));
  };
  /** The board's frames, written back as the slide's content. */
  const fromBoard = (index: number, byFrame: Map<string, any[]>) => {
    const s = deckRef.current.slides[index];
    if (!s) return;
    const frames = deckRef.current.layouts[s.layout] ?? BUILTIN_LAYOUTS.default;
    const byKey = new Map<string, any>();
    const subIds = new Set<string>();
    const groups: [string, string[]][] = frames.map((f) => {
      const keep = (byFrame.get(f.name) ?? []).filter((b) => !isEmptyBlock(b));
      let sub = false;
      return [f.name, keep.map((b, i) => {
        const k = `${f.name}\u0000${i}`;
        byKey.set(k, b);
        if (b.type === "heading" && !nestedFrames) sub = true;
        if (sub) subIds.add(k);
        return k;
      })];
    });
    const r = writeFrames(groups, contentFrames(frames)[0], subIds);
    if ("error" in r) return setStatus(r.error);
    rewriteSlide(s, r.entries.map((e) => ("id" in e ? { block: byKey.get(e.id) } : e)));
  };
  const slideKeys = useRef({ moveToFrame, openFrameMenu, openPicker, newSlide, openBoard, present, overlay: false, deck });
  slideKeys.current = {
    moveToFrame, openFrameMenu, openPicker, newSlide, openBoard, present, deck,
    overlay: !!(picker || board || presenting !== null || frameMenu || quick !== null),
  };
  // Slide keys: Ctrl ] / Ctrl [ (next / previous frame), Ctrl Shift ] (a frame by name),
  // Ctrl Shift L (layout), Ctrl Shift Enter (new slide), Ctrl Shift B (board), Ctrl 7
  // (the strip), F5 (present). Only in a deck, and not while something is open over it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = slideKeys.current;
      if (!k.deck || k.overlay) return;
      const mod = e.ctrlKey || e.metaKey;
      let fn: (() => void) | null = null;
      if (e.key === "F5" && !mod && !e.altKey && !e.shiftKey) fn = k.present;
      else if (mod && !e.altKey) {
        if (e.code === "BracketRight") fn = e.shiftKey ? k.openFrameMenu : () => k.moveToFrame("next");
        else if (e.code === "BracketLeft" && !e.shiftKey) fn = () => k.moveToFrame("prev");
        else if (e.code === "KeyL" && e.shiftKey) fn = () => k.openPicker();
        else if (e.key === "Enter" && e.shiftKey) fn = k.newSlide;
        else if (e.code === "KeyB" && e.shiftKey) fn = k.openBoard;
        else if (e.code === "Digit7" && !e.shiftKey) fn = () => setStripFocus((n) => n + 1);
      }
      if (!fn) return;
      e.preventDefault();
      e.stopPropagation();
      fn();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // The chip (or a `_slide` line's Pick…) opens the picker; a `_slide` line's menu changes the layout.
  useEffect(() => {
    const onPick = (e: Event) => slideKeys.current.openPicker((e as CustomEvent<string>).detail);
    const onSet = (e: Event) => {
      const { blockId, layout } = (e as CustomEvent<{ blockId: string; layout: string }>).detail;
      const s = deckRef.current.slides.find((x) => x.slideBlockId === blockId);
      if (s) applyLayoutRef.current(s.index, layout);
    };
    window.addEventListener("ym:layout-picker", onPick);
    window.addEventListener("ym:set-layout", onSet);
    return () => { window.removeEventListener("ym:layout-picker", onPick); window.removeEventListener("ym:set-layout", onSet); };
  }, []);
  const applyLayoutRef = useRef(applyLayout);
  applyLayoutRef.current = applyLayout;
  const slashRef = useRef<Pick<SlashActions, "deckFrames" | "newSlide">>({ deckFrames: () => null, newSlide });
  slashRef.current = {
    newSlide,
    deckFrames: () => {
      const { deck: d, layouts: ls, here: h, slides: ss } = deckRef.current;
      if (!d) return null;
      const s = h?.slide ?? ss[0];
      const frames = ls[s?.layout ?? "default"] ?? BUILTIN_LAYOUTS.default;
      return { frames: frames.map((f) => f.name), current: h?.frame ?? null };
    },
  };
  const boardFrames = (index: number): { frames: BoardFrame[]; aspect: number } | null => {
    const s = slides[index];
    if (!s) return null;
    const lay = layouts[s.layout] ?? BUILTIN_LAYOUTS.default;
    const page = pageOf[index];
    const fromRender = page && page.layout === s.layout ? page : null;
    const size = fromRender?.size ?? pageSizeOf(doc?.front ?? "");
    return {
      aspect: size[0] / size[1],
      frames: lay.map((f) => {
        const r = fromRender?.frames.find((x) => x.name === f.name);
        const box: [number, number, number, number] = r
          ? [r.box[0] / size[0], r.box[1] / size[1], r.box[2] / size[0], r.box[3] / size[1]]
          : [0.05 + f.box[0] * 0.9, 0.06 + f.box[1] * 0.88, f.box[2] * 0.9, f.box[3] * 0.88];
        const blocks = s.items.filter((it) => it.frame === f.name && !it.directive).map((it) => editor.getBlock(it.id)).filter(Boolean);
        return { frame: f, box, blocks };
      }),
    };
  };


  // Dropped image files: saved to _graphics/ and placed after the block under the pointer.
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const over = (e: DragEvent) => {
      if (Array.from(e.dataTransfer?.items ?? []).some((i) => i.kind === "file")) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      const files = imageFiles(e.dataTransfer);
      const { host: h, docPath: d } = getEnv();
      if (!files.length || !h || !d) return;
      e.preventDefault();
      e.stopPropagation();
      const target = (e.target as HTMLElement).closest("[data-id]")?.getAttribute("data-id") ?? undefined;
      insertImages(editor, h, d, files, target).catch((err) => setStatus(String(err.message)));
    };
    el.addEventListener("dragover", over, true);
    el.addEventListener("drop", drop, true);
    return () => {
      el.removeEventListener("dragover", over, true);
      el.removeEventListener("drop", drop, true);
    };
  }, [editor]);

  // --- files and projects: New File, Open File, Open Project, New Project, Save As -----

  const openFolder = (f: string) => {
    setProjectFolder(f);
    toggleProject(true);
    setProjectTick((t) => t + 1);
    setFocusPane((n) => n + 1);
  };
  const fail = (e: any) => setStatus(String(e?.message ?? e));
  const saveAs = async () => {
    const from = getEnv().docPath;
    if (!from) return;
    const to = await host.pickSaveAs(from, projectFolder);
    if (!to) return;
    clearTimeout(saveTimer.current);
    const r = await host.saveDocumentAs(from, to, currentRef.current());
    edited.current = false;
    await load(r.path);
    setRecentDocs((list) => [r.path, ...list.filter((p) => p !== r.path)]);
    setStatus(`Saved as ${baseName(r.path)}${r.copied.length ? `, with ${r.copied.length} image${r.copied.length === 1 ? "" : "s"}` : ""}`);
  };
  // A focus key, as if pressed (the handler above has what each one does).
  const pressFocusKey = (code: string) => window.dispatchEvent(new KeyboardEvent("keydown", { code, ctrlKey: true, bubbles: true }));
  const commandList: (MenuCommand & { run: () => unknown; palette?: false })[] = [
    { id: "new", group: "File", label: "New File", keys: "Ctrl N", run: async () => load(await host.newDocument()) },
    { id: "open", group: "File", label: "Open File…", keys: "Ctrl O", run: async () => { const p = await host.pickDocument(); if (p) await load(p); } },
    { id: "open-folder", group: "File", label: "Open Project…", keys: "Ctrl K Ctrl O", run: async () => { const f = await host.pickFolder("open"); if (f) openFolder(f); } },
    { id: "new-project", group: "File", label: "New Project…", run: async () => {
      const f = await host.pickFolder("new-project");
      if (!f) return;
      const r = await host.initProject(f);
      openFolder(f);
      setStatus(`Started the project ${baseName(r.config)}`);
    } },
    { id: "quick-open", group: "File", label: "Go to a Document…", keys: "Ctrl P", run: () => setQuick("") },
    { id: "save", group: "File", label: "Save", keys: "Ctrl S", disabled: !docPath, run: async () => {
      if (!getEnv().docPath) return;
      if (untitledRef.current) return saveAs();
      // Saving is automatic; Ctrl S saves now. Ctrl Enter renders.
      await save();
    } },
    { id: "save-as", group: "File", label: "Save As…", keys: "Ctrl Shift S", disabled: !docPath, run: saveAs },
    { id: "close-folder", group: "File", label: "Close Project", disabled: !projectFolder, run: () => { setProjectFolder(null); setProjectTick((t) => t + 1); } },

    { id: "undo", group: "Edit", label: "Undo", keys: "Ctrl Z", disabled: !docPath, run: () => { editor.focus(); editor.undo(); } },
    { id: "redo", group: "Edit", label: "Redo", keys: "Ctrl Shift Z", disabled: !docPath, run: () => { editor.focus(); editor.redo(); } },
    { id: "italic", group: "Edit", label: "Italic (wrap in *)", keys: "Ctrl I", disabled: !docPath, run: () => {
      const view = (editor as any).prosemirrorView;
      if (view) wrapSelection(view, "*");
    } },

    { id: "toggle-project", group: "View", label: showProject ? "Hide the Project Pane" : "Show the Project Pane", keys: "Ctrl B", run: () => toggleProject(!showProject) },
    { id: "toggle-outputs", group: "View", label: "Show Python Outputs", checked: !hideOutputs, run: () => setHideOutputs(!hideOutputs) },
    { id: "toggle-side", group: "View", label: showSide ? "Hide the Side Pane" : "Show the Side Pane", keys: "Ctrl \\", run: () => toggleSide(!showSide) },
    { id: "focus-project", group: "View", label: "Go to the Project Pane", keys: "Ctrl 8", run: () => pressFocusKey("Digit8") },
    { id: "focus-editor", group: "View", label: "Go to the Document", keys: "Ctrl 9", run: () => pressFocusKey("Digit9") },
    { id: "focus-side", group: "View", label: "Go to the Side Pane (again: next tab)", keys: "Ctrl 0", run: () => { if (!showSide) toggleSide(true); pressFocusKey("Digit0"); } },
    { id: "wrap", group: "View", label: `YAML Line Width: ${lineWidth} (next: ${nextWidth(lineWidth)})`, run: () => {
      const n = nextWidth(lineWidth);
      setLineWidth(n);
      try { localStorage.setItem("ym.lineWidth", String(n)); } catch { /* not kept */ }
      setStatus(`YAML lines now wrap at ${n}`);
    } },

    ...(deck ? [
      { id: "new-slide", group: "Slides", label: "New Slide", keys: "Ctrl Shift Enter", run: newSlide },
      { id: "layout", group: "Slides", label: "Pick the Slide's Layout…", keys: "Ctrl Shift L", run: () => openPicker() },
      { id: "frame-next", group: "Slides", label: "Send Block to the Next Frame", keys: "Ctrl ]", run: () => moveToFrame("next") },
      { id: "frame-prev", group: "Slides", label: "Send Block to the Previous Frame", keys: "Ctrl [", run: () => moveToFrame("prev") },
      { id: "frame-pick", group: "Slides", label: "Send Block to a Frame…", keys: "Ctrl Shift ]", run: openFrameMenu },
      { id: "board", group: "Slides", label: "Board View of the Slide", keys: "Ctrl Shift B", run: openBoard },
      { id: "strip", group: "Slides", label: "Go to the Slide Strip", keys: "Ctrl 7", run: () => setStripFocus((n) => n + 1) },
      { id: "present", group: "Slides", label: "Present from This Slide", keys: "F5", run: present },
    ] : []),

    { id: "render", group: "Render", label: "Render PDF", keys: "Ctrl Enter", disabled: !docPath, run: () => renderPdf() },
    ...(trace ? [{ id: "traceback", group: "Render", label: "Show the Last Error's Traceback", run: () => { toggleSide(true); setPanel("traceback"); } }] : []),

    { id: "commands", group: "Help", label: "Find a Command…", keys: "Ctrl Shift P", palette: false as const, run: () => setQuick(">") },
    { id: "block-ui", group: "Help", label: `Block Fields Shown As: ${uiName(blockUi)} (next: ${uiName(nextUi(blockUi))})`, run: () => {
      setBlockUi(nextUi(blockUi));
      setStatus(`A block's other fields (Ctrl .) now show as: ${uiName(nextUi(blockUi))}`);
    } },
    { id: "about", group: "Help", label: "About YmStudio", run: () => setAbout(true) },
  ];
  const commandsRef = useRef(commandList);
  commandsRef.current = commandList;
  // The menu's accelerator and the page's key handler may both see a key: run once.
  const lastRun = useRef({ id: "", at: 0 });
  const runCommand = (id: string) => {
    if (id === "commands") return setQuick(">");
    const now = Date.now();
    if (lastRun.current.id === id && now - lastRun.current.at < 400) return;
    lastRun.current = { id, at: now };
    const c = commandsRef.current.find((x) => x.id === id);
    if (c) Promise.resolve(c.run()).catch(fail);
  };
  const runCommandRef = useRef(runCommand);
  runCommandRef.current = runCommand;

  // File keys, as in VS Code: Ctrl N, Ctrl O, Ctrl K Ctrl O (or Ctrl Shift O), Ctrl S,
  // Ctrl Shift S, Ctrl P, Ctrl Shift P. Captured first, ahead of the editor's own keys.
  useEffect(() => {
    let chord = 0;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      // Ctrl itself (pressed again for the chord's second key) changes nothing.
      if (["Control", "Meta", "Shift", "Alt"].includes(e.key)) return;
      let id: string | null = null;
      if (Date.now() - chord < 2000 && e.code === "KeyO" && !e.shiftKey) id = "open-folder";
      else if (e.code === "KeyK" && !e.shiftKey) {
        chord = Date.now();
        e.preventDefault();
        e.stopPropagation();
        return;
      } else if (e.code === "KeyN" && !e.shiftKey) id = "new";
      else if (e.code === "KeyO") id = e.shiftKey ? "open-folder" : "open";
      else if (e.code === "KeyS") id = e.shiftKey ? "save-as" : "save";
      else if (e.code === "KeyP") id = e.shiftKey ? "commands" : "quick-open";
      chord = 0;
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      runCommandRef.current(id);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Quick Open's documents: those recently opened, then the open project's (or the
  // document's folder's).
  useEffect(() => {
    if (quick === null) return;
    let gone = false;
    (async () => {
      const recent = await host.recentDocuments().catch(() => [] as string[]);
      const root = projectFolder ?? (docPath && !untitled ? dirName(docPath) : null);
      const listed = root ? await host.listFolder(root).catch(() => null) : null;
      const seen = new Set<string>();
      const items: QuickItem[] = [];
      const add = (path: string, detail: string) => {
        if (seen.has(path)) return;
        seen.add(path);
        items.push({ label: baseName(path), detail, run: () => { load(path).catch(fail); } });
      };
      for (const p of recent) add(p, `recent · ${dirName(p)}`);
      for (const f of listed?.files ?? []) add(joinPath(listed!.root, f), f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ".");
      if (!gone) setQuickFiles(items);
    })();
    return () => { gone = true; };
  }, [quick !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = yaml !== savedYaml;
  dirtyRef.current = dirty;
  const items = useMemo(() => (q: string) => Promise.resolve(filterSuggestionItems(slashItems(editor, info, {
    addExport: () => addExportRef.current(),
    deckFrames: () => slashRef.current.deckFrames(),
    newSlide: () => slashRef.current.newSlide(),
    newDrawing: drawingApp ? () => {
      const at = editor.getTextCursorPosition().block;
      setDrawing({ source: null, blockId: at.id });
    } : null,
  }), q)), [editor, info, drawingApp]);
  const name = (docPath ? baseName(docPath).replace(untitled ? /\.ya?ml$/i : /$^/, "") : "No document");

  // Above the YAML and Python editors: whether what's typed is on disk yet (saving is automatic).
  const saveMarkEl = shared?.locked
    ? <span className="save-mark locked">Read-only</span>
    : <span className={`save-mark ${saveMark.state}`} role="status" aria-live="polite"
        title={saveMark.state === "failed" ? saveMark.error : "Changes are saved automatically a moment after you stop typing"}>
        {saveMark.state === "pending" ? "Unsaved changes…"
          : saveMark.state === "saving" ? "Saving…"
          : saveMark.state === "failed" ? "Not saved: " + (saveMark.error ?? "the file couldn't be written")
          : saveMark.at ? `Saved ${saveMark.at}` : "All changes saved"}
      </span>;

  return (
    <div className="shell">
      <header className="bar">
        <button className={showProject ? "pane-toggle on" : "pane-toggle"} onClick={() => toggleProject(!showProject)}
          aria-pressed={showProject} aria-label="Project pane" title={showProject ? "Hide the project pane (Ctrl B)" : "Show the project pane (Ctrl B)"}>
          <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden>
            <rect x="1" y="1.5" width="16" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <rect x="1.7" y="2.2" width="5" height="11.6" rx="1" fill={showProject ? "currentColor" : "none"} />
            <line x1="7" y1="2" x2="7" y2="14" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>
        <div className="doc">
          <span className="name">{name}</span>
          <span className={dirty ? "dot on" : "dot"} title={dirty ? "Unsaved changes" : "Saved"} />
          {untitled && (
            <button className="save-as" onClick={() => runCommand("save-as")} title="Not saved anywhere yet: choose where (Ctrl S or Ctrl Shift S)">
              Save… <kbd>Ctrl S</kbd>
            </button>
          )}
        </div>
        <div className="actions">
          <button className="primary" onClick={renderPdf} disabled={!docPath || rendering} title="Render the PDF (Ctrl Enter)">
            {rendering ? "Rendering…" : "Render PDF"} <kbd>Ctrl ↵</kbd>
          </button>
          {docPath && (
            <button className={showSide ? "pane-toggle side-toggle on" : "pane-toggle side-toggle"} onClick={() => toggleSide(!showSide)}
              aria-pressed={showSide} aria-label="Side pane" title={showSide ? "Hide the side pane: YAML, PDF, … (Ctrl \\)" : "Show the side pane: YAML, PDF, … (Ctrl \\)"}>
              <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden>
                <rect x="1" y="1.5" width="16" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <rect x="11.3" y="2.2" width="5" height="11.6" rx="1" fill={showSide ? "currentColor" : "none"} />
                <line x1="11" y1="2" x2="11" y2="14" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            </button>
          )}
          <AppMenu commands={commandList} onRun={runCommand} />
        </div>
      </header>
      <main ref={mainRef} className={`${showProject ? "split with-project" : "split"}${configText !== null ? " config-mode" : ""}${showSide && docPath ? "" : " no-side"}`}
        style={{ ...(paneWidths.project ? { "--project-w": `${paneWidths.project}px` } : {}), ...(paneWidths.side ? { "--side-col": `${paneWidths.side}px` } : {}) } as React.CSSProperties}>
        {showProject && (
          <ProjectPanel host={host} docPath={docPath} folder={projectFolder} onOpen={(p, o) => load(p, o)}
            refreshKey={projectTick} focusRequest={focusPane} onClose={() => toggleProject(false)}
            beforeFileChange={async (p) => { if (p === getEnv().docPath) await flushSaveRef.current(); }}
            onRenamed={(from, to) => { if (from === getEnv().docPath) { forgetDoc(); load(to).catch(fail); } }}
            onDeleted={(p) => { if (p === getEnv().docPath) { forgetDoc(); setStatus(`${baseName(p)} deleted`); } }} />
        )}
        <div className="editor-col">
        {showProject && <PaneResizer pane="project" label="Folder pane width" width={() => paneWidth("project")} onWidth={(w) => sizePane("project", w)} onDrag={(x) => dragPane("project", x)} />}
        {showSide && docPath && configText === null && <PaneResizer pane="side" label="Side pane width" width={() => paneWidth("side")} onWidth={(w) => sizePane("side", w)} onDrag={(x) => dragPane("side", x)} />}
        {deck && (
          <SlideStrip current={here?.slide.index ?? null} focusRequest={stripFocus} actions={stripActions}
            slides={slides.map((s, i) => {
              const p = pageOf[i];
              return {
                // The title as the PDF shows it (markup and variables done), when rendered.
                title: p?.title ?? plainTitle(s.title),
                thumb: p && shownRender?.pageUrls?.[p.page - 1],
                shrunk: p?.frames.filter((f) => f.scale < SHRUNK).map((f) => f.name),
              };
            })} />
        )}
        <section className={deck ? "page deck" : "page"} ref={wrap}>
          {deck && configText === null && (
            <SlideBar layout={here ? here.slide.layout : null} frame={here?.frame ?? null} onRun={runCommand}
              frames={here ? contentFrames(layouts[here.slide.layout] ?? BUILTIN_LAYOUTS.default).length : 0} />
          )}
          {pasted && <PasteToast state={pasted} onChoose={choosePaste} onClose={() => setPasted(null)} />}
          <VarHover container={wrap} namesAt={namesAt} />
          {configText !== null && pyFile && docPath && (
            <div className="config-page py-page">
              <div className="cfg-head"><h2>{baseName(docPath)}</h2>{saveMarkEl}</div>
              <p className="hint">A Python file of the project: a document's <code>_py</code> can <code>import {baseName(docPath).replace(/\.py$/i, "")}</code> when it is at the project's root. Saved as you type; documents use the new version at their next render.</p>
              <PyFileEditor key={docPath} path={docPath} value={configText}
                onChange={(t) => { configRef.current = t; setConfigText(t); setYaml(t); scheduleSave(); }} />
            </div>
          )}
          {shared && docPath && (
            <div className={shared.locked ? "shared-bar locked" : "shared-bar"} role="status">
              {shared.locked
                ? <span><b>Shared file, read-only.</b> It's outside this project ({docPath}), so other projects may use it too.</span>
                : <span><b>Editing a shared file.</b> Changes are saved to {docPath}, and every project that uses it sees them.</span>}
              {shared.locked
                ? <button onClick={() => { setShared({ locked: false }); setStatus("Editing a shared file: saved as you type"); }}>Edit this shared resource</button>
                : <button onClick={() => { flushSaveRef.current().finally(() => setShared({ locked: true })); }}>Done editing</button>}
            </div>
          )}
          {configText !== null && !pyFile && (
            <div className="config-page">
              <div className="cfg-head"><h2>{dataFile ? `Data: ${dataFile}` : "Project config"}</h2>{saveMarkEl}</div>
              {dataFile ? (
                <p className="hint">Values the project's documents read by this name: <code>{`{{ ${dataFile}.key }}`}</code> in text, <code>{`${dataFile}["key"]`}</code> in Python. {shared?.locked ? "Read-only while it's locked." : "Saved as you type."}</p>
              ) : <p className="hint">Its <code>_doc</code>, <code>_style</code> and <code>_tablestyle</code> are the house style of every document under this folder; <code>_data</code>, <code>_build</code>, <code>_add</code>, <code>_render</code> and <code>_hooks</code> say what the project holds and how <code>ym build</code> makes it.</p>}
              <ConfigEditor key={docPath ?? ""} value={configText} schema={dataFile ? ANY_YAML : configSchema} cursorAt={pageCursor} label={dataFile ? `Data file ${dataFile}` : "Project config"} readOnly={Boolean(shared?.locked)}
                onChange={(t) => { configRef.current = t; setConfigText(t); setYaml(t); scheduleSave(); }} />
            </div>
          )}
          {!docPath && <Welcome recent={recentDocs} onCommand={runCommand} onOpen={(p) => load(p).catch(fail)} />}
          {/* Command mode's keyboard focus (blockModes.ts): outside the editor, so no caret. */}
          <div ref={modes.sink} className="ym-cmd-sink" tabIndex={-1} aria-label="Command mode: arrows move between blocks, Enter edits" />
          {modes.command && (
            <div className="ym-cmd-hint" role="status">
              <b>Command mode</b> <kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Shift</kbd> <kbd>↑</kbd><kbd>↓</kbd> select more · <kbd>Enter</kbd> edit · <kbd>a</kbd>/<kbd>b</kbd> add above/below · <kbd>d</kbd><kbd>d</kbd> delete · <kbd>x</kbd> <kbd>c</kbd> <kbd>v</kbd> cut copy paste · <kbd>z</kbd> undelete
            </div>
          )}
          <BlockNoteView editor={editor} slashMenu={false} theme="light" className={configText !== null ? "hidden-editor" : undefined} editable={!shared?.locked}
            onChange={() => { liftOutOfLists(); fixConditionals(); updateScope(); setYaml(current()); indexAvailability(getEnv().vars); scheduleSave(); setDocTick((t) => t + 1); }}
            onSelectionChange={() => {
              settleNodeSelection();
              updateScope();
              const b = editor.getTextCursorPosition().block;
              setCursorId(b.id);
              setTopCursor(topLevelId(editor, b.id));
              if (b.type === "ym") setEnvStore({ activeBlock: b.id });
            }}>
            <SuggestionMenuController triggerCharacter="/" getItems={items} />
            <SuggestionMenuController triggerCharacter="{{" getItems={varItems} />
          </BlockNoteView>
        </section>
        </div>
        <aside className="side">
          <nav className="tabs">
            {sidePanels.map((p) => (
              <button key={p} className={panel === p ? "on" : ""} onClick={() => setPanel(p)}>
                {{ yaml: "YAML", pdf: "PDF", vars: "Variables", block: "Block", settings: "Front matter", traceback: "Traceback" }[p]}
                {p === "traceback" && panel !== "traceback" && trace && traceUnseen && <span className="tab-badge" aria-label="new error">!</span>}
              </button>
            ))}
          </nav>
          {panel === "yaml" && (
            <div className="yaml-wrap">
              <YamlPane value={yaml} onEdit={onYamlEdit} onBlur={onYamlBlur} problems={problems} />
              {yamlNote && <p className="yaml-note" role="alert">{yamlNote}</p>}
              <pre className="yaml-text" data-testid="yaml" aria-hidden>{yaml}</pre>
            </div>
          )}
          {panel === "pdf" && <PdfPanel render={render} lastGood={lastGood} rendering={rendering} finding={findingLast}
            stale={yaml !== renderedYaml} onRender={() => renderPdf()} onTraceback={() => setPanel("traceback")}
            cursor={deck && here && pageOf[here.slide.index] ? { slide: slideMap!.pages.indexOf(pageOf[here.slide.index]!), frame: here.frame } : null}
            onGoTo={(rendered, frame) => { const i = pageOf.indexOf(slideMap?.pages[rendered]); if (i >= 0) goToFrame(i, frame); }} />}
          {panel === "traceback" && (
            <TracebackPanel entry={trace} onGoTo={(id) => focusMain(id)} />
          )}
          {panel === "block" && (
            <div className="block-panel" ref={inspectorRef}>
              <BlockInspector
                getBlock={(id) => editor.getBlock(id) as any}
                update={(id, v) => { const b = editor.getBlock(id); if (b) editor.updateBlock(b, { props: { value: JSON.stringify(v ?? null) } as any }); }} />
            </div>
          )}
          {panel === "vars" && doc && (
            <div className="vars-panel">
              <div className="vp-status">
                <span className={varsBusy ? "busy" : ""}>
                  {varsBusy ? "Running the document…" : vars ? `${vars.vars.filter((v) => v.type !== "module").length} variables` : "Not run yet: Ctrl Enter renders it, or Refresh runs it"}
                </span>
                <button onClick={() => inspect()} disabled={varsBusy}>Refresh</button>
              </div>
              {varsError && <p className="ym-error vp-error">Stopped at an error, so later variables may be missing: {varsError}</p>}
              <VarsEditor front={doc.front} vars={vars} onChange={applyFront} onPopOut={popOut} />
              <h3 className="vp-h">All variables</h3>
              <Inspector atCursor={atCursor} onInsert={insertVar} params={incParams} inVars={varNames} onToggle={toggleParams} />
            </div>
          )}
          {panel === "settings" && doc && (
            <div className="front">
              <p>This document's own configuration: <code>_doc</code>, <code>_style</code> and <code>_tablestyle</code> override the project's, beside its <code>_vars</code>, <code>_data</code> and <code>_export</code>. Schema: <code>{schemaFrom}</code></p>
              <ConfigEditor key={docPath ?? ""} value={doc.front} schema={frontSchema} label="Front matter" onChange={applyFront} cursorAt={frontCursor} />
            </div>
          )}
        </aside>
      </main>
      <footer className="statusbar">
        <span className="status" role="status">{status}</span>
        {deck && here && (
          <span className="sb-where" title="The slide and frame the cursor is in">
            Slide {here.slide.index + 1} of {slides.length}{here.frame ? ` · ${here.frame}` : ""}
          </span>
        )}
        {trace && (
          <button className="sb-error" onClick={() => runCommand("traceback")} title="The last render stopped at an error: its traceback">
            ⚠ Error <span>Traceback</span>
          </button>
        )}
        {docPath && configText === null && !rendering && !findingLast && yaml !== renderedYaml && (
          <button className="sb-stale" onClick={() => renderPdf()}
            title={render ? "The PDF, variables and outputs are from an earlier version: render now" : "Render the PDF, and see its variables and outputs"}>
            {!render ? "Not rendered yet" : render.earlier?.sure === false ? "The PDF may be out of date" : "Edited since the last render"} · <kbd>Ctrl Enter</kbd>
          </button>
        )}
      </footer>
      {picker && slides[picker.slide] && (
        <LayoutPicker layouts={layouts} current={slides[picker.slide].layout}
          used={[...new Set(slides.map((s) => s.layout))]}
          onPreview={setPickPreview}
          onPick={(l) => { const i = picker.slide; setPicker(null); setPickPreview(null); applyLayout(i, l); backToEditor(editor); }}
          onClose={() => { setPicker(null); setPickPreview(null); backToEditor(editor); }} />
      )}
      {board && (() => {
        const b = boardFrames(board.slide);
        const s = slides[board.slide];
        if (!b || !s) return null;
        return (
          <Board key={board.n} title={s.title} layout={s.layout} aspect={b.aspect} frames={b.frames}
            onChange={(m) => fromBoard(board.slide, m)}
            onClose={() => { setBoard(null); backToEditor(editor); }} />
        );
      })()}
      {presenting !== null && (
        <Presenter pages={shownRender?.pageUrls ?? []} start={presenting} onClose={() => { setPresenting(null); backToEditor(editor); }} />
      )}
      {frameMenu && (
        <QuickOpen initial="" files={frameMenu} commands={[]} placeholder="Send to which frame? Type to filter, Enter sends"
          onClose={() => { setFrameMenu(null); backToEditor(editor); }} />
      )}
      {drawing && drawingApp && host && docPath && (
        <DrawingEditor url={drawingApp.url} host={host} docPath={docPath} target={drawing} page={render?.page ?? lastGood?.page ?? null}
          onSaved={(source, first) => {
            if (first) {
              // The new drawing goes in after the block the slash command was typed in (an empty paragraph is replaced).
              const at = drawing.blockId ? editor.getBlock(drawing.blockId) : undefined;
              // A _drawing block where ymprint has one (0.30+); else an _img, which 0.29 prints the same.
              const key = info?.byCode.has("_drawing") ? "_drawing" : "_img";
              const block = { type: "ym" as const, props: { key, value: JSON.stringify({ source }) } };
              let id: string;
              if (at && at.type === "paragraph" && !(at.content as any[])?.length) id = editor.updateBlock(at, block as any).id;
              else id = editor.insertBlocks([block as any], at ?? editor.document[editor.document.length - 1], "after")[0].id;
              setDrawing({ source, blockId: id });
            } else if (drawing.blockId && info?.byCode.has("_drawing")) {
              // A drawing an _img showed becomes a _drawing block once it's saved from the drawing editor.
              const b = editor.getBlock(drawing.blockId) as any;
              if (b?.type === "ym" && b.props.key === "_img") {
                let value: unknown = null;
                try { value = JSON.parse(b.props.value); } catch { /* not ours to change */ }
                const as = value && typeof value === "object" ? imgAsDrawing(value as Record<string, unknown>) : null;
                if (as) editor.updateBlock(b, { props: { ...b.props, key: "_drawing", value: JSON.stringify(as) } } as any);
              }
            }
            setEnv({ assetsVersion: getEnv().assetsVersion + 1 });
            // The document's YAML may not change (a drawing edited again), but what it prints does:
            // its picture, and the geometry and properties a namespace gives: Ctrl Enter shows it.
            if (!first) setRenderedYaml(null);
          }}
          onClose={() => { setDrawing(null); backToEditor(editor); }} />
      )}
      {about && <AboutDialog host={host} onClose={() => { setAbout(false); backToEditor(editor); }} />}
      {quick !== null && (
        <QuickOpen initial={quick} files={quickFiles} onClose={() => { setQuick(null); backToEditor(editor); }}
          commands={commandList.filter((c) => c.palette !== false && !c.disabled).map((c) => ({ label: c.label, detail: c.keys, run: () => runCommand(c.id) }))} />
      )}
    </div>
  );
}

const renderedWhen = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * The PDF tab. Opening a document shows the PDF its last render left; a Stale badge
 * says when the document has changed since the pages were made. After a failed render it keeps the last good pages (dimmed), with a
 * quiet note: the error is on its block, and its traceback in the Traceback tab,
 * so a half-typed block doesn't blank the preview.
 *
 * A deck's pages show each slide's frames as outlines (from the render's slide map),
 * the cursor's frame lit, and a badge on a frame whose content was shrunk to fit.
 * With the pages focused (Ctrl 0) the arrow keys go from frame to frame, and Enter
 * (or a click) puts the cursor at that frame's first block.
 */
function PdfPanel({ render, lastGood, rendering, finding, stale, onRender, onTraceback, cursor, onGoTo }: {
  render: RenderResult | null;
  lastGood: RenderResult | null;
  rendering: boolean;
  /** Looking for the PDF of an earlier render (on opening) */
  finding: boolean;
  /** The document has changed since these pages were rendered */
  stale: boolean;
  onRender: () => void;
  onTraceback: () => void;
  /** The slide (0-based) and frame the cursor is in */
  cursor?: { slide: number; frame: string | null } | null;
  onGoTo?: (slide: number, frame: string) => void;
}) {
  const shown = render ? (render.ok ? render : lastGood) : null;
  const map = shown?.slides;
  const outlines = useMemo(() => (map?.pages ?? []).flatMap((p, si) => p.frames.map((f) => ({ slide: si, page: p.page, frame: f.name }))), [map]);
  const [focus, setFocus] = useState<number | null>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const cursorPage = cursor ? map?.pages[cursor.slide]?.page : undefined;
  // The page of the slide the cursor is in comes into view (unless the pages are being used).
  useEffect(() => {
    const el = pagesRef.current;
    if (!el || cursorPage == null || el.contains(document.activeElement)) return;
    el.querySelector(`[data-page="${cursorPage}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursorPage]);
  if (!render) return <p className="hint">{rendering ? "Rendering…" : finding ? "Opening the last PDF…" : "Not rendered yet. Ctrl Enter renders the PDF, with the variables, completions and outputs."}</p>;
  const onKey = (e: React.KeyboardEvent) => {
    if (!outlines.length) return;
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
    if (step) {
      e.preventDefault();
      const from = focus ?? Math.max(0, outlines.findIndex((o) => o.slide === cursor?.slide && o.frame === cursor?.frame)) - (step > 0 ? 1 : -1);
      const next = Math.min(outlines.length - 1, Math.max(0, from + step));
      setFocus(next);
      pagesRef.current?.querySelector(`[data-page="${outlines[next].page}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && focus != null) {
      e.preventDefault();
      onGoTo?.(outlines[focus].slide, outlines[focus].frame);
    } else if (e.key === "Escape") setFocus(null);
  };
  // A PDF with no record of the render that made it (ym build, a colleague's): it may or may not match.
  const unsure = stale && shown?.earlier?.sure === false;
  return (
    <div className="pdf-panel">
      {/* An error is the block's to show; here, only a quiet note that these pages are older. */}
      {render.ok && shown && !rendering && (stale || shown.earlier) && (
        <p className="pdf-note" role="status">
          {stale && <span className="stale-badge">{unsure ? "May be stale" : "Stale"}</span>}
          {shown.earlier ? `Rendered ${renderedWhen(shown.earlier.renderedAt)}. ` : ""}
          {unsure ? "Nothing says which version of the document it was made from."
            : stale ? "The document has changed since." : "Data and partials it uses may have changed since."}{" "}
          {/* Opening runs no Python: without a report kept from that render, the variables wait for one. */}
          {shown.earlier && !shown.report && "Variables, completions and outputs appear after a render. "}
          <button className="link" onClick={onRender}>Render now</button>
        </p>
      )}
      {!render.ok && (
        <p className="pdf-note" role="status">
          {shown && <span className="stale-badge">Stale</span>}
          {shown ? "Showing the last good render: the latest stopped at an error." : "Nothing to show yet: the render stopped at an error."}{" "}
          <button className="link" onClick={onTraceback}>Traceback</button>
        </p>
      )}
      {shown && (
        <div className={["pages", rendering ? "busy" : "", render.ok ? "" : "stale"].join(" ").trim()} tabIndex={0} aria-label="PDF pages"
          ref={pagesRef} onKeyDown={onKey} onBlur={() => setFocus(null)}>
          {shown.pageUrls?.length
            ? shown.pageUrls.map((u, i) => {
              const si = map?.pages.findIndex((p) => p.page === i + 1) ?? -1;
              const slide = si >= 0 ? map!.pages[si] : null;
              return (
                <div key={i} className="pdf-page" data-page={i + 1}>
                  <img src={u} alt={`PDF page ${i + 1}`} />
                  {slide && (
                    <svg className="frame-outlines" viewBox={`0 0 ${slide.size[0]} ${slide.size[1]}`} preserveAspectRatio="none" aria-hidden>
                      {slide.frames.map((f) => {
                        const k = outlines.findIndex((o) => o.slide === si && o.frame === f.name);
                        const on = cursor?.slide === si && cursor.frame === f.name;
                        const [x, y, w, h] = f.box;
                        return (
                          <g key={f.name} className={`fo${on ? " on" : ""}${k === focus ? " focus" : ""}${f.filled ? "" : " empty"}`}
                            onMouseDown={(e) => e.preventDefault()} onClick={() => onGoTo?.(si, f.name)}>
                            <rect x={x} y={y} width={w} height={h} vectorEffect="non-scaling-stroke" />
                            <title>{`${f.name}${f.scale < SHRUNK ? `: shrunk to ${Math.round(f.scale * 100)} % to fit` : ""}`}</title>
                          </g>
                        );
                      })}
                    </svg>
                  )}
                  {slide && slide.frames.filter((f) => f.scale < SHRUNK).map((f) => (
                    <span key={f.name} className="shrunk-badge" title={`${f.name}: its content was shrunk to ${Math.round(f.scale * 100)} % to fit`}
                      style={{ left: `${(f.box[0] + f.box[2]) / slide.size[0] * 100}%`, top: `${f.box[1] / slide.size[1] * 100}%` }}>
                      {Math.round(f.scale * 100)} %
                    </span>
                  ))}
                </div>
              );
            })
            : <iframe title="PDF" src={shown.pdfUrl} />}
        </div>
      )}
    </div>
  );
}

/**
 * After a dialog closes, the editor gets the keys again: on the next frame, unless
 * another dialog opened meanwhile (Esc then Ctrl Shift P at once would otherwise
 * type into the document).
 */
function backToEditor(editor: { focus(): void }) {
  requestAnimationFrame(() => { if (!document.querySelector("[role=dialog]")) editor.focus(); });
}

/** Starts the editor's undo history afresh, keeping the document and every plugin. */
function freshHistory(view: EditorView | undefined) {
  if (!view) return;
  const { doc, plugins, selection } = view.state;
  view.updateState(EditorState.create({ doc, plugins, selection }));
}

/**
 * What shows with no document open: the ways to start, with their keys, and the
 * recent documents. Arrow keys move between them; Enter runs one.
 */
function Welcome({ recent, onCommand, onOpen }: { recent: string[]; onCommand: (id: string) => void; onOpen: (path: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>("button")?.focus(); }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = Array.from(box.current?.querySelectorAll<HTMLElement>("button") ?? []);
    const i = all.indexOf(document.activeElement as HTMLElement);
    all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
    e.preventDefault();
  };
  const start: [string, string, string][] = [
    ["new", "New File", "Ctrl N"],
    ["open", "Open File…", "Ctrl O"],
    ["open-folder", "Open Project…", "Ctrl K Ctrl O"],
    ["new-project", "New Project…", ""],
  ];
  return (
    <div className="welcome" ref={box} onKeyDown={onKey}>
      <h2>Start</h2>
      <ul>
        {start.map(([id, label, keys]) => (
          <li key={id}><button onClick={() => onCommand(id)}>{label}</button>{keys && <kbd>{keys}</kbd>}</li>
        ))}
      </ul>
      {recent.length > 0 && (
        <>
          <h2>Recent</h2>
          <ul>
            {recent.slice(0, 8).map((p) => (
              <li key={p}><button onClick={() => onOpen(p)} title={p}>{baseName(p)}</button><span className="w-dir">{dirName(p)}</span></li>
            ))}
          </ul>
        </>
      )}
      <p className="w-hint"><kbd>Ctrl P</kbd> finds a document by name; <kbd>Ctrl Shift P</kbd> lists every command.</p>
    </div>
  );
}
