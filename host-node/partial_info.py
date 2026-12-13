"""
What a partial (`_include`) takes and gives, found by reading it, without running it.
JSON on stdout:

    {"path", "params": [{name, default, note}], "needs": [{name, where}],
     "creates": [{name, where}], "data": [names], "includes": [paths],
     "headings": [text], "about": text | null, "error": text | null}

With ymprint 0.23 or later, ymprint reads the partial itself (ymprint.partials, as
`ym partial --json` does); this file's own reader is the fallback for older versions,
and `--own` forces it. "reader" says which one answered.

Run in the environment ymprint renders in:

    python partial_info.py partial.yml [--names a,b,...]
    python partial_info.py --doc document.yml <partial: a _data name or a path>

With --doc, the partial is found as the document's `_include` would find it
(a `_data` name of the document or its project, or an absolute path), the
document's and project's data names are known, and "partials" lists the data
names that are partials (.yml files), for the editor to offer.

- params: the partial's `_vars`, with their defaults, and the comment beside or
  above each (`span: 6.0  # m, the clear span`) as its note.
- needs: names the partial uses before it sets them, that aren't its `_vars`,
  its `_data`, the document's data (--names) or Python builtins: the values it
  expects from `with` or from the document. Found in `_py` and `_hc` code
  (their `source`, or the `.py` file a `path:` names), `{{ }}` and `{% %}` in
  text, and `$name` values.
- creates: names its code sets at top level, in order (imports aside): what a `namespace`
  include puts under the namespace, besides the parameters.
- about: the comment lines at the top of the file, before any key.

It reads; it can't know what code does at run time (`globals()[name] = ...`,
`exec`, a star import), so the run (the Variables tab) has the last word.
"""
from __future__ import annotations

import ast
import builtins
import json
import pathlib
import re
import sys

from ruamel.yaml import YAML

_SAFE = YAML(typ="safe", pure=True)


def load(text: str):
    """ymprint's own YAML reader (ruamel), as plain data."""
    return _SAFE.load(text)

CODE_BLOCKS = ("_py", "_hc")
VAR_REF = re.compile(r"^\$([A-Za-z_]\w*)")
BLOCK_KEY = re.compile(r"^(_[a-z][a-z0-9]*)(?:_.+)?$")
BUILTINS = set(dir(builtins)) | {"ym", "__name__", "__file__"}


class Scan:
    def __init__(self, known: set[str]):
        self.defined: set[str] = set(known)
        self.needs: dict[str, str] = {}
        self.creates: dict[str, str] = {}

    def use(self, name: str, where: str):
        if name not in self.defined and name not in BUILTINS and name not in self.needs:
            self.needs[name] = where

    def set(self, name: str, where: str):
        if name.startswith("_"):
            return
        self.defined.add(name)
        self.creates.setdefault(name, where)


