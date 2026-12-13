"""Apply edit ops to a TDS project via the Node tds-apply CLI.

Ops are validated (re-parse + checker) atomically on the Node side:
all files are checked before anything is written, and written files are
restored if a write fails. This is NOT a sandbox-free text edit — it goes
through the real parser/checker.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

from . import _repo
from .loader import LoadError


def apply_ops(target: str | Path, ops: list[dict], *, dry_run: bool = False) -> dict:
    """Apply ops to the project at target (file or directory).

    ops: list of dicts, e.g.
      {"op": "replace_lines", "file": "senario/main.tds",
       "start_line": 10, "end_line": 12, "text": "..."}
      {"op": "rename", "kind": "variable", "name": "trust", "to": "affection"}

    Returns the parsed JSON result from tds-apply.
    """
    if not isinstance(ops, list):
        raise LoadError("BAD_OPS", "ops must be a list")
    cmd = [
        _repo.node_executable(),
        str(_repo.repo_root() / "dist" / "cli" / "tds-apply.js"),
        str(Path(target).resolve()),
        "--ops", "-",
    ]
    if dry_run:
        cmd.append("--dry-run")
    try:
        proc = subprocess.run(
            cmd,
            input=json.dumps({"ops": ops}).encode("utf-8"),
            capture_output=True,
            check=False,
        )
    except FileNotFoundError as e:
        raise LoadError("NODE_NOT_FOUND", f"node not found: {_repo.node_executable()}") from e
    out = proc.stdout.decode("utf-8", "replace")
    try:
        result = json.loads(out) if out.strip() else {}
    except json.JSONDecodeError:
        result = {"ok": False, "error": {"code": "BAD_OUTPUT", "message": out.strip() or proc.stderr.decode("utf-8", "replace")}}
    if proc.returncode != 0 and result.get("ok"):
        result["ok"] = False
    return result
