"""Watch .tds files and emit JSONL change events.

`tds watch <path>` polls file mtimes and prints one JSON object per
stdout line whenever the project changes — designed for LLM/agent
consumption (stdout stays machine-readable).
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

_SKIP_DIRS = {"node_modules", ".git", "dist", "build", "release"}


def _tds_files(root: Path) -> dict[str, Path]:
    if root.is_file():
        return {root.name: root} if root.suffix == ".tds" else {}
    out: dict[str, Path] = {}
    for p in sorted(root.rglob("*.tds")):
        if any(part.startswith(".") or part in _SKIP_DIRS for part in p.relative_to(root).parts[:-1]):
            continue
        out[str(p.relative_to(root)).replace("\\", "/")] = p
    return out


def _snapshot(files: dict[str, Path]) -> dict[str, tuple]:
    snap = {}
    for rel, p in files.items():
        try:
            st = p.stat()
            snap[rel] = (st.st_mtime_ns, st.st_size)
        except OSError:
            snap[rel] = None
    return snap


def watch(path: str | Path, *, interval: float = 1.0) -> int:
    root = Path(path).resolve()
    from .loader import load_path

    def emit(event: str, **kw) -> None:
        sys.stdout.write(json.dumps({"event": event, **kw}, ensure_ascii=False) + "\n")
        sys.stdout.flush()

    project = load_path(root)
    files = _tds_files(root)
    snap = _snapshot(files)
    emit("ready", root=str(root), files=len(files), scenes=len(project.scenes),
         say_lines=sum(len(s.lines) for s in project.scenes),
         diagnostics=len(project.diagnostics))

    while True:
        time.sleep(interval)
        new_files = _tds_files(root)
        new_snap = _snapshot(new_files)
        changed = sorted(
            rel for rel in set(snap) | set(new_snap)
            if snap.get(rel) != new_snap.get(rel)
        )
        if not changed:
            continue
        try:
            project = load_path(root)
            errors = sum(1 for d in project.diagnostics if getattr(d, "severity", "") == "error")
            emit("change", files=changed, scenes=len(project.scenes),
                 say_lines=sum(len(s.lines) for s in project.scenes),
                 diagnostics=len(project.diagnostics), errors=errors)
        except Exception as e:
            emit("error", files=changed, message=f"{type(e).__name__}: {e}")
        files, snap = new_files, new_snap
