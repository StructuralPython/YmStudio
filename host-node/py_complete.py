"""
Python completions for YmStudio's code fields, run in ymprint's Python so it sees
the same packages a document's `_py` blocks import.

A long-lived helper speaking JSON lines: it says {"event": "ready", "jedi": bool}
first, then answers each {"id", "source", "line", "column", "path"} with
{"event": "completions", "id", "jedi", "items": [{"name", "complete", "type",
"description"}]}. 'source' is the document's earlier Python blocks followed by
the block being edited; 'line' counts from 1 and 'column' from 0, as Jedi's do.

With Jedi installed (`uv tool install ymprint --with jedi`), completions are
Jedi's: attributes of anything, imports, signatures. Without it, a small
fallback offers the names the source defines or imports, Python's keywords and
builtins, and the attributes of modules the source imports.
"""
from __future__ import annotations

import ast
import builtins
import json
import keyword
import os
import re
import sys

try:
    import jedi
except ImportError:  # the fallback below
    jedi = None

LIMIT = 200


def jedi_items(source: str, line: int, column: int, path: str | None) -> list[dict]:
    # A path next to the document lets Jedi find the modules beside it, as a render does.
    script_path = os.path.join(os.path.dirname(path), "_ymstudio_block.py") if path else None
    found = jedi.Script(code=source, path=script_path).complete(line, column)
    return [
        {"name": c.name, "complete": c.complete, "type": c.type, "description": c.description}
        for c in found[:LIMIT]
    ]


def defined_names(source: str) -> set[str]:
    """Names the source assigns, defines or imports; what doesn't parse is read line by line."""
    names: set[str] = set()

    def visit(tree: ast.AST) -> None:
        for node in ast.walk(tree):
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
                names.add(node.id)
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                names.add(node.name)
            elif isinstance(node, (ast.Import, ast.ImportFrom)):
                for alias in node.names:
                    if alias.name != "*":
                        names.add((alias.asname or alias.name).split(".")[0])
            elif isinstance(node, ast.arg):
                names.add(node.arg)

    try:
        visit(ast.parse(source))
    except SyntaxError:
        for text in source.splitlines():
            try:
                visit(ast.parse(text.strip()))
            except SyntaxError:
                continue
    return names


def fallback_items(source: str, line: int, column: int) -> list[dict]:
    lines = source.split("\n")
    before = lines[line - 1][:column] if 0 < line <= len(lines) else ""
    m = re.search(r"([A-Za-z_][\w.]*)?$", before)
    word = (m.group(1) or "") if m else ""
    if "." in word:
        return module_attributes(source, word)
    candidates = [(n, "statement") for n in defined_names(source)]
    candidates += [(k, "keyword") for k in keyword.kwlist]
    candidates += [(b, "function") for b in dir(builtins) if not b.startswith("_")]
    seen: set[str] = set()
    items = []
    for name, kind in sorted(candidates, key=lambda c: (c[0].lower(), c[0])):
        if name in seen or not name.startswith(word) or name == word:
            continue
        seen.add(name)
        items.append({"name": name, "complete": name[len(word):], "type": kind, "description": ""})
    return items[:LIMIT]


def imported_modules(source: str) -> dict[str, str]:
    """The names the source binds to modules with `import`: {"np": "numpy", "os": "os"}."""
    found: dict[str, str] = {}
    for text in source.splitlines():
        try:
            tree = ast.parse(text.strip())
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.asname:
                        found[alias.asname] = alias.name
                    else:
                        head = alias.name.split(".")[0]
                        found[head] = head
    return found


def module_attributes(source: str, word: str) -> list[dict]:
    """
    `math.sq`: the attributes of a module the source imports, by importing it
    (as the document does when it runs). Anything else needs Jedi.
    """
    import importlib

    *path, prefix = word.split(".")
    module_name = imported_modules(source).get(path[0])
    if module_name is None:
        return []
    try:
        obj = importlib.import_module(module_name)
        for part in path[1:]:
            obj = getattr(obj, part)
    except Exception:
        return []
    items = []
    for name in sorted(dir(obj), key=str.lower):
        if name.startswith("_") and not prefix.startswith("_"):
            continue
        if not name.startswith(prefix) or name == prefix:
            continue
        value = getattr(obj, name, None)
        kind = "module" if type(value).__name__ == "module" else "class" if isinstance(value, type) else "function" if callable(value) else "instance"
        items.append({"name": name, "complete": name[len(prefix):], "type": kind, "description": ""})
    return items[:LIMIT]


def answer(request: dict) -> dict:
    source = str(request.get("source", ""))
    line, column = int(request.get("line", 1)), int(request.get("column", 0))
    if jedi is not None:
        items = jedi_items(source, line, column, request.get("path"))
    else:
        items = fallback_items(source, line, column)
    return {"event": "completions", "id": request.get("id"), "jedi": jedi is not None, "items": items}


def main() -> None:
    print(json.dumps({"event": "ready", "protocol": 1, "jedi": jedi is not None}), flush=True)
    for raw in sys.stdin:
        if not raw.strip():
            continue
        request_id = None
        try:
            request = json.loads(raw)
            request_id = request.get("id")
            reply = answer(request)
        except Exception as exc:  # one bad request mustn't end the helper
            reply = {"event": "error", "id": request_id, "message": f"{type(exc).__name__}: {exc}"}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
