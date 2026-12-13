"""tds CLI: schema / info / check / query / eval / run / shell."""

from __future__ import annotations

import argparse
import code
import dataclasses
import json
import sys
from pathlib import Path
from typing import Any, Optional

import novelkit
from novelkit import _schema, _repo, text
from novelkit.loader import LoadError, load_path
from novelkit.model import Project


def _err(code: str, message: str, exit_code: int = 1) -> int:
    sys.stderr.write(json.dumps({"ok": False, "error": {"code": code, "message": message}},
                                ensure_ascii=False) + "\n")
    return exit_code


def _load_or_exit(args) -> Optional[Project]:
    path = getattr(args, "root", None) or getattr(args, "path", None) or "."
    try:
        return load_path(path, check=getattr(args, "check_load", False))
    except LoadError as e:
        _err(e.code, e.message, 2 if e.code in ("NOT_FOUND", "NO_TDS", "SCHEMA_VERSION") else 1)
        return None


def _namespace(project: Project) -> dict:
    return {
        "project": project,
        "novelkit": novelkit,
        "text": text,
        "__name__": "__main__",
    }


def _jsonable(v: Any) -> Any:
    to_dict = getattr(v, "to_dict", None)
    if callable(to_dict):
        return to_dict()
    if dataclasses.is_dataclass(v) and not isinstance(v, type):
        return {f.name: _jsonable(getattr(v, f.name)) for f in dataclasses.fields(v)}
    if isinstance(v, (list, tuple)):
        return [_jsonable(x) for x in v]
    if isinstance(v, dict):
        return {str(k): _jsonable(x) for k, x in v.items()}
    if isinstance(v, Path):
        return str(v)
    if v is None or isinstance(v, (str, int, float, bool)):
        return v
    return repr(v)


def _print_json(v: Any) -> None:
    sys.stdout.write(json.dumps(_jsonable(v), ensure_ascii=False, indent=2, default=str) + "\n")


# ---------------------------------------------------------------------------
# schema
# ---------------------------------------------------------------------------

def cmd_schema(args) -> int:
    target = args.model
    if args.json:
        if target:
            _print_json(_schema.MODELS.get(target) or {"error": f"unknown model: {target}"})
        else:
            _print_json({
                "api_version": _schema.API_VERSION,
                "dump_schema": _schema.DUMP_SCHEMA,
                "models": _schema.MODELS,
            })
        return 0

    if target:
        m = _schema.MODELS.get(target)
        if not m:
            return _err("BAD_ARG", f"unknown model: {target}. "
                        f"known: {', '.join(sorted(_schema.MODELS))}", 2)
        _render_model(target, m)
        return 0

    print(f"novelkit API schema (api_version={_schema.API_VERSION}, dump={_schema.DUMP_SCHEMA})")
    print("全モデル read-only。eval/run/shell は任意 Python を実行する（サンドボックスではない）。")
    print()
    for name in sorted(_schema.MODELS):
        m = _schema.MODELS[name]
        alias = m.get("alias_of")
        desc = alias if alias else m.get("summary", "")
        print(f"  {name:<14} {desc}")
    print()
    print("詳細: tds schema <Model>  /  機械可読: tds schema --json")
    return 0


def _render_model(name: str, m: dict) -> None:
    print(f"== {name} ==")
    if m.get("alias_of"):
        print(f"  alias of {m['alias_of']}")
    if m.get("summary"):
        print(f"  {m['summary']}")
    print(f"  read_only: {m.get('read_only', True)}")
    print()
    if m.get("attrs"):
        print("  attributes:")
        for attr, typ, doc in m["attrs"]:
            suffix = f"  # {doc}" if doc else ""
            print(f"    {attr:<16} {typ}{suffix}")
        print()
    if m.get("methods"):
        print("  methods:")
        for sig, ret, doc in m["methods"]:
            suffix = f"  # {doc}" if doc else ""
            print(f"    {sig:<28} {ret}{suffix}")
        print()
    if m.get("kinds"):
        print("  kind 別の追加属性:")
        for k, desc in m["kinds"].items():
            print(f"    {k:<10} {desc}")
        print()
    if m.get("example"):
        print("  example:")
        for line in m["example"].splitlines():
            print(f"    {line}")
    print()


# ---------------------------------------------------------------------------
# info / check
# ---------------------------------------------------------------------------