class PyNames(ast.NodeVisitor):
    """Top-level names a piece of Python reads before setting, and sets."""

    def __init__(self, scan: Scan, where: str):
        self.scan, self.where = scan, where
        self.local: list[set[str]] = []

    def _bind(self, name: str):
        if self.local:
            self.local[-1].add(name)
        else:
            self.scan.set(name, self.where)

    def visit_Name(self, node: ast.Name):
        if isinstance(node.ctx, ast.Load):
            if not any(node.id in scope for scope in self.local):
                self.scan.use(node.id, self.where)
        else:
            self._bind(node.id)

    def visit_Assign(self, node: ast.Assign):
        self.visit(node.value)  # the right side is read first
        for t in node.targets:
            self.visit(t)

    def visit_AugAssign(self, node: ast.AugAssign):
        self.visit(node.value)
        if isinstance(node.target, ast.Name):
            self.scan.use(node.target.id, self.where) if not self.local else None
            self._bind(node.target.id)
        else:
            self.visit(node.target)

    def visit_AnnAssign(self, node: ast.AnnAssign):
        if node.value:
            self.visit(node.value)
        self.visit(node.target)

    def visit_For(self, node: ast.For):
        self.visit(node.iter)
        self.visit(node.target)
        for s in node.body + node.orelse:
            self.visit(s)

    def _imported(self, name: str):
        # An import is a name the code can use, but not a result worth listing.
        if self.local:
            self.local[-1].add(name)
        else:
            self.scan.defined.add(name)

    def visit_Import(self, node: ast.Import):
        for a in node.names:
            self._imported((a.asname or a.name).split(".")[0])

    def visit_ImportFrom(self, node: ast.ImportFrom):
        for a in node.names:
            if a.name != "*":
                self._imported(a.asname or a.name)

    def _function(self, node, name: str | None):
        if name:
            self._bind(name)
        for d in getattr(node, "decorator_list", []):
            self.visit(d)
        args = node.args
        for default in args.defaults + [d for d in args.kw_defaults if d]:
            self.visit(default)
        params = {a.arg for a in args.posonlyargs + args.args + args.kwonlyargs}
        params |= {a.arg for a in (args.vararg, args.kwarg) if a}
        self.local.append(params | self._assigned(node.body if isinstance(node.body, list) else [node.body]))
        for s in node.body if isinstance(node.body, list) else [node.body]:
            self.visit(s)
        self.local.pop()

    @staticmethod
    def _assigned(body) -> set[str]:
        out = set()
        for s in body:
            for n in ast.walk(s):
                if isinstance(n, ast.Name) and not isinstance(n.ctx, ast.Load):
                    out.add(n.id)
        return out

    def visit_FunctionDef(self, node):
        self._function(node, node.name)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Lambda(self, node):
        self._function(node, None)

    def visit_ClassDef(self, node: ast.ClassDef):
        for b in node.bases:
            self.visit(b)
        self._bind(node.name)

    def _comprehension(self, node, results):
        self.local.append(set())
        for gen in node.generators:
            self.visit(gen.iter)
            for n in ast.walk(gen.target):
                if isinstance(n, ast.Name):
                    self.local[-1].add(n.id)
            for cond in gen.ifs:
                self.visit(cond)
        for r in results:
            self.visit(r)
        self.local.pop()

    def visit_ListComp(self, node):
        self._comprehension(node, [node.elt])

    visit_SetComp = visit_GeneratorExp = visit_ListComp

    def visit_DictComp(self, node):
        self._comprehension(node, [node.key, node.value])


def scan_python(source: str, scan: Scan, where: str):
    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        raise ValueError(f"{where}: Python syntax error on line {e.lineno}: {e.msg}") from None
    PyNames(scan, where).visit(tree)


def scan_text(text: str, scan: Scan, where: str):
    m = VAR_REF.match(text.strip())
    if m:
        scan.use(m.group(1), where)
    if "{{" in text or "{%" in text:
        try:
            import jinja2
            from jinja2 import meta

            env = jinja2.Environment()
            # A `{% set %}` lasts only to the end of its own text, so it isn't a result.
            for name in sorted(meta.find_undeclared_variables(env.parse(text))):
                scan.use(name, where)
        except Exception:
            for name in re.findall(r"\{\{\s*([A-Za-z_]\w*)", text):
                scan.use(name, where)


