# YmStudio

It's a special editor for YmPrint YAML.

It's like if you took Notion and mixed it with Jupyter but it allowed you to write custom commands in Python. Oh, and it has a CAD-style drawing tool built-in.

The power of page-layout in YmPrint. In a fun and bad-ass editor.

> **Early preview.** YmStudio is an exploration. It's ready to try, not yet to rely on. Please keep your documents in version control, and [report anything odd](https://github.com/StructuralPython/YmStudio/issues).

<img src="build/icon.png" width="96" align="right" alt="">

- **Slash commands are ymprint blocks.** Type `/` for headings, lists and every block your ymprint setup has: built-ins, plugins such as `_hc`, and your own app's blocks. Each block opens as a form built from its schema.
- **Paste anything.**
  - A screenshot is saved to `_graphics/` and becomes an `_img` block.
  - Cells copied from Excel become a `_table`.
  - A calculation becomes `_hc`, and Python becomes `_py`.
  - YAML from another ymprint document becomes its blocks.

  A wrong guess is one click to change.
- **Variables in context.** `{{` and `$` complete your variables, including what `_py` and `_hc` blocks compute. Hovering a `{{ }}` shows what it renders to. The Variables tab lists every value, and `_vars` can be edited there or in a separate window.
- **Tables as grids.** Edit `_table` data like a spreadsheet, and paste cells from Excel straight in.
- **The YAML stays yours.** The YAML tab is editable, and changes there update the blocks. Prose is saved folded with `>` and code with `|`, wrapped at a width you choose.

## Install

### 1. ymprint: let YmStudio set it up, or install your own