def cmd_info(args) -> int:
    project = _load_or_exit(args)
    if project is None:
        return 1
    say_lines = list(project.lines())
    speakers: dict[str, int] = {}
    for l in say_lines:
        speakers[l.speaker or "?"] = speakers.get(l.speaker or "?", 0) + 1
    info = {
        "root": str(project.root),
        "files": len(project.files),
        "parse_errors": sum(1 for f in project.files if f.error),
        "scenes": len(project.scenes),
        "characters": len(project.characters),
        "structs": len(project.structs),
        "functions": len(project.functions),
        "assets": len(project.assets),
        "variables": len(project.variables),
        "includes": len(project.includes),
        "say_lines": len(say_lines),
        "speakers": speakers,
        "diagnostics": len(project.diagnostics),
    }
    if args.json:
        _print_json(info)
    else:
        for k, v in info.items():
            print(f"{k}: {v}")
    return 0


def cmd_check(args) -> int:
    project = _load_or_exit(args)
    if project is None:
        return 1
    diags = [
        {
            "severity": d.severity, "code": d.code, "message": d.message,
            "file": d.file, "line": d.line, "column": d.column,
        }
        for d in project.diagnostics
    ]
    if args.json:
        _print_json({"ok": True, "count": len(diags), "diagnostics": diags})
    else:
        for d in diags:
            print(f"{d['severity']} {d['file']}:{d['line']}:{d['column']} [{d['code']}] {d['message']}")
        print(f"-- {len(diags)} diagnostics")
    has_error = any(d.severity == "error" for d in project.diagnostics)
    return 1 if has_error else 0


# ---------------------------------------------------------------------------
# query / eval / run / shell
# ---------------------------------------------------------------------------

def _eval_expr(expr: str, ns: dict):
    return eval(compile(expr, "<query>", "eval"), ns)


def cmd_query(args) -> int:
    project = _load_or_exit(args)
    if project is None:
        return 1
    ns = _namespace(project)
    try:
        result = _eval_expr(args.expr, ns)
    except Exception as e:
        return _err("EVAL_ERROR", f"{type(e).__name__}: {e}\n{_tb()}")
    if args.json:
        _print_json(result)
    else:
        _print_value(result)
    return 0


def _print_value(v: Any) -> None:
    if isinstance(v, str):
        print(v)
    elif v is None or isinstance(v, (int, float, bool)):
        print(repr(v))
    elif isinstance(v, (list, tuple)):
        if not v:
            print("[]")
        for item in v:
            print(_one_line(item))
    else:
        print(repr(v))


def _one_line(v: Any) -> str:
    to_dict = getattr(v, "to_dict", None)
    if callable(to_dict):
        d = to_dict()
        keep = {k: d.get(k) for k in ("kind", "name", "speaker", "scene", "file", "line") if d.get(k) is not None}
        text = d.get("text")
        if isinstance(text, str):
            keep["text"] = text[:40] + ("…" if len(text) > 40 else "")
        return f"{type(v).__name__}({keep})"
    if dataclasses.is_dataclass(v) and not isinstance(v, type):
        parts = []
        for f in dataclasses.fields(v):
            val = getattr(v, f.name)
            if isinstance(val, (str, int, float, bool)) or val is None:
                parts.append(f"{f.name}={val!r}")
        return f"{type(v).__name__}({', '.join(parts)})"
    return repr(v)


def cmd_eval(args) -> int:
    project = _load_or_exit(args)
    if project is None:
        return 1
    ns = _namespace(project)
    try:
        exec(compile(args.code, "<eval>", "exec"), ns)
    except Exception as e:
        return _err("EVAL_ERROR", f"{type(e).__name__}: {e}\n{_tb()}")
    return 0


def cmd_run(args) -> int:
    project = _load_or_exit(args)
    if project is None:
        return 1
    script = Path(args.script).expanduser().resolve()
    if not script.is_file():
        return _err("NOT_FOUND", f"script not found: {script}", 2)
    ns = _namespace(project)
    ns["__file__"] = str(script)
    try:
        code_text = script.read_text(encoding="utf-8")
        exec(compile(code_text, str(script), "exec"), ns)
    except Exception as e:
        return _err("EVAL_ERROR", f"{type(e).__name__}: {e}\n{_tb()}")
    return 0