def walk(node, scan: Scan, base: pathlib.Path, data: dict, out: dict, where: str = "text"):
    if isinstance(node, str):
        scan_text(node, scan, where)
    elif isinstance(node, list):
        for item in node:
            walk(item, scan, base, data, out, where)
    elif isinstance(node, dict):
        for key, value in node.items():
            key = str(key)
            m = BLOCK_KEY.match(key)
            code = m.group(1) if m else None
            if code in CODE_BLOCKS:
                source = value if isinstance(value, str) else (value or {}).get("source") if isinstance(value, dict) else None
                path = value.get("path") if isinstance(value, dict) else None
                if path:
                    file = data.get(path) or base / path
                    try:
                        source = pathlib.Path(file).read_text(encoding="utf-8")
                        key = f"{key} ({pathlib.Path(file).name})"
                    except OSError:
                        source = None
                if isinstance(source, str):
                    scan_python(source, scan, key)
                if isinstance(value, dict):
                    walk({k: v for k, v in value.items() if k not in ("source", "path")}, scan, base, data, out, key)
            elif code == "_include":
                target = value if isinstance(value, str) else (value or {}).get("path") if isinstance(value, dict) else None
                if target:
                    out["includes"].append(str(target))
                if isinstance(value, dict):
                    walk(value.get("with") or {}, scan, base, data, out, key)
                    ns = value.get("namespace")
                    if ns:
                        scan.set(str(ns), key)
            elif code:
                walk(value, scan, base, data, out, key)
            else:
                out["headings"].append(key)
                scan_text(key, scan, "heading")
                walk(value, scan, base, data, out, where)


def notes(text: str) -> tuple[dict[str, str], str | None]:
    """Comments on `_vars` keys (beside, or on the lines above), and the file's opening comment."""
    lines = text.splitlines()
    about = []
    for line in lines:
        if line.startswith("#"):
            about.append(line.lstrip("#").strip())
        elif line.strip():
            break
    found: dict[str, str] = {}
    inside, pending, indent = False, [], None
    for line in lines:
        if re.match(r"^_vars\s*:", line):
            inside, pending = True, []
            continue
        if not inside:
            continue
        if line.strip() and not line.startswith((" ", "\t", "#")):
            break
        stripped = line.strip()
        if stripped.startswith("#"):
            pending.append(stripped.lstrip("#").strip())
            continue
        m = re.match(r"^(\s+)([A-Za-z_]\w*)\s*:(.*)$", line)
        if not m:
            continue
        if indent is None:
            indent = len(m.group(1))
        if len(m.group(1)) != indent:
            continue
        beside = re.search(r"\s#\s?(.*)$", m.group(3))
        note = " ".join([*pending, beside.group(1).strip()] if beside else pending).strip()
        if note:
            found[m.group(2)] = note
        pending = []
    return found, " ".join(about).strip() or None


def info(path: pathlib.Path, names: set[str]) -> dict:
    text = path.read_text(encoding="utf-8")
    out = {"path": str(path), "params": [], "needs": [], "creates": [], "data": [], "includes": [], "headings": [], "about": None, "error": None}
    doc = load(text)
    front = doc if isinstance(doc, dict) else {}
    data_decl = front.get("_data") or {}
    data = {}
    for name, entry in data_decl.items() if isinstance(data_decl, dict) else []:
        p = entry.get("path") if isinstance(entry, dict) else entry
        data[str(name)] = path.parent / str(p) if p else None
    out["data"] = sorted(data)
    defaults = front.get("_vars") or {}
    var_notes, out["about"] = notes(text)
    for name, default in defaults.items() if isinstance(defaults, dict) else []:
        out["params"].append({"name": str(name), "default": default, "note": var_notes.get(str(name))})
    scan = Scan(set(names) | set(data) | {str(k) for k in (defaults if isinstance(defaults, dict) else {})})
    content = doc
    if isinstance(doc, dict):
        content = {k: v for k, v in doc.items() if k not in ("_vars", "_data")}
        if list(content) == ["_content"]:
            content = content["_content"]
    walk(content, scan, path.parent, data, out)
    out["needs"] = [{"name": n, "where": w} for n, w in scan.needs.items()]
    out["creates"] = [{"name": n, "where": w} for n, w in scan.creates.items()]
    return out


