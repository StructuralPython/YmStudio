/**
 * The host over HTTP, so the editor runs in a browser during development and in
 * automated demos. Listens on 127.0.0.1 only: it reads and writes local files.
 *
 *   YM_DOC=examples/demo/report.yml YM_CMD="uv run --project ../ymprint ym" npm run dev
 */
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import * as fsHost from "../host-node/fsHost";
import { APP_MIME, appFile, HOST_PROTOCOLS, listApps } from "../host-node/apps";

// Bundled apps (scripts/fetch-apps.mjs puts them here), served at /api/apps/<name>/.
const appsDir = resolve(import.meta.dirname, "../apps");

const PORT = Number(process.env.YM_HOST_PORT ?? 5174);
const MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".pdf": "application/pdf",
};
const pagesRoot = join(tmpdir(), "ymprint-editor-pages");
/** The pages of a PDF shown on opening: apart, since freshPagesDir clears older folders a render may be writing. */
const lastPagesRoot = join(tmpdir(), "ymprint-editor-pages-last");

async function body(req: import("node:http").IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const p = url.searchParams;
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const file = async (path: string) => {
    res.writeHead(200, { "content-type": MIME[extname(path).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(await readFile(path));
  };
  try {
    const app = url.pathname.match(/^\/api\/apps\/([^/]+)(\/.*)?$/);
    if (app) {
      if (!app[2]) { res.writeHead(301, { location: `${url.pathname}/` }); return res.end(); }
      const f = appFile(appsDir, app[1], decodeURIComponent(app[2]));
      if (!f) return json(404, { error: "not found" });
      res.writeHead(200, { "content-type": APP_MIME[extname(f).toLowerCase()] ?? "application/octet-stream" });
      return res.end(await readFile(f));
    }
    switch (url.pathname) {
      case "/api/apps":
        return json(200, listApps(appsDir, (m) => `/api/apps/${m.name}/${m.entry}`, HOST_PROTOCOLS));
      case "/api/about": {
        const v = await fsHost.toolVersions();
        // package.json's version is set from the tag only when a release is built: say which commit this is.
        const git = await promisify(execFile)("git", ["describe", "--tags", "--always", "--dirty"], { cwd: fileURLToPath(new URL("..", import.meta.url)) }).then((r) => r.stdout.trim(), () => "?");
        return json(200, { ymstudio: `development build, ${git}`, ymprint: v.ymprint, error: v.error,
          details: [`Python ${v.python ?? "?"}`, `Node ${process.versions.node}`, `${process.platform} ${process.arch}`] });
      }
      case "/api/initial":
        return json(200, { path: process.env.YM_DOC ? resolve(process.env.YM_DOC) : null });
      case "/api/open":
        return json(200, await fsHost.openDocument(p.get("path")!));
      case "/api/save": {
        const { path, text } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.saveDocument(path, text));
      }
      case "/api/schema":
        return json(200, await fsHost.loadSchema(p.get("doc")!));
      case "/api/fonts":
        return json(200, await fsHost.listFonts(p.get("doc")!));
      case "/api/image":
        return json(200, await fsHost.saveImage(p.get("doc")!, await body(req), p.get("mime") ?? "", p.get("name") ?? undefined));
      case "/api/drawing":
        return json(200, { svg: await fsHost.readDrawing(p.get("doc")!, p.get("source")!) });
      case "/api/save-drawing": {
        const { doc, svg, source } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.saveDrawing(doc, svg, source ?? undefined));
      }
      case "/api/drawing-request": {
        const { doc, source, what, args } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.drawingRequest(doc, source ?? null, what, args ?? {}));
      }
      case "/api/image-url": {
        const { doc, url } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.saveImageFromUrl(doc, url));
      }
      case "/api/asset":
        return await file(fsHost.assetPath(p.get("doc")!, p.get("source")!));
      case "/api/render": {
        const { doc, text } = JSON.parse((await body(req)).toString());
        const dir = fsHost.freshPagesDir(pagesRoot);
        const r = await fsHost.renderPdf(doc, dir, { text });
        if (!r.ok) return json(200, r);
        return json(200, {
          ok: true, log: r.log, ms: r.ms, via: r.via, canRenderText: r.canRenderText, nestedFrames: r.nestedFrames, slides: r.slides, page: r.page, report: r.report,
          pdfUrl: `/api/file?${new URLSearchParams({ path: r.pdf, v: String(Date.now()) })}`,
          pageUrls: r.pages.map((x) => `/api/file?${new URLSearchParams({ path: x })}`),
        });
      }
      case "/api/last-render": {
        const { doc } = JSON.parse((await body(req)).toString());
        const r = await fsHost.lastRender(doc, fsHost.freshPagesDir(lastPagesRoot));
        if (!r) return json(200, null);
        const { pdf, pages, renderedAt, stale, sure, ...extras } = r;
        return json(200, {
          ok: true, log: "", ms: 0, ...extras, earlier: { renderedAt, stale, sure },
          pdfUrl: `/api/file?${new URLSearchParams({ path: pdf, v: String(Date.now()) })}`,
          pageUrls: pages.map((x) => `/api/file?${new URLSearchParams({ path: x })}`),
        });
      }
      case "/api/new": {
        const { at } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.newDocument(at || undefined));
      }
      case "/api/complete-python": {
        const { doc, source, line, column } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.completePython(doc, source, line, column));
      }
      case "/api/signature-python": {
        const { doc, source, line, column } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.signaturePython(doc, source, line, column));
      }
      case "/api/rename-file": {
        const { path, stem } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.renameFile(path, stem));
      }
      case "/api/delete-file": {
        const { path } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.deleteFile(path));
      }
      case "/api/create-folder": {
        const { path } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.createFolder(path));
      }
      case "/api/block-choices": {
        const { doc, code, value } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.blockChoices(doc, code, value));
      }
      case "/api/block-partial": {
        const { path, code, remove } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.blockPartial(path, code, Boolean(remove)));
      }
      case "/api/move-path": {
        const { path, to } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.movePath(path, to));
      }
      case "/api/save-as": {
        const { from, to, text } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.saveDocumentAs(from, to, text));
      }
      case "/api/discard": {
        const { path } = JSON.parse((await body(req)).toString());
        await fsHost.discardUntitled(path);
        return json(200, {});
      }
      case "/api/list-folder":
        return json(200, await fsHost.listFolder(p.get("path")!));
      case "/api/init-project": {
        const { folder } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.initProject(folder));
      }
      case "/api/project":
        return json(200, await fsHost.projectInfo(p.get("path")!));
      case "/api/project-add": {
        const { path, partial, data } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.addToProject(path, { partial: !!partial, data: !!data }));
      }
      case "/api/project-build": {
        // The dev host answers at the end; the desktop app streams each step.
        const { path, all } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.buildProject(path, undefined, !!all));
      }
      case "/api/vars": {
        const { doc, text } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.inspectVars(doc, text));
      }
      case "/api/partial": {
        const { doc, ref } = JSON.parse((await body(req)).toString());
        return json(200, await fsHost.partialInfo(doc, ref));
      }
      case "/api/file": {
        const path = resolve(p.get("path")!);
        if (!path.endsWith(".pdf") && !path.startsWith(pagesRoot)) return json(403, { error: "not served" });
        return await file(path);
      }
    }
    json(404, { error: "no such route" });
  } catch (e: any) {
    // A file that fails mid-stream has already sent its headers: end the response instead.
    if (res.headersSent) res.destroy();
    else json(500, { error: String(e?.message ?? e) });
  }
}).listen(PORT, "127.0.0.1", () => console.log(`ymprint editor host on http://127.0.0.1:${PORT}`));
