import {
  BlockNoteSchema,
  defaultBlockSpecs,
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
import { readSchema, starterValue, type SchemaInfo } from "../core/schema";
import { ProjectPanel } from "./ProjectPanel";
import { DEFAULT_LINE_WIDTH, locateBlock, parseYmDocument, serializeYmDocument, type EditorBlock, type EditorDoc } from "../core/yamlDoc";
import { availableAt, complete } from "../core/vars";
import { baseName, dirName, joinPath } from "../core/paths";
import { QuickOpen, type QuickItem } from "./QuickOpen";
import { focusMain, focusMainSoon, focusFirst, setLeaveEditor } from "./blockui/focus";
import { BlockInspector } from "./blockui/Inspector";
import { BLOCK_UIS, setBlockUi, setEnv as setEnvStore, useEnv as useEnvStore, type BlockUi } from "./store";
import type { Host, RenderResult, VarReport } from "../host/host";
import { getEnv, setEnv, useEnv } from "./store";
import { Inspector } from "./vars/Inspector";
import { VarHover } from "./vars/VarHover";
import { VarsEditor } from "./vars/VarsEditor";
import { ConfigEditor } from "./ConfigEditor";
import { TracebackPanel, nextTrace, errorPlace, type TraceEntry } from "./TracebackPanel";
import { type FontChoice, frontMatterSchema, isProjectConfig, projectConfigSchema, withFonts } from "../core/frontSchema";
import { classifyPaste, type PasteChoice } from "../core/paste";
import { PasteToast, readClipboard, type PasteState } from "./paste/smartPaste";
import { blockDiff, yamlProblems, type Problem } from "../core/sync";
import { YamlPane } from "./yaml/YamlPane";
import type { VarsMessage } from "./vars/VarsWindow";
import { ymBlock } from "./YmBlock";
import { htmlToMarkdown, markdownMarks, wrapSelection } from "./markdownMarks";

/**
 * Only what a ymprint document can hold: no tables, media, colours or underline.
 * No styles, and no links (refused below): inline Markdown stays in the text, as written, and is
 * styled in place (markdownMarks), so typing `**` never hides it.
 */
const schema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: defaultBlockSpecs.heading,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    ym: ymBlock(),
  },
  styleSpecs: {},
});
type Editor = typeof schema.BlockNoteEditor;

// --- editor blocks <-> the document model ------------------------------------------

function toEditor(blocks: EditorBlock[]): PartialBlock<any, any, any>[] {
  return blocks.map((b) =>
    (b.type === "bulletListItem" || b.type === "numberedListItem" ? { ...b, children: toEditor(b.children) } : b) as any,
  );
}

/**
 * ymprint's account of a failed block, short enough for the block's card: up to
 * the traceback, plus its last line (the exception). The Traceback tab has all of it.
 */
export function briefError(log: string): string {
  const lines = log.trimEnd().split("\n");
  const tb = lines.findIndex((l) => /^\s*Traceback\b/.test(l));
  if (tb > 0) return [...lines.slice(0, tb), lines[lines.length - 1].trim()].join("\n");
  return lines.length > 8 ? [...lines.slice(0, 8), "…"].join("\n") : lines.join("\n");
}