def cmd_apply(args) -> int:
    from novelkit.apply import apply_ops
    ops_file = args.ops
    try:
        raw = sys.stdin.read() if ops_file == "-" else Path(ops_file).read_text(encoding="utf-8")
        doc = json.loads(raw)
    except Exception as e:
        return _err("BAD_OPS", f"cannot read ops JSON: {e}", 2)
    ops = doc if isinstance(doc, list) else doc.get("ops")
    if not isinstance(ops, list):
        return _err("BAD_OPS", "ops must be an array or {\"ops\": [...]}", 2)
    path = getattr(args, "root", None) or getattr(args, "path", None) or "."
    try:
        result = apply_ops(path, ops, dry_run=args.dry_run)
    except LoadError as e:
        return _err(e.code, e.message)
    _print_json(result)
    return 0 if result.get("ok") else 1


def cmd_shell(args) -> int:
    project = _load_or_exit(args)
    if project is None:
        return 1
    ns = _namespace(project)
    say = sum(1 for _ in project.lines())
    banner = (
        f"novelkit {novelkit.__version__} | "
        f"{len(project.files)} files, {len(project.scenes)} scenes, "
        f"{say} say lines\n"
        "project / novelkit / text が利用可能。Ctrl+D で終了。"
    )
    console = code.InteractiveConsole(locals=ns)
    console.interact(banner=banner, exitmsg="")
    return 0


def _tb() -> str:
    import traceback
    return traceback.format_exc(limit=3)


# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="tds",
        description="TDS novel script analysis toolkit (novelkit). "
                    "eval/run/shell execute arbitrary Python — not a sandbox; "
                    "use only with trusted projects.",
    )
    p.add_argument("--version", action="version", version=f"tds (novelkit {novelkit.__version__})")
    sub = p.add_subparsers(dest="command", required=True)

    def add_path(sp, check_load=False):
        sp.add_argument("path", nargs="?", default=None,
                        help=".tds file or project directory (default: cwd)")
        sp.add_argument("--root", dest="root", default=None, help="project root override")
        if check_load:
            sp.add_argument("--check", dest="check_load", action="store_true",
                            help="load with checker diagnostics")

    sp = sub.add_parser("schema", help="object model contract (most important command)")
    sp.add_argument("model", nargs="?", default=None,
                    help="model name, e.g. Project / Statement.say / SayLine")
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(func=cmd_schema)

    sp = sub.add_parser("info", help="project summary")
    sp.add_argument("--json", action="store_true")
    add_path(sp)
    sp.set_defaults(func=cmd_info)

    sp = sub.add_parser("check", help="diagnostics only")
    sp.add_argument("--json", action="store_true")
    add_path(sp, check_load=True)
    sp.set_defaults(func=cmd_check)

    sp = sub.add_parser("query", help="evaluate a Python expression")
    sp.add_argument("expr")
    sp.add_argument("--json", action="store_true")
    add_path(sp)
    sp.set_defaults(func=cmd_query)

    sp = sub.add_parser("eval", help="execute Python code (may be multiline)")
    sp.add_argument("code")
    add_path(sp)
    sp.set_defaults(func=cmd_eval)

    sp = sub.add_parser("run", help="execute a Python file")
    sp.add_argument("script")
    add_path(sp)
    sp.set_defaults(func=cmd_run)

    sp = sub.add_parser("apply", help="apply edit ops (replace_lines / rename) atomically")
    sp.add_argument("ops", help="ops JSON file, or '-' for stdin")
    sp.add_argument("--dry-run", action="store_true")
    add_path(sp)
    sp.set_defaults(func=cmd_apply)

    sp = sub.add_parser("shell", help="interactive REPL")
    add_path(sp)
    sp.set_defaults(func=cmd_shell)

    sp = sub.add_parser("mcp", help="run as an MCP stdio server (for LLM clients)")
    sp.set_defaults(func=lambda a: __import__("novelkit.mcp_server", fromlist=["serve"]).serve())

    sp = sub.add_parser("watch", help="watch .tds files and emit JSONL change events")
    sp.add_argument("--interval", type=float, default=1.0)
    add_path(sp)
    sp.set_defaults(func=lambda a: __import__("novelkit.watch", fromlist=["watch"]).watch(
        getattr(a, "root", None) or getattr(a, "path", None) or ".", interval=a.interval))

    return p


def main(argv: Optional[list] = None) -> int:
    # cp932 等の狭いコンソールでも help/診断出力が落ちないよう UTF-8 に揃える
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except LoadError as e:
        return _err(e.code, e.message, 2 if e.code in ("NOT_FOUND", "NO_TDS") else 1)
    except KeyboardInterrupt:
        return 130
    except Exception as e:
        return _err("INTERNAL", f"{type(e).__name__}: {e}")


if __name__ == "__main__":
    sys.exit(main())
