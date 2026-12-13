"""Locate the repository root and the Node dump CLI."""

from __future__ import annotations

import os
from pathlib import Path

_DUMP_REL = Path("dist") / "cli" / "tds-dump.js"


def repo_root() -> Path:
    """Return the Novel Script Editor repository root."""
    env = os.environ.get("NOVELKIT_REPO")
    if env:
        root = Path(env)
        if (root / _DUMP_REL).is_file():
            return root
        raise RuntimeError(f"NOVELKIT_REPO={env} does not contain {_DUMP_REL}")

    # This file lives at <repo>/tools/novelkit/novelkit/_repo.py
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "package.json").is_file() and (parent / _DUMP_REL).is_file():
            return parent

    # Installed (non-editable) fallback: search upward from cwd.
    for parent in Path.cwd().resolve().parents:
        if (parent / "package.json").is_file() and (parent / _DUMP_REL).is_file():
            return parent

    raise RuntimeError(
        "novelkit could not locate the repository (dist/cli/tds-dump.js). "
        "Run `npm run build` in the repository or set NOVELKIT_REPO."
    )


def dump_script() -> Path:
    return repo_root() / _DUMP_REL


def node_executable() -> str:
    return os.environ.get("NOVELKIT_NODE", "node")