/** How long typing must pause before Live previews the unsaved text. */
const LIVE_DELAY_MS = 700;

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
        out.push({ type: "ym", id: b.id, props: { key: b.props.key, value: b.props.value } });
        break;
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
  const blocks = (info?.blocks ?? []).map<DefaultReactSuggestionItem>((spec) => ({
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
    { title: "Export", subtext: "Values this document hands to later stages (front matter)", badge: "_export",
      aliases: ["_export", "export", "publish"], group: `${app} blocks`,
      onItemClick: () => actions.addExport() },
  ];
  return [...text, ...[...blocks, ...structure].sort((a, b) => a.title.localeCompare(b.title))];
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
  const { vars } = useEnv();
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
  const [quickFiles, setQuickFiles] = useState<QuickItem[]>([]);
  const [recentDocs, setRecentDocs] = useState<string[]>([]);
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
    extensions: [markdownMarks],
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
  const load = useCallback(
    async (path: string) => {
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
      setRawSchema(sch.schema);
      // Listing this computer's fonts can take seconds the first time: they join the suggestions when ready.
      host.listFonts(abs).then((list) => { if (getEnv().docPath === abs || !getEnv().docPath) setFonts(list); }).catch(() => {});
      if (isProjectConfig(abs)) {
        // A project config is configuration, not a document: edited as YAML against its schema.
        configRef.current = text;
        setConfigText(text);
        setSchemaFrom(sch.from);
        setDocPath(abs);
        setEnv({ host, docPath: abs, vars: null, blockError: null });
        baseText.current = text;
        setSavedYaml(text);
        setYaml(text);
        setRender(null);
        setLastGood(null);
        setStatus("Project config: keys and values are offered as you type");
        return;
      }
      configRef.current = null;
      setConfigText(null);
      const si = readSchema(sch.schema);
      const parsed = parseYmDocument(text, si);
      setInfo(si);
      setSchemaFrom(sch.from);
      setDocPath(abs);
      setEnv({ schema: si, host, docPath: abs });
      setDoc({ preamble: parsed.preamble, front: parsed.front });
      loading.current = true;
      editor.replaceBlocks(editor.document, toEditor(parsed.blocks.length ? parsed.blocks : [{ type: "paragraph", content: [] }]) as any);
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
      scheduleInspect(0);
      // Live: show the PDF straight away (and learn whether unsaved text can be previewed).
      // A new, empty document has nothing to render yet.
      if (liveRef.current && text.trim()) {
        setPanel("pdf");
        runRenderRef.current("file");
      }
    },
    [editor, host], // eslint-disable-line react-hooks/exhaustive-deps
  );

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

  /** Which names each ym block can use, and which exist after it, from a report. */
  const indexAvailability = useCallback((report: VarReport | null) => {
    const before = new Map<string, Set<string>>();
    const after = new Map<string, Set<string>>();
    if (report) {
      const seen: Record<string, number> = {};
      // Before any block: the document's _vars and data. A block ymprint doesn't report
      // (an _include) sees what the block before it left.
      let last = new Set(report.vars.filter((v) => ["_vars", "_data", "ym", "import"].includes(v.source ?? "")).map((v) => v.name));
      const walk = (blocks: any[]) => {
        for (const b of blocks) {
          if (b.type === "ym") {
            const key = b.props.key;
            const nth = (seen[key] = (seen[key] ?? -1) + 1);
            const avail = availableAt(report, key, nth);
            if (avail) {
              before.set(b.id, avail);
              const run = report.blocks.filter((r) => r.key === key && !r.include)[nth];
              last = new Set([...avail, ...(run?.defined ?? [])]);
              after.set(b.id, last);
            } else if (/^_include(_.+)?$/.test(key)) {
              before.set(b.id, last);
            }
          }
          walk(b.children ?? []);
        }
      };
      walk(editor.document);
    }
    afterBlock.current = after;
    setEnv({ availableByBlock: before });
  }, [editor]);

  // Inspection renders the unsaved text, so it runs a moment after typing stops.
  const inspectSeq = useRef(0);
  const inspectTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inspect = useCallback(async () => {
    const { host: h, docPath: d } = getEnv();
    if (!h || !d) return;
    const seq = ++inspectSeq.current;
    setVarsBusy(true);
    try {
      const report = await h.inspectVars(d, currentRef.current());
      if (seq !== inspectSeq.current) return;
      setEnv({ vars: report });
      indexAvailability(report);
      setVarsError(report.error);
    } catch (e: any) {
      if (seq === inspectSeq.current) setVarsError(String(e.message));
    } finally {
      if (seq === inspectSeq.current) setVarsBusy(false);
    }
  }, [indexAvailability]);
  const scheduleInspect = (ms = 1500) => {
    clearTimeout(inspectTimer.current);
    inspectTimer.current = setTimeout(() => inspect(), ms);
  };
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
    editor.insertInlineContent(`{{ ${path} }}`);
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
    scheduleInspect();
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
      setDoc({ preamble: parsed.preamble, front: parsed.front });
      scheduleInspect(); // `_vars` and `_data` changed: the values must be recomputed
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
    scheduleInspect();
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
    clearTimeout(saveTimer.current);
    edited.current = false;
    const text = current();
    await host.saveDocument(docPath, text);
    baseText.current = text;
    setSavedYaml(text);
    setYaml(text);
    setStatus(`Saved ${new Date().toLocaleTimeString()}`);
    return text;
  }, [current, docPath, host]);

  // --- rendering and live preview -----------------------------------------------------
  //
  // "save" saves, then renders the file (autosave with Live on, Render PDF, Ctrl Enter,
  // Ctrl S); "file" renders the file as it is (on opening). "text" renders unsaved text
  // to a preview copy (ymprint 0.22+); autosave made it unused here, but the host keeps it.
  type RenderMode = "save" | "file" | "text";
  const [live, setLive] = useState(() => { try { return localStorage.getItem("ym.live") !== "0"; } catch { return true; } });
  const liveRef = useRef(live);
  liveRef.current = live;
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
    setRendering(true);
    try {
      if (mode === "save") {
        await save();
        setProjectTick((t) => t + 1);
      }
      const r = await host.renderPdf(d, mode === "text" ? { text: currentRef.current() } : undefined);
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
      renderBusy.current = false;
      setRendering(false);
      const next = renderQueued.current;
      renderQueued.current = null;
      if (next) runRender(next);
    }
  }, [host, save, markFailedBlock]);
  const runRenderRef = useRef(runRender);
  runRenderRef.current = runRender;

  const renderPdf = useCallback(async () => {
    setPanel("pdf");
    await runRender("save");
  }, [runRender]);

  /**
   * Autosave: a moment after typing stops the document is saved, and with Live on
   * rendered. A change that leaves the YAML as saved (such as opening a file) isn't saved.
   */
  const flushSave = useCallback(async () => {
    clearTimeout(saveTimer.current);
    if (!edited.current || !getEnv().docPath) return;
    if (currentRef.current() === savedRef.current) { edited.current = false; return; }
    if (liveRef.current && configRef.current === null) await runRenderRef.current("save");
    else await save();
  }, [save]);
  flushSaveRef.current = flushSave;
  const scheduleSave = useCallback(() => {
    if (loading.current) return;
    edited.current = true;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => flushSaveRef.current(), LIVE_DELAY_MS);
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

  const toggleLive = (on: boolean) => {
    setLive(on);
    try { localStorage.setItem("ym.live", on ? "1" : "0"); } catch { /* not kept */ }
    if (on && getEnv().docPath) runRender(edited.current ? "save" : "file");
  };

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
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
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

  // Focus keys. Ctrl B shows or hides the project pane; Ctrl 8 goes to it. Ctrl 0 goes
  // to the side pane, and again cycles its tabs; Ctrl 9 returns to the editor where
  // the cursor was. Captured first, so BlockNote's Ctrl B (bold) never sees it.
  const sidePanels = (["yaml", "pdf", "vars", ...(blockUi === "inspector" ? ["block" as const] : []), "settings", "traceback"] as const);
  const focusKeys = useRef({ showProject, panel, sidePanels: sidePanels as readonly string[] });
  focusKeys.current = { showProject, panel, sidePanels };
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
      const { showProject: shown, panel: now, sidePanels: panels } = focusKeys.current;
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
        const next = inSide ? panels[(panels.indexOf(now) + 1) % panels.length] : now;
        if (next !== now) setPanel(next as typeof now);
        focusPanel(next);
      } else if (e.code === "Digit9") {
        toEditor();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); page?.removeEventListener("focusin", remember); };
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps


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
  const commandList: { id: string; label: string; keys?: string; run: () => unknown }[] = [
    { id: "new", label: "New File", keys: "Ctrl N", run: async () => load(await host.newDocument()) },
    { id: "open", label: "Open File…", keys: "Ctrl O", run: async () => { const p = await host.pickDocument(); if (p) await load(p); } },
    { id: "open-folder", label: "Open Project…", keys: "Ctrl K Ctrl O", run: async () => { const f = await host.pickFolder("open"); if (f) openFolder(f); } },
    { id: "new-project", label: "New Project…", run: async () => {
      const f = await host.pickFolder("new-project");
      if (!f) return;
      const r = await host.initProject(f);
      openFolder(f);
      setStatus(`Started the project ${baseName(r.config)}`);
    } },
    { id: "quick-open", label: "Quick Open", keys: "Ctrl P", run: () => setQuick("") },
    { id: "save", label: "Save", keys: "Ctrl S", run: async () => {
      if (!getEnv().docPath) return;
      if (untitledRef.current) return saveAs();
      // Saving is automatic; Ctrl S saves (and with Live, renders) now.
      if (liveRef.current && configRef.current === null) await runRenderRef.current("save");
      else await save();
    } },
    { id: "save-as", label: "Save As…", keys: "Ctrl Shift S", run: saveAs },
    { id: "render", label: "Render PDF", keys: "Ctrl Enter", run: () => renderPdf() },
    { id: "toggle-project", label: "Show or Hide the Project Pane", keys: "Ctrl B", run: () => toggleProject(!showProject) },
    { id: "close-folder", label: "Close Project", run: () => { setProjectFolder(null); setProjectTick((t) => t + 1); } },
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
  const items = useMemo(() => (q: string) => Promise.resolve(filterSuggestionItems(slashItems(editor, info, { addExport: () => addExportRef.current() }), q)), [editor, info]);
  const name = (docPath ? baseName(docPath).replace(untitled ? /\.ya?ml$/i : /$^/, "") : "No document");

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
          <span className="status">{status}</span>
        </div>
        <div className="actions">
          <label className="concept" title="Block UI concepts under review: how a block's less-used fields are reached (Ctrl .)">
            Block UI
            <select value={blockUi} onChange={(e) => setBlockUi(e.target.value as BlockUi)}>
              {BLOCK_UIS.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <button onClick={() => runCommand("new")} title="New File (Ctrl N): an untitled document; Save As (Ctrl Shift S) gives it a place">New</button>
          <button onClick={() => runCommand("open")} title="Open File (Ctrl O): any document, in a project or not">Open</button>
          <button onClick={() => runCommand("open-folder")} title="Open Project (Ctrl K Ctrl O): its documents in a sidebar, and ym build. A folder that isn't a project yet lists its documents.">Project</button>
          <label className="live" title="Render the PDF each time the document is saved: a moment after you stop typing">
            <input type="checkbox" checked={live} onChange={(e) => toggleLive(e.target.checked)} /> Live
          </label>
          <button className="primary" onClick={renderPdf} disabled={!docPath || rendering}>
            {rendering ? "Rendering…" : "Render PDF"} <kbd>Ctrl ↵</kbd>
          </button>
        </div>
      </header>
      <main className={`${showProject ? "split with-project" : "split"}${configText !== null ? " config-mode" : ""}`}>
        {showProject && (
          <ProjectPanel host={host} docPath={docPath} folder={projectFolder} onOpen={(p) => load(p)}
            refreshKey={projectTick} focusRequest={focusPane} onClose={() => toggleProject(false)}
            beforeFileChange={async (p) => { if (p === getEnv().docPath) await flushSaveRef.current(); }}
            onRenamed={(from, to) => { if (from === getEnv().docPath) { forgetDoc(); load(to).catch(fail); } }}
            onDeleted={(p) => { if (p === getEnv().docPath) { forgetDoc(); setStatus(`${baseName(p)} deleted`); } }} />
        )}
        <section className="page" ref={wrap}>
          {pasted && <PasteToast state={pasted} onChoose={choosePaste} onClose={() => setPasted(null)} />}
          <VarHover container={wrap} namesAt={namesAt} />
          {configText !== null && (
            <div className="config-page">
              <h2>Project config</h2>
              <p className="hint">Its <code>_doc</code>, <code>_style</code> and <code>_tablestyle</code> are the house style of every document under this folder; <code>_data</code>, <code>_build</code>, <code>_add</code> and <code>_render</code> say what the project holds and how <code>ym build</code> makes it.</p>
              <ConfigEditor key={docPath ?? ""} value={configText} schema={configSchema} label="Project config"
                onChange={(t) => { configRef.current = t; setConfigText(t); setYaml(t); scheduleSave(); }} />
            </div>
          )}
          {!docPath && <Welcome recent={recentDocs} onCommand={runCommand} onOpen={(p) => load(p).catch(fail)} />}
          <BlockNoteView editor={editor} slashMenu={false} theme="light" className={configText !== null ? "hidden-editor" : undefined}
            onChange={() => { liftOutOfLists(); setYaml(current()); indexAvailability(getEnv().vars); scheduleInspect(); scheduleSave(); }}
            onSelectionChange={() => {
              const b = editor.getTextCursorPosition().block;
              setCursorId(b.id);
              if (b.type === "ym") setEnvStore({ activeBlock: b.id });
            }}>
            <SuggestionMenuController triggerCharacter="/" getItems={items} />
            <SuggestionMenuController triggerCharacter="{{" getItems={varItems} />
          </BlockNoteView>
        </section>
        <aside className="side">
          <nav className="tabs">
            {sidePanels.map((p) => (
              <button key={p} className={panel === p ? "on" : ""} onClick={() => setPanel(p)}>
                {{ yaml: "YAML", pdf: "PDF", vars: "Variables", block: "Block", settings: "Front matter", traceback: "Traceback" }[p]}
                {p === "traceback" && panel !== "traceback" && trace && traceUnseen && <span className="tab-badge" aria-label="new error">!</span>}
              </button>
            ))}
            {panel === "yaml" && (
              <label className="wrapat" title="The column YAML lines wrap at. Long prose is folded with > to fit.">
                Wrap at
                <input type="number" min={20} max={400} step={4} value={lineWidth}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (n >= 20 && n <= 400) {
                      setLineWidth(n);
                      try { localStorage.setItem("ym.lineWidth", String(n)); } catch { /* not kept */ }
                    }
                  }} />
              </label>
            )}
          </nav>
          {panel === "yaml" && (
            <div className="yaml-wrap">
              <YamlPane value={yaml} onEdit={onYamlEdit} onBlur={onYamlBlur} problems={problems} />
              {yamlNote && <p className="yaml-note" role="alert">{yamlNote}</p>}
              <pre className="yaml-text" data-testid="yaml" aria-hidden>{yaml}</pre>
            </div>
          )}
          {panel === "pdf" && <PdfPanel render={render} lastGood={lastGood} rendering={rendering} onTraceback={() => setPanel("traceback")} />}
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
                  {varsBusy ? "Running the document…" : vars ? `${vars.vars.filter((v) => v.type !== "module").length} variables` : "Not inspected yet"}
                </span>
                <button onClick={() => inspect()} disabled={varsBusy}>Refresh</button>
              </div>
              {varsError && <p className="ym-error vp-error">Stopped at an error, so later variables may be missing: {varsError}</p>}
              <VarsEditor front={doc.front} vars={vars} onChange={applyFront} onPopOut={popOut} />
              <h3 className="vp-h">All variables</h3>
              <Inspector atCursor={atCursor} onInsert={insertVar} />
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
      {quick !== null && (
        <QuickOpen initial={quick} files={quickFiles} onClose={() => { setQuick(null); requestAnimationFrame(() => editor.focus()); }}
          commands={commandList.map((c) => ({ label: c.label, detail: c.keys, run: () => runCommand(c.id) }))} />
      )}
    </div>
  );
}

