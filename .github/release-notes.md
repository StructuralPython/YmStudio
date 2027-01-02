An early preview of YmStudio for trying out. Expect rough edges, and please report what you find in [Issues](https://github.com/StructuralPython/YmStudio/issues).

**Drawings.** Type `/drawing` to draw to scale in the built-in drawing editor: object snaps, typed sizes, dimensions, leaders, AEC linetypes and lineweights, and one-key commands like AutoCAD's. The drawing sits on your document's page and never prints past its content box, and it prints at its true scale. **Edit drawing** on its card opens it again. With `namespace:` on the card, the drawing's geometry becomes variables your calculations can use.

**New in 0.8.0: data files.** A project's loads, sizes and other values are data files, and YmStudio now makes and edits them.
- **+ New → Data** in the project pane writes the file and declares it in the project's `_data`, so every document can read it by name: `{{ loads.floor.D }}` in text, `loads["floor"]["D"]` in Python.
- A data file opens in a YAML editor, as the project config does, and is saved as you type.
- After **+ New**, the cursor is in the new file, ready to type.
- YmStudio's own ymprint is now 0.41.1: **Update to the tested versions** in Settings gets it. A produced data file with a `.yml` path is now written as YAML. With your own ymprint, **+ New → Data** needs 0.41.0.

**In 0.10.6: typing a `$variable` keeps going.** In a field that takes any YAML (a block's `analysis`, say), typing `$` swapped the box for the variable input and lost the keyboard focus, so the rest of the name went elsewhere. Now the caret moves into the new input and typing carries on, in every kind of field.

**In 0.10.5: beam results in Python.** YmStudio's own beamz9000 is now 0.17.0. In a Python file, `beam.analyze()` gives a beam's results with the same paths as the `_beam` block's variable (`r.moment.ULS2.max`, `r.arrays.moment.ULS1` as numpy arrays). The `arrays` of a beam with load combinations now include their `envelope`, the max and min at each station. **Update to the tested versions** in Settings gets it.

**In 0.10.4: partials and data sources listed apart.** The Project tab has a **Partials** list (content other documents include, opened as document cards; a partial used as a block is marked **block**) and a **Data sources** list (values, always opened in the YAML editor). Shared ones, outside the project, open read-only in both. The Folders tab labels them `partial:` and `data:`. YmStudio's own ymprint is now 0.47.1, which tells them apart by their shape: **Update to the tested versions** in Settings gets it. With an older ymprint, both are listed as data sources.

**In 0.10.3: data files stay in the YAML editor.** A data file with lists in it (records, notes) opened as document cards that couldn't render. Now any YAML that isn't shaped like a document opens in the YAML editor, as the project config does, and JSON, CSV and other text data always do. **A saved mark** above the YAML and Python editors (project config, data files, Python files) says whether what you typed is on disk: **Unsaved changes…** while you type, then **Saved** with the time. Saving is automatic, a moment after you stop typing; no Ctrl S needed. A shared file shows **Read-only** until it's unlocked.

**In 0.10.2: data sources in the Project tab, and shared files kept safe.**
- **Data sources.** The Project tab lists the project's data sources (its `_data`) by name, with their files. Click one to open it. A missing file is marked.
- **Shared files open read-only.** A data source outside the project's folder (`../shared/steel.yml`, say) is marked **shared**: other projects may use it too. It opens read-only, and **Edit this shared resource** above it unlocks it for editing. **Done editing** locks it again.

**In 0.10.1: the Folders tab shows every file.** It listed only documents and Python files, so data files (JSON, CSV, YAML outside the build), the project config, PDFs, images and notes were missing. Now every file is listed except hidden ones and tools' folders (`node_modules`, `__pycache__`, virtual environments), and `build/` and `_graphics/` show too. Documents, Python files, the project config and text data files open with a click. Files YmStudio can't open, such as PDFs and images, are listed but greyed.

**New in 0.10.0: lists that narrow as you pick.**
- **Choices on a card.** When a block says which values a field can take, its card shows a list instead of a text box, and the list narrows as you pick the card's other fields: pick a country, and the region list has only its regions; pick a region, and the city list has only its cities.
- **Notes say why.** A list you can't use yet says what to pick first ("Pick the country, then the region."). A field with nothing to offer says so ("There are none for Washington."). A value that no longer fits after a change is marked on the card, and kept until you change it.
- **Choices in a partial block, no Python.** In a partial's front matter, `_choices` names a file of nested choices (or holds them inline), and `_choices_labels` gives names to show for the written values (British Columbia for `BC`). Every card for that block narrows the same way. A partial with these keys opens as its content, and the front-matter panel accepts them.
- YmStudio's own ymprint is now 0.47.0: **Update to the tested versions** in Settings gets it. With your own ymprint, narrowing lists need 0.47.0.

**New in 0.9.0: blocks made from partials.**
- **Use a partial as a block.** In the **Folders** tab, right-click a partial and pick **Use as block…**. Give it a code, like `_beamcheck`, and it becomes a block of the project: `/beamcheck` in any document's slash menu. **Stop using as block** takes it out. The partial's row shows `block: _beamcheck`.
- **Its card is a form.** The card has one field per variable in the partial's `_vars`, with their defaults and notes. Leave a field empty to keep the default.
- **An id names the results.** Type `b1` in the card's **Id** field, and the partial's results are `b1.M_f` and so on, after the block. With no id, its results stay inside it.
- **Open partial** on the card opens the partial. A new variable in it is a new field on every card.
- **A partial opens as its content.** A partial with `_vars` and `_content` opened as one YAML card. Now its content shows as cards and paragraphs, its `_vars` are in the Variables pane, and saving keeps `_content`.
- **Fix: comment spacing kept.** Adding a variable lined up the comments of the others differently. Lines you didn't change now stay as written.
- YmStudio's own ymprint is now 0.46.0: **Update to the tested versions** in Settings gets it. With your own ymprint, blocks from partials need 0.46.0.

**New in 0.8.9: a tidier project pane, and `_vars` kept as you wrote it.**
- **Icons and roles in the tree.** In the **Folders** tab each row has an icon for what it is: a folder, a document the build makes, a data source, a Python file. A data file shows the name documents use for it (`data: loads`), and a folder shows how many config entries it holds (`2 in config`).
- **Buttons with icons.** The project pane's buttons have icons and shorter names: **Config** and refresh are icons, and **Make it a project** is **Project**. Hover a button for what it does.
- **A status bar that stays put.** Messages, build results and project problems share one bar above the list, always the same height, so the list no longer jumps. A long message is shortened, and hovering shows all of it.
- **Fix: `_vars` kept as written.** The Variables pane showed `6.0` as `6`, and editing one variable rewrote all of `_vars`, turning `6.0` into `6` and dropping comments. Now values show as typed, and an edit changes only that variable, keeping its comment.

**New in 0.8.8: folders in the project pane, included parameters, and more room.**
- **Folders.** The project pane has a **Folders** tab: the project's real folders as a tree. **+ Folder** (or **F**) makes a folder, **F2** renames a file or folder, and dragging moves one: onto a folder, or onto a file to put it beside that file. By keyboard, **Ctrl Shift D**, then **↑ ↓** to pick the folder (**→** opens one) and **Enter**. In a project, the project config follows: rename or move a folder and every entry under it points at the new path, globs too. The document you have open follows its file. A folder that isn't a project shows the tree on its own. The **Project** tab is the build view, as before.
- **Included parameters into `_vars`.** In the Variables pane, each parameter of an included partial has a checkbox. Ticked, it's added to the document's own `_vars`, with the partial's default and its comment, so the document can become a partial that takes it in turn. Unticked, it's taken out again. The box above the list ticks or unticks them all. **↑ ↓** move between the checkboxes and **Space** ticks.
- **More room between cards**, so a document with many cards is easier to read.
- YmStudio's own ymprint is now 0.45.0. **Update to the tested versions** in Settings gets it. With your own ymprint, moving a folder in a project needs 0.45.0. 0.44.1 also warns when a folder of Python modules without an `__init__.py` would be shadowed by an installed module of the same name.

**In 0.8.7: a fix for lost edits.** When you opened a document again after opening something else (the project config, a data file, a Python file, or the same document from the project pane), edits typed into its cards weren't saved, and **Ctrl Enter** rendered the file as it was. They are saved again. Edits to text between cards were never affected.

**New in 0.8.6: Python files, several cursors, and selecting cards.**
- **Python files.** The project pane lists the project's `.py` files, build scripts included. One click opens a Python editor with completions, saved as you type. A document's `_py` can `import` a module kept at the project's root. YmStudio picks up your edits at the next render, without a restart.
- **Several cursors.** **Ctrl click** (**Cmd click** on macOS) adds a cursor in any code field or editor: `_py` cards, the YAML pane, the project config, data files and Python files. **Alt drag** selects a rectangle. **Esc** goes back to one cursor.
- **Selecting a card.** A click on a card outside its fields (its title, a label, its edge) selects it in command mode, ready to copy, cut or delete. **Esc** in any of a card's fields, or clicking away from it, does the same.
- **Resizable panes.** Drag the edge of the project pane or the side pane. Double-click the edge to reset it.
- **`_include` cards** have a **vars** field for all of a partial's values at once (a mapping or a `$variable`). The list of single values folds away under a summary.
- **Help → About YmStudio** shows the YmStudio, ymprint and Python versions, ready to copy into a bug report.
- YmStudio's own ymprint is now 0.44.0. It adds `padding` under `_tablestyle`'s `body.rows` and `headers.row`, to make a table's rows tighter or roomier. **Update to the tested versions** in Settings gets it. With your own ymprint, imports from the project's root need 0.44.0.

**New in 0.8.5: conditional content.** Type `/conditional` for a card that shows its Then clause when a condition holds and its Else clause when it doesn't, e.g. `span > 6`, written as in a `_py` block (no `$`, no function calls). A clause holds any content, other conditionals too, and folds away with ▸. While you're inside a conditional, it and its clauses are outlined. Cards now have two states only: a click or an arrow onto a card puts the caret in it (edit mode), and **Esc** highlights it (command mode); the light-blue "selected" frame is gone. YmStudio's own ymprint is now 0.43.1, which `_conditional` needs (0.43.0 for the block, 0.43.1 for errors on the right card). **Update to the tested versions** in Settings gets it.

**In 0.8.4:** Clicking a variable in the Variables pane while a block card has the cursor adds the variable in a new paragraph after the card. Before, it replaced the card. YmStudio's own ymprint is now 0.41.4: when a block value can take more than one shape and fails, the error names only the shape you meant. **Update to the tested versions** in Settings gets it.

**In 0.8.3:** A plugin block field that its schema marks as a file path (`"format": "path"`) is now a text field on the card, even when it is named `source`. Before, a `source` field always opened as Python code.

**In 0.8.2:** YmStudio's own ymprint is now 0.41.3. A Python block that imports a pydantic model class (papermodels' joist models, say) no longer stops the variables and completions with an error. **Update to the tested versions** in Settings gets it.

**In 0.8.1: moving blocks, and fixes.**
- In command mode (**Esc**), **Shift ↑ ↓** selects a run of blocks, and **x**, **c** and **d d** act on all of them. What you cut or copy pastes with **v** in another document too, so blocks move into a new partial in a few keys.
- Typing `$name` in a card's field no longer loses the keyboard after the `$`.
- In **+ New**, clicking the kind that is already chosen keeps the cursor in the name box.
- YmStudio's own ymprint is now 0.41.2: long lines in code blocks wrap instead of running past the page. **Update to the tested versions** in Settings gets it.

**In 0.7.1: project hooks.** YmStudio's own ymprint is now 0.40.0, so a project config's `_hooks` run: hooks from installed packages that act when the project's documents are rendered or added. **Update to the tested versions** in Settings gets it. With your own ymprint, it needs 0.40.0.

**In 0.7.0: opening a document doesn't run it.** It shows the PDF from the last render, dated, and only **Ctrl Enter** renders. No Python runs when you open a document.
- When YmStudio made that PDF, the variables and Python outputs come back too.
- A **Stale** badge means the document has changed since that render.
- **May be stale** marks a PDF YmStudio has no record of (one from `ym build`, or a colleague's on a shared drive): nothing says which version of the document it came from.
- Until a render, the status bar says that variables, completions and outputs appear after one.
- A network or synced drive (Egnyte, say) changing the PDF's time doesn't lose its record. A render that goes to a copy because the PDF is open in another program doesn't count as the PDF beside the document.
- The project config editor knows ymprint's `_hooks`.

**In 0.6.0: YmStudio can set up ymprint for you.** At the first start, **YmStudio's own ymprint** sets up ymprint with handcalcs, beamz9000, forallpeople and Jedi in a folder of its own, with the uv YmStudio carries, without touching any other Python. Settings has updates to the tested or latest versions, **Repair**, **Undo the last update**, **Extra packages**, a **Package index URL**, **Install the ym command**, and **Remove**. A ymprint you installed yourself is kept if you choose it.

**In 0.5.1:** steadier with documents on a network drive (Egnyte, say), **New Project** and partials through your own ymprint app, and timings in the log. These need ymprint 0.39.

**In 0.5.0: drawings as PDF markup.** With `export:` and a file name on a `_drawing` card, **Build** in the project pane also writes the drawing, in the build folder, as a PDF page whose lines, shapes, text, leaders and dimensions are PDF annotations, to open, check and add to in Bluebeam Revu, Acrobat and the like. A drawing made over a PDF sheet has that sheet under its markup. Dimensions arrive as the markup tool's own dimensions. Needs ymprint 0.38.

The drawing editor is ymdraw 0.7.0:
- with the pointer over overlapping shapes, **Shift** opens a menu to pick the one to select;
- a resized edge snaps to a line parallel to it, and on an orthogonal or rectangle drag a snap point you've hovered stays snappable while you're in line with it;
- line types change straight from one dashed type to another;
- a leader whose tip is under its note attaches at the note's centre, instead of flipping sides;
- arrowheads are open, two 30° lines; dimensions end in ticks, with the value in a break in the line (above it when the line is too short). Older drawings are redrawn this way when opened.

**In 0.4.0: drawing over a PDF.** In the drawing editor, **Page › Draw over a PDF…** puts a sheet from a PDF in your project (an architect's set, say) under the drawing, at its own size. Drag a box round the view you're marking up: that's what prints. Its scale is read from the view's title and offered for you to confirm. Your lines, dimensions and leaders snap to the PDF's lines (endpoint, midpoint, intersection, perpendicular, nearest), and zoomed in, the sheet stays sharp. The card shows the view with your markup, and in the PDF the sheet itself prints under it, as vectors, cropped to the view. The architect's PDF is never changed. Outside a project, the PDFs are looked for in the folder above the document's. Needs ymprint 0.36; the drawing editor is ymdraw 0.6.0.

**In 0.3.0:** output for Python blocks. Each `_py` block has an **Output** area under it, as in a notebook: what it prints, its last line's value, and anything passed to `ym.display()`, from the same run that makes the PDF. Live mode is gone: Ctrl Enter is the only run. **View › Show Python Outputs** hides the outputs. Needs ymprint 0.35.

**In 0.2.0:** **command mode**, as in Jupyter. Esc highlights the block you're in and takes the caret away. ↑ ↓ move between blocks and Enter edits, with the caret at the end of the block's first field. **a** / **b** add a paragraph above or below, **d d** deletes a block, **x c v** cut, copy and paste it, and **z** puts back the block deleted last. **Shift Enter** goes on to the next block, adding an empty one at the end of the document.

- Paste or drop an image onto an `_img` card (an empty `/img` included) and it's saved in `_graphics/` and becomes the block's source. Pasting into an empty `/img` used to do nothing, and the render then failed with a Permission denied error for the document's folder.
- The caret is visible in a block's fields after Ctrl . (and after clicking into a card).
- "Not in the build" in the project pane folds.
- The drawing editor (ymdraw 0.5.0) has these changes:
  - **P** pans;
  - resizing snaps, so shapes can be made exactly the same height;
  - a leader's tip stays put while its note is dragged, and it has a handle of its own;
  - a leader's note can have a fill (white over a photo);
  - dimensions keep their offset when moved in a group;
  - the Transform dialog's **Pick…** shows that it's waiting for a click;
  - pasted images, WebP included, print in the PDF.

**Since 0.1.31:** **+ New** in a project asks **Document** or **Partial**. A partial is content other documents include with `_include:`. It's declared in the project's `_data` by its file, named after it (`lib/mr_calc.yml` is `_include: mr_calc`), and isn't built or numbered like a note. Needs ymprint 0.34.

**Since 0.1.30:** with Live on, saving a drawing you edited again re-renders the PDF, so its picture and the geometry and properties your calculations read are up to date.

**Since 0.1.29:** **Properties** in the drawing editor (next to Line): select a shape and type named values for it, one a line as `key: value` (`mark: B1`, `load: 12 kN/m`). They don't show on the drawing; with `namespace:` on its `_drawing` (ymprint 0.32), each `Drawing` has them in `.properties`. Its `object_type` now also says which geometry it has: a closed line is a `polygon`, a line a `linestring`.

**Since 0.1.27:** with `namespace:` on a `_drawing`, your calculations get a list of `Drawing` objects: each shape's shapely geometry in `.geometry`, and how it's drawn: `line_color`, `fill_color`, `line_weight`, `line_type`, its label in `text`, and more. Save a drawing again to give an older one its style and type.

**Since 0.1.26:** a drawing is a `_drawing` block; a drawing you made as an `_img` becomes one the next time you save it from the drawing editor. In the drawing editor, drag left to right (blue) to select what's wholly inside the box, or right to left (green) to select everything it touches, and a shape you move snaps its corners, ends, midpoints and centre to the rest.

**Before you start:** nothing. YmStudio sets up [ymprint](https://github.com/StructuralPython/ymprint) for you at the first start. To use your own, install it as before (`uv tool install "ymprint[hc,drawings]" --with forallpeople`; 0.39 or later for everything) and choose it in File › Settings.

**Download** the file for your system below:

| System | File |
|---|---|
| Windows 10/11 | `YmStudio-…-win-x64.exe` (installer, no admin needed) or `YmStudio-…-win-x64-portable.exe` (runs without installing) |
| macOS, Apple Silicon (M1 and later) | `YmStudio-…-mac-arm64.dmg` |
| macOS, Intel | `YmStudio-…-mac-x64.dmg` |
| Linux | `YmStudio-…-linux-x86_64.AppImage`, or the `.deb` for Debian and Ubuntu |

These builds aren't signed yet, so your system will warn on first launch. The [README](https://github.com/StructuralPython/YmStudio#install) has the one-time steps for each system.
