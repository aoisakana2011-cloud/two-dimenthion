"""Load a TDS project via the Node tds-dump CLI and build a Project."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Optional

from . import _repo
from .model import Project

EXPECTED_SCHEMA = "tds-ast/1"


class LoadError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _run_dump(target: Path, check: bool) -> dict:
    cmd = [_repo.node_executable(), str(_repo.dump_script()), str(target)]
    if check:
        cmd.append("--check")
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            check=False,
        )
    except FileNotFoundError as e:
        raise LoadError(
            "NODE_NOT_FOUND",
            f"node executable not found ({_repo.node_executable()!r}). "
            "Install Node.js or set NOVELKIT_NODE.",
        ) from e
    if proc.returncode != 0:
        try:
            err = json.loads(proc.stderr.decode("utf-8", "replace"))
            raise LoadError(err.get("error", {}).get("code", "DUMP_FAILED"),
                            err.get("error", {}).get("message", proc.stderr.decode("utf-8", "replace")))
        except json.JSONDecodeError:
            raise LoadError("DUMP_FAILED", proc.stderr.decode("utf-8", "replace").strip() or f"exit {proc.returncode}")
    try:
        return json.loads(proc.stdout.decode("utf-8"))
    except json.JSONDecodeError as e:
        raise LoadError("BAD_DUMP", f"tds-dump produced invalid JSON: {e}") from e


def load_path(path: str | Path, *, check: bool = False,
              node: Optional[str] = None) -> Project:
    target = Path(path).expanduser().resolve()
    if not target.exists():
        raise LoadError("NOT_FOUND", f"path not found: {target}")
    dump = _run_dump(target, check)
    schema = dump.get("schema")
    if schema != EXPECTED_SCHEMA:
        raise LoadError(
            "SCHEMA_VERSION",
            f"unsupported dump schema {schema!r} (expected {EXPECTED_SCHEMA!r}). "
            "Rebuild with `npm run build`.",
        )
    root = Path(dump.get("root") or target)
    abs_paths = {
        f["path"]: root / f["path"] for f in dump.get("files") or []
    }
    return Project(dump, root=root, abs_paths=abs_paths,
                   node=node or _repo.node_executable(), check=check)


def load(path: str | Path, *, check: bool = False) -> Project:
    """Load a .tds file or a directory containing .tds files."""
    return load_path(path, check=check)
