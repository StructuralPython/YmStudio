# YmStudio's own ymprint: how the bundled uv is run, and why

2026-12-23. The plan is `uv_bundled.md` (kept untracked in the repo root). This
note records the choices that aren't obvious from the code.

## Which ymprint runs

`host-node/tools.ts`, `ymSource`:

- `system`: a `ym` found on the computer, **kept by its path**. Finding `ym` on
  PATH used to decide what ran at every start, so a ymprint installed later
  silently took over. Now the PATH search only lists candidates. A new one is
  offered once (`seenYm`), and a chosen one that has gone is reported, not
  replaced.
- `command`: what the author typed (`des`, a path, `uv run … ym`).
- `bundled`: YmStudio's own environment (`host-node/ymEnv.ts`).

Settings from 0.5.x are migrated at start-up: a typed command becomes
`command`; otherwise the `ym` found is pinned as `system`, so existing users see
no change.

## The environment the bundled uv runs in

`ymEnv.uvEnv()`:

| Variable | Why |
|---|---|
| `UV_PYTHON_INSTALL_DIR=<home>/pythons` | YmStudio's Python is its own: the author's `uv python uninstall` can't break it. |
| `UV_PYTHON_PREFERENCE=only-managed` | Never a system or conda Python. |
| `UV_NO_CONFIG=1` | The author's `uv.toml` doesn't apply. A firm's index comes from Settings (`UV_DEFAULT_INDEX`) instead. |
| `UV_NATIVE_TLS=1` | The OS certificate store, for offices that inspect TLS. |
| `UV_*`, `VIRTUAL_ENV`, `CONDA_*`, `PIP_*`, `PYTHONPATH`, `PYTHONHOME` removed | An activated venv or the author's pip settings would otherwise steer the install. |
| proxy and certificate variables kept | Needed to reach PyPI at all in many offices. |

The cache is **shared** with the author's uv (the user's decision): uv's cache
is safe across versions, and environments are hard-linked or copied out of it,
so `uv cache clean` doesn't break them.

## Built in place, made current last

A venv's scripts name its folder (`#!…/envs/<id>/bin/python` on macOS and
Linux), so a venv can't be built somewhere and moved. Each environment is built
directly in `envs/<id>/`. It's checked (import ymprint, then `ym convert` on a
one-line document in a temporary folder), and only then does `current.json`
name it. A failure or cancel deletes `envs/<id>/`, and `current.json` never
changes.

Cancel rejects at once instead of waiting for the process to close: a child of
uv's can hold the output pipe open after uv is killed. The fake uv in the tests
shows this with `sleep`.

## Several copies of YmStudio

An installer and a portable exe share `<home>` (it's per user, not per copy).

- `build.lock` (pid and time) lets one copy build at a time. A lock whose
  process has gone is cleared.
- `envs/<id>/.in-use-<pid>` marks an environment a running copy uses. Clean-up
  deletes only environments that are neither current nor previous and have no
  live marker. On Windows, deleting a folder with open files fails; it's
  retried at the next start.
- `offerTested()` offers a YmStudio's tested set only if it differs and that
  YmStudio is newer than the one that built the environment. Otherwise an old
  portable exe would "update" back to older versions, and two copies would undo
  each other.
- The bundled uv's path is never saved: a portable exe unpacks itself
  somewhere new at each launch.

## The `ym` launcher

`host-node/launcher.ts`. The launcher can't read JSON, so `writeCurrent()` also
writes `<home>/current-env`: the environment id on one line (CRLF on Windows,
because `set /p` reads up to CRLF). Each launcher carries `LAUNCHER_MARK`, so YmStudio
never replaces someone else's `ym` and never lists its own as a ymprint found
on the computer.

## Not built: installing an app into the environment

The plan had a case "c2": install an app built on ymprint (`des`) into
YmStudio's own environment and run its command instead of `ym`. The user
dropped it on 2026-12-23 because of the complexity and confusion it adds next
to "Another command or app", which already covers custom apps. Build it only if
users ask for it.

## Updating what ships

- uv: `bundled-tools.json` (version, each platform's url and sha256).
- The tested set: `npm run lock` (or `npm run lock -- --upgrade-package
  ymprint`), then let CI's **own-ymprint** job build and render it on
  Windows, macOS and Linux.
