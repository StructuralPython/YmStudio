"""
Renders a ymprint document once and reports its variables, as JSON on stdout:

    {"vars": [{name, type, repr, source, children, ...}], "blocks": [...], "error": ...}

Run in the environment ymprint renders in (so plugins and `_py` imports resolve):

    python inspect_vars.py report.yml [--app module:attr] [--stdin]

With --stdin the document's text is read from stdin (the editor's unsaved
state) and rendered as if it were the file, so relative paths still resolve.

Each block's converter is wrapped, so the report also says which variables
exist before each block runs and which names it created: what a `$var` or
`{{ }}` at that point in the document can use. The PDF goes to a temp file.
"""
from __future__ import annotations

import argparse
import dataclasses
import functools
import html
import importlib
import json
import pathlib
import re
import sys
import tempfile
from collections.abc import Mapping

MAX_REPR = 160
MAX_CHILDREN = 40
MAX_DEPTH = 3


def short(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= MAX_REPR else text[: MAX_REPR - 1] + "…"


def children_of(value, depth: int):
    """Keys, items or public attributes, so the editor can complete `$x.` paths."""
    if depth >= MAX_DEPTH:
        return None
    items = None
    if isinstance(value, Mapping):
        items = [(str(k), "item", v) for k, v in list(value.items())[:MAX_CHILDREN]]
    elif isinstance(value, (list, tuple)):
        items = [(str(i), "index", v) for i, v in enumerate(value[:MAX_CHILDREN])]
    elif dataclasses.is_dataclass(value) and not isinstance(value, type):
        items = [(f.name, "attr", getattr(value, f.name, None)) for f in dataclasses.fields(value)][:MAX_CHILDREN]
    elif hasattr(value, "model_fields"):  # pydantic
        items = [(n, "attr", getattr(value, n, None)) for n in list(type(value).model_fields)[:MAX_CHILDREN]]
    if items is None:
        return None
    return [describe(name, v, depth + 1, step=step) for name, step, v in items]


def describe(name: str, value, depth: int = 0, **extra) -> dict:
    try:
        text = repr(value) if not isinstance(value, str) else value
    except Exception as exc:  # a repr that fails must not take the report down
        text = f"<repr failed: {exc}>"
    out = {"name": name, "type": type(value).__name__, "repr": short(text), **extra}
    if isinstance(value, (bool, int, float, str)) or value is None:
        out["json"] = value
    kids = children_of(value, depth)
    if kids:
        out["children"] = kids
        out["length"] = len(value) if hasattr(value, "__len__") else len(kids)
    return out


TEMPLATE = re.compile(r"\{\{(.*?)\}\}", re.S)
PROSE = {"convert_paragraph", "_list_item_text"}  # headings, paragraphs and list items


def norm_expr(expr: str) -> str:
    """An expression as the editor keys it: no whitespace control, single spaces."""
    return " ".join(expr.strip().strip("-").split())


def inside_include() -> bool:
    """
    Whether ymprint is building an `_include` partial right now. A partial's
    text and blocks aren't in the editor, so they mustn't be matched to the
    document's own.
    """
    frame = sys._getframe(2)
    while frame is not None:
        if frame.f_code.co_name == "build_include" and frame.f_globals.get("__name__") == "ymprint.includes":
            return True
        frame = frame.f_back
    return False


def plain_text(rendered_input: str) -> str:
    """
    The text the editor shows for a line ymprint is about to render: inline
    Markdown has already become tags (`<b>`, `<i>`, links) and entities, so
    strip and unescape them, and collapse whitespace.
    """
    return " ".join(html.unescape(re.sub(r"<[^>]+>", "", rendered_input)).split())


def watch_templates(evaluations: dict, running: list) -> None:
    """
    Wraps ymprint's render_template so every `{{ }}` it renders is also
    evaluated on its own, at that moment, with the same variables: the text the
    PDF shows ("output"), and whether a name in it is undefined there. ymprint's
    environment uses DebugUndefined, which prints an undefined name as written;
    a strict overlay of it (same filters) is what tells undefined apart.
    """
    from collections import ChainMap

    from jinja2 import StrictUndefined
    from jinja2.exceptions import UndefinedError
    from ymprint import content_converters as cc

    strict = cc.jinja_env.overlay(undefined=StrictUndefined)
    original = cc.render_template

    def run(env, source, variables):
        template = env.from_string(source)
        context = template.new_context(ChainMap(variables, template.globals), shared=True)
        return env.concat(template.root_render_func(context))

    def evaluate(expr, variables) -> dict:
        source = "{{ " + expr + " }}"
        entry = {}
        try:
            entry["output"] = run(cc.jinja_env, source, variables)
        except Exception as exc:
            entry["error"] = f"{type(exc).__name__}: {exc}"
            return entry
        try:
            run(strict, source, variables)
        except UndefinedError as exc:
            entry["undefined"] = str(exc)
        except Exception:
            pass
        return entry

    def render_template(text, variables):
        caller = sys._getframe(1).f_code.co_name
        if "{{" in text:
            # Text rendered while a block runs is that block's (a _p's content,
            # a _table cell), even when it goes through convert_paragraph.
            where = "_include" if inside_include() else running[-1] if running else "prose" if caller in PROSE else caller
            line = plain_text(text)
            for pos, m in enumerate(TEMPLATE.finditer(text)):
                expr = norm_expr(m.group(1))
                entry = evaluate(expr, variables)
                entry.update(where=where, text=line, pos=pos)
                evaluations.setdefault(expr, []).append(entry)
        return original(text, variables)

    cc.render_template = render_template
    from ymprint.blocks import table_block  # imported the name itself

    table_block.render_template = render_template


def app_of_command(name: str | None):
    """
    The Ymprint application behind a custom app's command (des for `des`): its
    console script names a module, which defines the app. None for plain `ym`,
    or when it can't be found.
    """
    if not name or name in ("ym", "ymproj"):
        return None
    from importlib.metadata import entry_points

    from ymprint import Ymprint

    for ep in entry_points(group="console_scripts"):
        if ep.name != name:
            continue
        module_name = ep.value.split(":")[0].strip()
        candidates = [module_name]
        while "." in candidates[-1]:  # then its packages: an app imported from one
            candidates.append(candidates[-1].rsplit(".", 1)[0])
        for candidate in candidates:
            try:
                module = importlib.import_module(candidate)
            except Exception as exc:
                print(f"couldn't import {candidate} for `{name}`: {exc}", file=sys.stderr)
                continue
            apps = {k: v for k, v in vars(module).items() if isinstance(v, Ymprint)}
            if apps:
                return apps.get("app") or next(iter(apps.values()))
    print(f"no Ymprint application found behind `{name}`; using plain ymprint", file=sys.stderr)
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("document")
    ap.add_argument("--app", help="module:attr of a custom Ymprint application")
    ap.add_argument("--stdin", action="store_true", help="read the document's text from stdin")
    ap.add_argument("--command", help="the ym command's name: a custom app's (des) is used")
    args = ap.parse_args()
    doc = pathlib.Path(args.document).resolve()
    from ruamel.yaml import YAML  # what ymprint reads documents with

    text = sys.stdin.read() if args.stdin else doc.read_text(encoding="utf-8")

    from ymprint import Ymprint

    if args.app:
        mod, _, attr = args.app.partition(":")
        app = getattr(importlib.import_module(mod), attr)
    else:
        app = app_of_command(args.command) or Ymprint()

    try:  # ymprint 0.25.2+ does this itself
        from ymprint.inspect_vars import inspect_document
    except ImportError:
        pass
    else:
        print(json.dumps(inspect_document(app, doc, text), default=str))
        return

    captured: dict = {}
    blocks: list[dict] = []
    running: list[str] = []  # the block keys being converted, innermost last

    def keep_context(event, context):
        captured["context"] = context

    app.on_context(keep_context)

    # Wrap every block so the names defined around it are recorded.
    original = app.render_blocks

    def render_blocks():
        registry = original().copy()
        for code in registry.codes():
            convert = registry.get(code)
            if hasattr(convert, "load"):
                try:
                    convert = convert.load()
                except Exception:
                    continue

            def wrapped(block_key, block_value, context, _convert=convert):
                before = set(context["vars"].keys())
                entry = {"key": block_key, "available": sorted(before)}
                if inside_include():
                    entry["include"] = True  # a partial's block: not one of the editor's
                blocks.append(entry)
                running.append(block_key)
                try:
                    return _convert(block_key, block_value, context)
                finally:
                    running.pop()
                    entry["defined"] = sorted(n for n in set(context["vars"].keys()) - before if not n.startswith("__"))

            functools.update_wrapper(wrapped, convert)
            wrapped.__dict__.update(getattr(convert, "__dict__", {}))
            registry.register(code, wrapped, override=True)
        return registry

    app.render_blocks = render_blocks
    evaluations: dict = {}
    watch_templates(evaluations, running)

    error = None
    with tempfile.TemporaryDirectory() as tmp:
        try:
            out_pdf = pathlib.Path(tmp) / "inspect.pdf"
            if args.stdin:
                data = YAML(typ="safe").load(text)
                app.render(data, destination=out_pdf, base_dir=doc.parent)
            else:
                app.render(doc, output=out_pdf)
        except Exception as exc:  # report what was defined before the failure
            error = f"{type(exc).__name__}: {exc}"

    context = captured.get("context")
    if context is None:
        print(json.dumps({"vars": [], "blocks": blocks, "templates": evaluations, "error": error or "The document did not load."}, default=str))
        return
    vars_ = context["vars"]

    try:
        source = YAML(typ="safe").load(text) or {}
    except Exception:
        source = {}
    declared = set((source.get("_vars") or {}).keys()) if isinstance(source, dict) else set()

    catalog = getattr(vars_, "catalog", None)
    data_names = set(catalog.names()) if catalog is not None else set()
    created_by = {}
    for b in blocks:
        for name in b.get("defined", []):
            created_by.setdefault(name, b["key"])

    names = list(vars_.keys()) + [n for n in sorted(data_names) if n not in vars_]
    out = []
    for name in names:
        if name.startswith("__"):
            continue
        try:
            value = vars_[name]  # loads a data source that wasn't used yet
        except Exception as exc:
            out.append({"name": name, "type": "error", "repr": short(str(exc)), "source": "_data"})
            continue
        if type(value).__name__ == "module" or callable(value) and not hasattr(value, "__dict__"):
            source_kind = "import"
        elif name in declared:
            source_kind = "_vars"
        elif name in data_names:
            source_kind = "_data"
        elif name == "ym":
            source_kind = "ym"
        elif name in created_by:
            source_kind = created_by[name]
        else:
            source_kind = "runtime"
        if type(value).__name__ == "module":
            out.append({"name": name, "type": "module", "repr": value.__name__, "source": created_by.get(name, source_kind)})
            continue
        out.append(describe(name, value, source=source_kind))
    print(json.dumps({"vars": out, "blocks": blocks, "templates": evaluations, "error": error}, default=str))


if __name__ == "__main__":
    sys.exit(main())