/**
 * The PDF tab. After a failed render it keeps the last good pages (dimmed), with a
 * quiet note: the error is on its block, and its traceback in the Traceback tab,
 * so a half-typed block doesn't blank the preview.
 */
function PdfPanel({ render, lastGood, rendering, onTraceback }: { render: RenderResult | null; lastGood: RenderResult | null; rendering: boolean; onTraceback: () => void }) {
  if (!render) return <p className="hint">{rendering ? "Rendering…" : "Render the PDF to preview it here."}</p>;
  const shown = render.ok ? render : lastGood;
  return (
    <div className="pdf-panel">
      {/* An error is the block's to show; here, only a quiet note that these pages are older. */}
      {!render.ok && (
        <p className="pdf-note" role="status">
          {shown ? "Showing the last good render: the latest stopped at an error." : "Nothing to show yet: the render stopped at an error."}{" "}
          <button className="link" onClick={onTraceback}>Traceback</button>
        </p>
      )}
      {shown && (
        <div className={["pages", rendering ? "busy" : "", render.ok ? "" : "stale"].join(" ").trim()} tabIndex={0} aria-label="PDF pages">
          {shown.pageUrls?.length
            ? shown.pageUrls.map((u, i) => <img key={i} src={u} alt={`PDF page ${i + 1}`} />)
            : <iframe title="PDF" src={shown.pdfUrl} />}
        </div>
      )}
    </div>
  );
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