YmStudio renders with ymprint. You don't need to install it first: on its first start, if no ymprint is found, YmStudio offers to set up **its own**. It downloads ymprint with handcalcs, beamz9000, forallpeople and Jedi from PyPI (about 200 MB, once), using the uv it carries, into a folder of its own:

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\YmStudio\python` |
| macOS | `~/Library/Application Support/YmStudio/python` |
| Linux | `~/.local/share/YmStudio/python` |

It installs the versions this YmStudio release was tested with, and doesn't change any other Python or uv on the computer. **File → Settings** updates it (to the tested versions or the latest) or repairs it.

To use your own ymprint instead, install it with [uv](https://docs.astral.sh/uv/getting-started/installation/):

```
uv tool install "ymprint[hc,drawings]" --with forallpeople --with "beamz9000[ymprint,pycba]" --with jedi --upgrade --force
```

This installs `ym`, the `_hc` block (handcalcs) and forallpeople, which the example document uses. Check it with `ym --help`. If ymprint is already installed some other way (pip, a virtual environment, a project checkout), that works too; see [Settings](#settings).

### 2. Install YmStudio

Download the installer for your system from the [latest release](https://github.com/StructuralPython/YmStudio/releases/latest).

The builds aren't signed yet, so each system asks once before the first launch:

| System | File | First launch |
|---|---|---|
| **Windows** 10/11 | `YmStudio-<version>-win-x64.exe` | SmartScreen may say "Windows protected your PC": click **More info**, then **Run anyway**. The installer is per user and needs no admin rights. |
| **Windows**, no install | `YmStudio-<version>-win-x64-portable.exe` | Runs straight from wherever you put it; nothing is installed. It starts more slowly, as it unpacks itself each launch. Settings and logs still go in `%APPDATA%\YmStudio`. |
| **macOS**, Apple Silicon | `YmStudio-<version>-mac-arm64.dmg` | Drag YmStudio to Applications. If macOS says the app "is damaged" or "can't be opened", run `xattr -cr /Applications/YmStudio.app` in Terminal, then open it again. |
| **macOS**, Intel | `YmStudio-<version>-mac-x64.dmg` | As above. |
| **Linux** (any distribution) | `YmStudio-<version>-linux-x86_64.AppImage` | `chmod +x YmStudio-*.AppImage`, then run it. On Ubuntu 24.04 and later, if it exits at once, run it with `--no-sandbox`. |
| **Debian / Ubuntu** | `YmStudio-<version>-linux-amd64.deb` | `sudo apt install ./YmStudio-*-linux-amd64.deb` |

## Usage

Start with **Help → Open example document**. It puts a sample report (variables, a data table, a hand calculation) in `Documents/YmStudio example/` and opens it.

Every command is in the **menu** (☰, top right), with its shortcut beside it, and in the command palette (Ctrl Shift P).

| To | Do |
|---|---|
| Start a document | **New File** (Ctrl N): an untitled document that autosaves and renders like any other. **Save…** beside its name (Ctrl S, or Ctrl Shift S for Save As on any document) gives it a place; the images it uses go along into `_graphics/` there. An untitled document left empty is dropped. |
| Open a document | **Open File…** (Ctrl O): any `.yml`, in a project or not. The last document reopens on launch. |
| Open a project | **Open Project…** (Ctrl K Ctrl O, or Ctrl Shift O): its documents in the pane on the left. A folder that isn't a ymprint project yet lists its documents, with **Make it a project** (P). **File → New Project…** chooses or makes a folder and starts a project in it, as `ymproj init`. The project reopens on launch; **File → Close Project** closes it. |
| Find a document | Ctrl P: type part of its name; recent documents and the project's are listed. Ctrl Shift P (or `>` in the same box) lists every command with its keys. With no document open, the start page lists the same ways to begin; ↑ ↓ and Enter work there and in the project pane. |
| Add a block | Type `/` and start typing its name: `/table`, `/img`, `/hc`… |
| Add a heading or list | `/heading 2`, or type `## `, `- ` or `1. ` at the start of a line |
| Write a block's code | After `/hc`, `/py` or `/beam` the cursor is in the code. Tab indents (4 spaces in Python, 2 in YAML), Shift Tab outdents, Esc leaves the block (command mode, below); Enter goes back in. Shift and the arrow keys select, as does dragging. |
| Complete Python | In a `_py` or `_hc` block, names are offered as you type (Ctrl Space opens the list; Tab or Enter takes one): what the document's earlier Python blocks define, its `_vars` and data, and the attributes of the modules it imports. With [Jedi](https://jedi.readthedocs.io) installed in ymprint's Python (`uv tool install ymprint --with jedi`), completions are Jedi's: the attributes of anything, and keyword arguments (`span=`). After installing it, restart YmStudio or click **Save and check** in Settings, which also says whether Jedi was found. |
| See a function's parameters | Type `(` after a function's name: its parameters show above the code, the one you're writing in bold, until the `)`. Ctrl Shift Space (as in VS Code) or Shift Tab after text inside a call (as in Jupyter) shows them again; Esc hides them. With Jedi: any function, with types and each overload; without it: functions the document defines, builtins, and those of modules it imports. |
| Format text | Type the Markdown: `**bold**`, `*italic*`, `` `code` ``, `[label](url)`. The markers stay visible, dimmed, and the text between them is styled. Ctrl I wraps the selection in `*`. Formatted text pasted from Word or a web page arrives as Markdown. |
| Indent a bullet | Tab and Shift Tab move only the current line; the lines around it keep their level. A block such as `/hc` added under a bullet goes after the list item. |
| Set a block's other fields | **Details and layout** under the block, or Ctrl . (**Block Fields Shown As** in the menu picks how they're shown) |
| Fill in a beam | In `/beam`'s YAML, keys and values from the schema are offered as you type; Enter or Tab takes one, Ctrl Space opens the list |
| Insert a variable | Type `{{` in text, or `$` in a block's field |
| See a value | Rest the pointer on a `{{ }}`, or open the **Variables** tab |
| Paste a picture | Copy it anywhere, then Ctrl V. It's saved in `_graphics/` next to the document. Dropping image files works too. |
| Paste a table | Copy cells in Excel or Google Sheets, then Ctrl V in the document or into a table's grid |
| Edit the YAML | **YAML** tab: type, and the blocks follow when the YAML is valid. **YAML Line Width** in the menu sets where long lines wrap. |
| Save | Automatic: a moment after you stop typing, and before switching documents or closing. Ctrl S saves at once. Comments in the file are kept, and parts you didn't change keep their layout. |
| Render the PDF | Ctrl Enter, or **Render PDF**. It saves, renders, and shows the PDF in the **PDF** tab. With ymprint 0.21 or later, YmStudio keeps `ym daemon` running, so after the first render each one takes a fraction of a second; with an older ymprint it runs `ym convert` each time. |
| When it runs | Only when you ask: each Ctrl Enter renders the PDF and refreshes the Variables panel, completions and hover values. Opening a document runs nothing and writes nothing: it shows the PDF from the last render, with when that was, and a **Stale** badge if the document has changed since. Nothing runs while you type; the status bar says when the document has changed since the last render. A block that fails to render is outlined in red with ymprint's message on it; the PDF keeps the last good pages. |
| Read a traceback | **⚠ Error · Traceback** in the status bar, or the **Traceback** tab, which is there while the latest render has stopped at an error: ymprint's full account; a mark on the tab says it's new. A render that gets through clears it. **Go to the block** jumps to it. |
| Insert a partial or an export | `/include` adds an `_include` block (see below); `/export` adds `_export` to the front matter, or goes to it, with the cursor ready for a name. |
| Configure a document | **Front matter** tab: `_doc`, `_style`, `_tablestyle`, `_vars`, `_data`, `_export` as YAML. Keys and values are offered as you type (Ctrl Space lists them), from the installed ymprint's own settings; a setting ymprint would ignore (a typo such as `landscpe`) is underlined, with the nearest real one. |
| Configure a project | **Config** in the project pane opens the project's `*.ymprint.yml` the same way, with its `_data`, `_build`, `_add`, `_render` and `_hooks` as well as the house style. |
| Projects | If the document is in a ymprint project (a `*.ymprint.yml` at or above it), its documents and scripts are listed on the left with what `ym build` would do to each. **Build** (or **All**) builds the project and shows each step as it finishes; **+ New** adds a document as `ymproj add` does, with the project's naming rules. Documents the build doesn't make are listed under **Not in the build**. Ctrl B, or the pane button at the top left, shows or hides the pane; with it focused, B builds, A builds all and N adds a document. Needs ymprint 0.22 or later. |
| Folders | The project pane's **Folders** tab shows the project's real folders as a tree (a folder that isn't a project shows only the tree). **+ Folder** (or F) makes a folder in the selected one. F2 renames a file or folder; drag one onto a folder, or onto a file to put it beside that file, to move it. By keyboard: Ctrl Shift D, then ↑ ↓ to pick the folder (→ opens one), Enter to drop and Esc to cancel. ← → open and close folders. In a project, ymprint renames and moves, so the project config follows: for a folder, every entry under it, globs too. Moving a folder needs ymprint 0.45. The document you have open follows its file. |
| Rename or delete a document | In the project pane (either tab), right click it (or the Menu key), or press F2 to rename and Delete to delete. A rename keeps the extension. In a project, ymprint does both as `ymproj rename` and `ymproj remove` do, so the project config follows: `_build`, `_data`, `from:` lists and `_render`; this needs ymprint 0.24. A deleted file goes to the system trash. |
| Blocks from partials | Right-click a partial in the **Folders** tab, **Use as block…**, and give it a code: `_beamcheck` is then a block of the project, in the slash menu as `/beamcheck`. Its card is a form of the partial's `_vars`, with their defaults and notes, an **Id** that names its results (`b1` gives `b1.M_f` after the block) and **Open partial**. **Stop using as block** takes it out. Needs ymprint 0.46 (`_blocks` in the project config). |
| Include a partial | An `_include` block is a form: pick the partial, read what it is, and fill in its parameters, with their defaults and notes (the comments on its `_vars`). It lists what the partial needs from the document, and whether the document has it yet, and what a namespace gives (`b1.M_f`). The partial is read, not run, by ymprint itself with ymprint 0.23 or later (as `ym partial` does), or by YmStudio's own reader with older versions. |
| Move between panes | Ctrl 8: the project pane. Ctrl 0: the YAML/PDF/Variables/Front matter pane; again to cycle its tabs. Ctrl 9: back to the editor, where the cursor was. |
| Make room for the page | Ctrl \\, or the button beside **Render PDF**, hides or shows the side pane; Ctrl B the project pane. With no document open there is no side pane. |
| Work on a deck | The bar above a deck's page: **+ Slide** (Ctrl Shift Enter), **Layout** (Ctrl Shift L), **‹ Frame ›** to send the cursor's block to another frame (Ctrl [ and Ctrl ], or Ctrl Shift ] by name), **Board** (Ctrl Shift B) and **▶ Present** (F5). The status bar says which slide and frame the cursor is in. In the slide strip, the buttons on a slide under the mouse move (↑ ↓), duplicate (⧉) and delete (✕) it. |
| Work block by block | As in Jupyter: Esc is **command mode**, with the block highlighted and no caret. ↑ ↓ (or k j) move between blocks, Home and End go to the first and last; Enter edits, the caret at the end of the block's first field. **a** and **b** add a paragraph above or below, **d d** deletes the block, **x c v** cut, copy and paste it (Shift V pastes above), **z** puts back the block deleted last, Ctrl Z undoes. Shift Enter, while editing, goes on to the next block, adding an empty paragraph at the end of the document. A click anywhere is edit mode again. |
| Add a variable | In **Variables**, **Add variable**, or Enter after a value, starts a new row with the cursor in its name. |

