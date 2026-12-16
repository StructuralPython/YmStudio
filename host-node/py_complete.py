"""
Python completions for YmStudio's code fields, run in ymprint's Python so it sees
the same packages a document's `_py` blocks import.

A long-lived helper speaking JSON lines: it says {"event": "ready", "jedi": bool}
first, then answers each {"id", "source", "line", "column", "path"} with
{"event": "completions", "id", "jedi", "items": [{"name", "complete", "type",
"description"}]}. 'source' is the document's earlier Python blocks followed by
the block being edited; 'line' counts from 1 and 'column' from 0, as Jedi's do.
A request with "kind": "signatures" is answered with {"event": "signatures", "id",
"jedi", "items": [{"name", "params": [str], "active": int | None, "doc"}]}: the
call the cursor is in, and which parameter it is at.

With Jedi installed (`uv tool install ymprint --with jedi`), completions are
Jedi's: attributes of anything, imports, keyword arguments. Without it, a small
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


def first_paragraph(doc: str, limit: int = 400) -> str:
    text = (doc or "").strip().split("\n\n")[0].strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def jedi_signatures(source: str, line: int, column: int, path: str | None) -> list[dict]:
    script_path = os.path.join(os.path.dirname(path), "_ymstudio_block.py") if path else None
    found = jedi.Script(code=source, path=script_path).get_signatures(line, column)
    return [
        {
            "name": s.name,
            "params": [p.to_string() for p in s.params],
            "active": s.index,
            "doc": first_paragraph(s.docstring(raw=True)),
        }
        for s in found[:3]
    ]


def offset_of(source: str, line: int, column: int) -> int:
    lines = source.split("\n")
    return sum(len(t) + 1 for t in lines[: line - 1]) + column


def call_at(source: str, offset: int) -> tuple[str, int, str] | None:
    """
    The call the cursor is in: (the callee, as `name` or `mod.name`, the index of
    the argument, the text of that argument so far). Strings are not skipped.
    """
    depth, commas, start = 0, 0, offset
    for i in range(offset - 1, max(-1, offset - 4000), -1):
        ch = source[i]
        if ch in ")]}":
            depth += 1
        elif ch in "([{":
            if depth:
                depth -= 1
                continue
            if ch != "(":  # inside a list or dict that is an argument
                commas, start = 0, i
                continue
            m = re.search(r"([A-Za-z_][\w.]*)\s*$", source[:i])
            if not m:
                return None
            arg_from = source.rfind(",", i, offset) if commas else i
            return m.group(1), commas, source[(arg_from if arg_from >= 0 else i) + 1 : offset]
        elif ch == "," and not depth and start == offset:
            commas += 1
    return None


def split_params(text: str) -> list[str]:
    params, depth, cur = [], 0, ""
    for ch in text:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == "," and not depth:
            params.append(cur.strip())
            cur = ""
        else:
            cur += ch
    if cur.strip():
        params.append(cur.strip())
    return [" ".join(p.split()) for p in params]


def fallback_signatures(source: str, line: int, column: int) -> list[dict]:
    """A function the source defines with `def`, a builtin, or one in a module it imports."""
    import inspect

    call = call_at(source, offset_of(source, line, column))
    if not call:
        return []
    name, active, arg = call
    params: list[str] | None = None
    obj = None
    doc = ""
    if "." not in name:
        m = re.search(rf"^[ \t]*def[ \t]+{re.escape(name)}[ \t]*\((.*?)\)[ \t]*(?:->[^:]*)?:", source, re.M | re.S)
        if m:
            params = [p for p in split_params(m.group(1)) if p not in ("self", "cls")]
        elif hasattr(builtins, name):
            obj = getattr(builtins, name)
    else:
        head, *rest = name.split(".")
        module_name = imported_modules(source).get(head)
        if module_name:
            try:
                import importlib

                obj = importlib.import_module(module_name)
                for part in rest:
                    obj = getattr(obj, part)
            except Exception:
                obj = None
    if params is None:
        if obj is None or not callable(obj):
            return []
        try:
            sig = inspect.signature(obj)
        except (TypeError, ValueError):
            return []
        params = [str(p) for p in sig.parameters.values() if p.name not in ("self", "cls")]
        doc = first_paragraph(inspect.getdoc(obj) or "")
    # A keyword argument names its parameter; past the end, a *args takes the rest.
    kw = re.match(r"\s*([A-Za-z_]\w*)\s*=(?!=)", arg)
    names = [re.split(r"[:=]", p.lstrip("*"))[0].strip() for p in params]
    star = next((i for i, p in enumerate(params) if p.startswith("*") and not p.startswith("**") and p != "*"), None)
    if kw:
        active = names.index(kw.group(1)) if kw.group(1) in names else None
    elif star is not None and active >= star:
        active = star
    elif active >= len(params):
        active = None
    return [{"name": name.split(".")[-1], "params": params, "active": active, "doc": doc}]


def answer(request: dict) -> dict:
    source = str(request.get("source", ""))
    line, column = int(request.get("line", 1)), int(request.get("column", 0))
    if request.get("kind") == "signatures":
        sigs = jedi_signatures(source, line, column, request.get("path")) if jedi is not None else fallback_signatures(source, line, column)
        return {"event": "signatures", "id": request.get("id"), "jedi": jedi is not None, "items": sigs}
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
