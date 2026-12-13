"""Minimal MCP (Model Context Protocol) stdio server for novelkit.

Exposes the novelkit read/query/apply surface as MCP tools so an
MCP-capable LLM client can inspect and edit TDS projects directly.

Protocol: JSON-RPC 2.0 over stdio (newline-delimited JSON).
No external dependencies — implements initialize / tools/list / tools/call.
"""

from __future__ import annotations

import json
import sys
from typing import Any

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "novelkit", "version": "0.2.0"}

TOOLS: list[dict] = [
    {
        "name": "tds_schema",
        "description": "novelkit オブジェクトモデル/API 契約を返す。model 指定で個別モデルの詳細。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "model": {"type": "string", "description": "Project|Statement|Scene|SayLine|Variable|Ops 等"},
            },
        },
    },
    {
        "name": "tds_info",
        "description": "プロジェクトのサマリ（ファイル数・シーン数・say行数・話者分布・診断数）。",
        "inputSchema": {
            "type": "object",
            "properties": {"path": {"type": "string", "description": "プロジェクトのファイルまたはディレクトリ"}},
            "required": ["path"],
        },
    },
    {
        "name": "tds_check",
        "description": "checker 診断（パース＋型/フロー解析）を JSON で返す。",
        "inputSchema": {
            "type": "object",
            "properties": {"path": {"type": "string"}},
            "required": ["path"],
        },
    },
    {
        "name": "tds_query",
        "description": "Python 式を評価して結果を JSON で返す。project が注入済み。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string"},
                "code": {"type": "string", "description": "評価する Python 式"},
            },
            "required": ["path", "code"],
        },
    },
    {
        "name": "tds_eval",
        "description": "任意の Python コードを実行（project/novelkit/text 注入済み）。信頼されたコードのみ。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string"},
                "code": {"type": "string", "description": "実行する Python コード（複数行可）"},
            },
            "required": ["path", "code"],
        },
    },
    {
        "name": "tds_apply",
        "description": "編集 ops をアトミック適用（検証付き）。ops: replace_lines/replace_text/insert_say/delete_say/set_goto/rename。dry_run でプレビュー。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string"},
                "ops": {"type": "array", "items": {"type": "object"}},
                "dry_run": {"type": "boolean"},
            },
            "required": ["path", "ops"],
        },
    },
]


def _load(path: str):
    from .loader import load_path
    return load_path(path)


def _schema_text(model: str | None) -> str:
    import contextlib
    import io
    from types import SimpleNamespace
    from .cli import cmd_schema
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        try:
            cmd_schema(SimpleNamespace(model=model, json=False))
        except SystemExit:
            pass
    return buf.getvalue()


def _ns(project):
    from .cli import _namespace
    return _namespace(project)


def _call_tool(name: str, args: dict) -> dict:
    path = args.get("path", ".")
    try:
        if name == "tds_schema":
            return {"content": [{"type": "text", "text": _schema_text(args.get("model"))}]}
        if name == "tds_info":
            project = _load(path)
            summary = {
                "root": str(project.root),
                "files": len(project.files),
                "scenes": len(project.scenes),
                "characters": len(project.characters),
                "variables": len(project.variables),
                "say_lines": sum(len(s.lines) for s in project.scenes),
                "diagnostics": len(project.diagnostics),
            }
            from .cli import _jsonable
            return {"content": [{"type": "text", "text": json.dumps(_jsonable(summary), ensure_ascii=False, indent=2)}]}
        if name == "tds_check":
            project = _load(path, check=True)
            from .cli import _jsonable
            return {"content": [{"type": "text", "text": json.dumps(_jsonable(project.diagnostics), ensure_ascii=False, indent=2)}]}
        if name == "tds_query":
            project = _load(path)
            env = _ns(project)
            env["__builtins__"] = __builtins__
            value = eval(args["code"], env)
            from .cli import _jsonable
            return {"content": [{"type": "text", "text": json.dumps(_jsonable(value), ensure_ascii=False, indent=2, default=str)}]}
        if name == "tds_eval":
            import contextlib
            import io
            project = _load(path)
            env = _ns(project)
            env["__builtins__"] = __builtins__
            out = io.StringIO()
            err = io.StringIO()
            status = "ok"
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                try:
                    exec(args["code"], env)
                except Exception as e:
                    status = f"error: {type(e).__name__}: {e}"
            text = out.getvalue()
            if err.getvalue():
                text += ("\n[stderr]\n" if text else "[stderr]\n") + err.getvalue()
            if status != "ok":
                text += ("\n" if text else "") + status
            return {"content": [{"type": "text", "text": text or "(no output)"}]}
        if name == "tds_apply":
            from .apply import apply_ops
            result = apply_ops(path, args["ops"], dry_run=bool(args.get("dry_run")))
            return {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False, indent=2)}]}
        return {"content": [{"type": "text", "text": f"unknown tool: {name}"}], "isError": True}
    except Exception as e:
        return {"content": [{"type": "text", "text": f"{type(e).__name__}: {e}"}], "isError": True}


def _dispatch(msg: dict) -> dict | None:
    method = msg.get("method")
    mid = msg.get("id")
    params = msg.get("params") or {}
    if method == "initialize":
        return {
            "jsonrpc": "2.0", "id": mid,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        }
    if method == "ping":
        return {"jsonrpc": "2.0", "id": mid, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}}
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        return {"jsonrpc": "2.0", "id": mid, "result": _call_tool(name, args)}
    if method and mid is not None:
        return {"jsonrpc": "2.0", "id": mid,
                "error": {"code": -32601, "message": f"method not found: {method}"}}
    return None  # notifications


def serve() -> int:
    # MCP stdio は UTF-8 前提。Windows のコンソールコードページに依存しないよう固定する
    for stream in (sys.stdin, sys.stdout):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            continue
        resp = _dispatch(msg)
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == '__main__':
    raise SystemExit(serve())