Ctrl is Cmd on macOS.

### Settings

**File → Settings** (Ctrl ,) shows which `ym` and which Python YmStudio found, whether they work, and whether that Python has Jedi (for Python completions and parameter hints). After installing Jedi, **Save and check** puts it to use.

Choose which ymprint YmStudio uses:

- **YmStudio's own ymprint**: set up by YmStudio (see [Install](#1-ymprint-let-ymstudio-set-it-up-or-install-your-own)). Settings shows its version and can:
  - **update** it, to the versions tested with this YmStudio or to the latest. An update is built beside the one in use and checked by rendering a document before YmStudio switches to it, so a failed or cancelled update changes nothing.
  - **undo** the last update, or **repair** it.
  - add **extra packages** your documents import (`pandas`, your firm's library), or use your firm's own **package index**.
  - **install the `ym` command**, so a terminal uses the same ymprint: `~/.local/bin/ym` on macOS and Linux, or `%LOCALAPPDATA%\YmStudio\bin\ym.cmd` on Windows, which is added to your PATH. It never replaces a `ym` that isn't YmStudio's.
  - **remove** it, showing its size first. Uninstalling YmStudio on Windows also asks whether to remove it.

  When a newer YmStudio comes with newer tested versions, it asks once at start-up whether to update. Running two YmStudios at once (say, an installed one and a portable one) is safe: one sets up ymprint at a time, and neither deletes an environment the other is using.
- **Installed on this computer**: one of the `ym` commands found on your PATH and in the usual install folders (`~/.local/bin`, Homebrew, uv's tool folder, pipx). YmStudio keeps using the one you chose, by its path. If it's later uninstalled or moved, YmStudio says so and asks you to choose again; it doesn't switch to another one by itself.
- **Another command or app**: an app built on ymprint (such as `des`), the path to `ym` (for example `C:\Users\you\.venvs\eng\Scripts\ym.exe`), or a command line (for example `uv run --project ~/code/ymprint ym`).

On its first start, YmStudio uses the `ym` it finds. If you install another ymprint later, YmStudio asks once whether to use it, and keeps the one in use unless you say otherwise. When ymprint needs upgrading for a feature, YmStudio gives the command for how it was installed (`uv tool upgrade ymprint`, `pipx upgrade ymprint`, or pip in its environment).

The Python is used to show your document's variables. It's normally worked out from `ym`.

### Log file

While YmStudio runs, it writes a log: errors and warnings from the app, the editor, `ym` and the variable inspector, each line with a timestamp. Each launch gets its own file, and the 20 newest are kept. Attach the log to a bug report or a chat to show what happened.

**Help → Open log folder** opens the folder. **File → Settings** shows this launch's file, and has the switch to turn logging off.

| System | Folder |
|---|---|
| Linux | `~/.config/YmStudio/logs` |
| macOS | `~/Library/Logs/YmStudio` |
| Windows | `%APPDATA%\YmStudio\logs` |

The log contains the paths of your documents and tools, and the messages ymprint prints, which sometimes quote lines of your document. Check it before you share it.

### What YmStudio keeps from a render

So that opening a document can show its variables and Python outputs without running it, YmStudio keeps them from the last render of each document, for the 200 rendered most recently. They are in the `Renders` folder beside `logs` above, on this computer only, as plain text: they include your variables' values. They are used only while the PDF is the one that render made, and don't follow a document that is renamed or moved. The folder can be deleted; the next render of a document makes its file again.

### What gets saved

YmStudio writes the YAML the way ymprint reads it:

- a key that isn't a block becomes a heading, and its nesting level is the heading level;
- strings are paragraphs, with their inline Markdown (`**bold**`, `*italic*`, `` `code` ``, links) shown as written;
- `_ul` and `_ol` are lists;
- `_doc`, `_style` and the other front matter are kept as written.

Two differences from hand-written YAML:

- **What you change is written YmStudio's way.** Comments are kept, and parts you didn't touch keep their layout, but a changed part gets YmStudio's indentation and line wrapping. A file that uses YAML anchors (`&name`, `*name`) is written without its comments.
- **Anything without a form is kept.** A block YmStudio has no form for becomes a YAML card, so nothing is lost.

## Develop

Requires Node 26 and a ymprint checkout or install.

```bash
npm install
# ymprint from a checkout beside this repo, with forallpeople for the example's _py block
export YM_CMD="uv run --project ../ymprint --with forallpeople ym"
YM_DOC=examples/demo/report.yml npm run dev    # the editor in a browser: http://127.0.0.1:5173
npm run electron -- examples/demo/report.yml   # the desktop app
npm test                                       # unit tests
npm run dist                                   # installers for this system, in release/
```

### Bundled apps

Some features are separate web apps that YmStudio shows in a frame and talks to by `postMessage`: the drawing editor, [ymdraw](https://github.com/StructuralPython/ymdraw), is the first. Each is built and released in its own repo as a payload, a `.tar.gz` with a `ymapp.json` at its root. [`bundled-apps.json`](bundled-apps.json) names each payload by version, URL and sha256, with the messages (`protocol`) this YmStudio speaks with it.

```bash
npm run apps                                                   # fetch them into apps/ (npm run dist does this)
YMAPP_YMDRAW_SOURCE=../ymdraw/payload/ymdraw-0.1.0.tar.gz npm run apps   # a local payload instead
YMAPP_YMDRAW_URL=http://localhost:5180/ npm run dev            # ymdraw's own dev server, while working on it
```

The installers carry `apps/` as `resources/apps/`, served at `ymapp://<name>/`; the dev server serves it at `/api/apps/<name>/`. An app that isn't there, or speaks another protocol, has its features hidden: without ymdraw there's no `/drawing` and no **Edit drawing**. To update one, change its entry in `bundled-apps.json` to the new release (its `.sha256` file has the hash). A payload released in a private repo needs a token that can read it, in `YM_APPS_TOKEN`.

The installers also carry **uv** (`bundled-tools.json`), as `resources/uv/`, for setting up YmStudio's own ymprint. `npm run tools` fetches it for this system's platforms (both macOS architectures on a Mac) into `tools/uv/<os>-<arch>/`, checking each download's sha256; `npm run dist` does this too. To update uv, change its version and each platform's url and sha256 (from the release's `.sha256` files). YmStudio runs it only by its full path, never puts it on PATH, and **File → Settings** shows its version.

The browser version's local server (`server/dev-host.ts`) reads and writes any path it's given. It listens on 127.0.0.1 only and must not be exposed to a network.

| Path | What's there |
| --- | --- |
| `src/core/` | Plain TypeScript, no UI: the schema, YAML ↔ blocks, inline Markdown, grids, paste rules, variables |
| `src/editor/` | The React and BlockNote UI |
| `host-node/` | Files, schema, images, rendering and the variable inspector (`inspect_vars.py`), shared by the app and the dev server |
| `electron/` | The desktop app |
| `bundled-apps.json`, `scripts/fetch-apps.mjs`, `host-node/apps.ts` | Bundled apps: which, fetching them, serving them |
| `demos/` | Playwright scripts that record the demo videos and check the hover |
| `Dev Notes/` | Notes on the tricky problems and the choices made |

Releases: push a version tag (`git tag v0.1.1 && git push --tags`). The [Build workflow](.github/workflows/build.yml) tests, builds the installers on Windows, macOS and Linux, opens each packaged app on the example document as a smoke test, and publishes them to a GitHub Release. Every push to `main` also builds the installers, as downloadable workflow artifacts.

## License

[Apache License 2.0](LICENSE). Copyright 2026 Connor Ferster.

YmStudio is built on [BlockNote](https://github.com/TypeCellOS/BlockNote) (MPL-2.0), used unmodified. See [NOTICE](NOTICE) for third-party licenses; the installers include every bundled package's license in `licenses/THIRD_PARTY_NOTICES.txt`. Each bundled app carries its own `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.txt` in `resources/apps/<name>/`.
