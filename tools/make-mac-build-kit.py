#!/usr/bin/env python3
"""Create the portable source folder without copying local projects or binaries."""
import hashlib
import json
from pathlib import Path
import shutil
import sys
import time
import zipfile

REPO = Path(__file__).resolve().parents[1]


def source_files():
    for directory in ["Edit", "src", "shared", "std", "docs"]:
        for file in (REPO / directory).rglob("*"):
            if file.is_file() and "__pycache__" not in file.parts and not file.name.endswith((".recovery", ".bak", ".pyc")):
                yield file
    for file in (REPO / "tools").glob("*"):
        if file.is_file() and file.suffix in (".js", ".cjs"):
            yield file
    for file in (REPO / "native").glob("*"):
        if file.is_file() and (file.suffix in (".cpp", ".hpp", ".h") or file.name in ("CMakeLists.txt", "vcpkg.json")):
            yield file
    for file in (REPO / "native/engine_data").rglob("*"):
        if file.is_file():
            yield file
    for name in ["package.json", "package-lock.json", "tsconfig.json", "README.md", "syntax-draft.md"]:
        yield REPO / name


def main():
    name = "NovelScriptEditor-Mac-BuildKit-" + time.strftime("%Y%m%d-%H%M%S")
    output = REPO / "release" / name
    source = output / "source"
    source.mkdir(parents=True, exist_ok=False)
    for file in source_files():
        target = source / file.relative_to(REPO)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(file, target)
    for name in ["build_app.py", "README.md"]:
        shutil.copy2(REPO / "tools/mac-build-kit" / name, output / name)
    manifest = {"created": time.strftime("%Y-%m-%dT%H:%M:%S"), "files": {
        file.relative_to(source).as_posix(): hashlib.sha256(file.read_bytes()).hexdigest()
        for file in sorted(source.rglob("*")) if file.is_file()
    }}
    (output / "SOURCE_MANIFEST.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    archive = output.with_suffix(".zip")
    with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zipped:
        for file in sorted(output.rglob("*")):
            if file.is_file():
                zipped.write(file, file.relative_to(output.parent))
    with zipfile.ZipFile(archive) as zipped:
        assert zipped.testzip() is None
    checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix(".zip.sha256.txt").write_text(checksum + "  " + archive.name + "\n", encoding="ascii")
    print(json.dumps({"folder": str(output), "archive": str(archive), "files": len(manifest["files"]), "zipBytes": archive.stat().st_size, "sha256": checksum}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
