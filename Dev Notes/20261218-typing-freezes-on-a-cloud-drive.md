# Typing froze with Live on, on a cloud drive

2026-12-18. Reported on Windows. The project was on the Egnyte drive and Live
was on. While typing ordinary text, the input was held back and then appeared
all at once, then the app hung again. Not reproduced here (no Egnyte); the
cause below is inferred, and the stall log is there to confirm or refute it.

## Why the main process matters for typing

In Electron, keyboard input reaches the window through the main (browser)
process. If the main process's JavaScript thread is busy, keys wait in the queue
and then arrive together. This matches the report: "buffered, then appeared".

## What the main thread did on every Live save

Each autosave with Live on saves, renders, and refreshes the project pane. On
that path, these were synchronous file calls on the project's drive:

- `pythonChangedSince` (each render): `readdirSync` of the document's folder
  and a `statSync` for each `.py` file in it;
- `listFolder` (each project pane refresh): an `existsSync(pyvenv.cfg)` for
  every subfolder of the project;
- `projectDaemon`: an `existsSync` (each project pane refresh);
- `projectConfigAbove`: a `readdirSync` for every folder from the document up to
  the drive's root (schema, fonts, rename, delete).

On a local disk each of these takes microseconds. On Egnyte (and on OneDrive or
a mapped share) a stat can wait for the network. A synchronous call holds the
main thread for that whole wait, and the keyboard with it.

## Fix

All of these are asynchronous now (`fs/promises`; the `exists()` helper in
`fsHost.ts`). `listFolder` uses the directory listing it already has to spot a
venv. Synchronous calls remain only on local paths: the temp page images, the
untitled folder and the app's own files.

**Rule: nothing in `host-node/` may touch the user's files synchronously.**

## The stall log

`electron/main.ts` checks every 250 ms how late its timer fired. A delay of
500 ms or more is written to the log as
`[stall] the main process was busy for N ms (during: render-pdf, project)`,
with the requests that were under way. If typing freezes again, the log shows
whether the main process was the cause and during which request.