def data_names(doc: pathlib.Path) -> dict[str, pathlib.Path | None]:
    """The data names a document sees: its project's (the nearest *.ymprint.yml up), then its own."""
    found: dict[str, pathlib.Path | None] = {}

    def add(decl, base: pathlib.Path):
        if not isinstance(decl, dict):
            return
        for name, entry in decl.items():
            p = entry.get("path") if isinstance(entry, dict) else entry
            found[str(name)] = (base / str(p)).resolve() if isinstance(p, str) and p else None

    for folder in [doc.parent, *doc.parent.parents]:
        configs = sorted(folder.glob("*.ymprint.yml")) + sorted(folder.glob("*.ymprint.yaml"))
        if configs:
            add((load(configs[0].read_text(encoding="utf-8")) or {}).get("_data"), folder)
            break
    try:
        own = load(doc.read_text(encoding="utf-8"))
        if isinstance(own, dict):
            add(own.get("_data"), doc.parent)
    except Exception:  # noqa: BLE001 - a half-typed document still has its project's names
        pass
    return found


def from_ymprint(argv: list[str]) -> dict | None:
    """
    The same, read by ymprint itself (ymprint.partials, in ymprint 0.23 and later), so
    partials are read the way the installed ymprint renders them. None with an older
    ymprint: then this file's own reader is used.
    """
    try:
        from ymprint.partials import catalog_for, describe, partials_in
    except ImportError:
        return None
    if not argv or argv[0] != "--doc":
        return None
    doc, ref = pathlib.Path(argv[1]).resolve(), argv[2] if len(argv) > 2 else ""
    out: dict = {"partials": [], "error": None, "reader": "ymprint"}
    try:
        catalog = catalog_for(doc, doc)
        out["partials"] = list(partials_in(catalog))
        if not ref:
            return out
        source = catalog.sources.get(ref)
        if source is not None and source.path is not None:
            path = source.path
        elif pathlib.Path(ref).is_absolute():
            path = pathlib.Path(ref)
        else:
            raise ValueError(f"`{ref}` isn't a data name of this document or its project (a relative path isn't allowed)")
        out.update(describe(path, known=catalog.names()).to_dict())
    except Exception as e:  # noqa: BLE001 - reported to the editor
        out["error"] = str(e) if isinstance(e, ValueError) or type(e).__module__.startswith("ymprint") else f"{type(e).__name__}: {e}"
    return out


def main(argv: list[str]) -> int:
    if "--own" in argv:
        argv = [a for a in argv if a != "--own"]
    else:
        result = from_ymprint(argv)
        if result is not None:
            json.dump(result, sys.stdout, default=str)
            return 0
    names: set[str] = set()
    partials: list[str] = []
    if "--names" in argv:
        i = argv.index("--names")
        names = {n for n in argv[i + 1].split(",") if n}
        argv = argv[:i] + argv[i + 2:]
    try:
        if argv[0] == "--doc":
            doc, ref = pathlib.Path(argv[1]).resolve(), argv[2] if len(argv) > 2 else ""
            data = data_names(doc)
            names |= set(data)
            partials = sorted(n for n, p in data.items() if p and p.suffix.lower() in (".yml", ".yaml") and not p.name.endswith(".ymprint.yml") and _looks_partial(p))
            if not ref:
                json.dump({"partials": partials, "error": None, "reader": "own"}, sys.stdout)
                return 0
            if ref in data and data[ref]:
                path = data[ref]
            elif pathlib.Path(ref).is_absolute():
                path = pathlib.Path(ref)
            else:
                raise ValueError(f"`{ref}` isn't a data name of this document or its project (a relative path isn't allowed)")
        else:
            path = pathlib.Path(argv[0]).resolve()
        result = info(path, names)
    except Exception as e:  # noqa: BLE001 - reported to the editor
        result = {"error": f"{e}" if isinstance(e, ValueError) else f"{type(e).__name__}: {e}"}
    result["partials"] = partials
    result["reader"] = "own"
    json.dump(result, sys.stdout, default=str)
    return 0


def _looks_partial(path: pathlib.Path) -> bool:
    """A content file rather than data: a list, or a mapping with headings or _content."""
    try:
        doc = load(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return False
    if isinstance(doc, list):
        return True
    return isinstance(doc, dict) and ("_content" in doc or "_vars" in doc or any(isinstance(v, list) for v in doc.values()))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
