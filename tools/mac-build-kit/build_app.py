#!/usr/bin/env python3
"""Build the supplied source snapshot into a self-contained macOS application."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parent
BREW_INSTALL_URL = "https://raw.githubusercontent.com/Homebrew/install/8ab1549dfa1189fd4d818a2116592d8f0ee06d8c/install.sh"
BREW_INSTALL_SHA256 = "5f333bbe53bc490e51e7ccb1df8779b3dd6ee73a1a7379efda216edb08ccb148"
VCPKG_COMMIT = "04a9d8e5212d01ee1dd9478eadd9caade4f8b0d4"
LOG = None


def announce(message):
    print(message, flush=True)
    if LOG:
        LOG.write(message + "\n")
        LOG.flush()


def run(command, cwd=None, env=None, capture=False, interactive=False):
    command = [str(item) for item in command]
    announce("$ " + " ".join(command))
    if interactive:
        subprocess.run(command, cwd=cwd, env=env, check=True)
        return ""
    process = subprocess.Popen(command, cwd=cwd, env=env, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    lines = []
    for line in process.stdout:
        if capture:
            lines.append(line)
        announce(line.rstrip())
    if process.wait() != 0:
        raise RuntimeError("Command failed: " + " ".join(command))
    return "".join(lines).strip()


def sha256(file):
    digest = hashlib.sha256()
    with file.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def validate_sources():
    source = ROOT / "source"
    manifest = json.loads((ROOT / "SOURCE_MANIFEST.json").read_text(encoding="utf-8"))
    for relative, expected in manifest["files"].items():
        file = (source / relative).resolve()
        if source.resolve() not in file.parents or not file.is_file() or sha256(file) != expected:
            raise RuntimeError("Source snapshot is missing or changed: " + relative)
    announce("Source snapshot verified: {} files.".format(len(manifest["files"])))
    return source


def mac_architecture():
    arm = subprocess.run(["/usr/sbin/sysctl", "-n", "hw.optional.arm64"], capture_output=True, text=True)
    if arm.returncode == 0 and arm.stdout.strip() == "1":
        return "arm64"
    if platform.machine() in ("x86_64", "amd64"):
        return "x64"
    raise RuntimeError("Unsupported Mac CPU: " + platform.machine())


def ensure_developer_tools():
    result = subprocess.run(["/usr/bin/xcode-select", "-p"], capture_output=True, text=True)
    if result.returncode != 0:
        subprocess.run(["/usr/bin/xcode-select", "--install"], check=False)
        raise RuntimeError("Install Apple's Command Line Tools in the displayed dialog, then run this Python file again.")
    run(["/usr/bin/xcrun", "--find", "clang++"])


def ensure_brew(arch):
    prefix = Path("/opt/homebrew" if arch == "arm64" else "/usr/local")
    brew = prefix / "bin/brew"
    if not brew.is_file():
        announce("Installing Homebrew. Its installer may request your Mac password and the Return key.")
        cache = ROOT / ".work/downloads"
        cache.mkdir(parents=True, exist_ok=True)
        installer = cache / "homebrew-install.sh"
        with urllib.request.urlopen(BREW_INSTALL_URL, timeout=60) as response:
            content = response.read()
        if hashlib.sha256(content).hexdigest() != BREW_INSTALL_SHA256:
            raise RuntimeError("Homebrew installer checksum mismatch.")
        installer.write_bytes(content)
        run(["/usr/bin/arch", "-arm64" if arch == "arm64" else "-x86_64", "/bin/bash", installer], interactive=True)
    if not brew.is_file():
        raise RuntimeError("Homebrew did not install at " + str(prefix))
    env = dict(os.environ)
    env["PATH"] = str(prefix / "bin") + ":" + str(prefix / "sbin") + ":" + env.get("PATH", "/usr/bin:/bin")
    # Rosetta Python must still launch the native Homebrew installation.
    brew_command = ["/usr/bin/arch", "-arm64" if arch == "arm64" else "-x86_64", brew]
    run([*brew_command, "install", "node@24", "cmake", "ninja", "pkgconf", "autoconf", "autoconf-archive", "automake", "make", "libtool", "nasm", "yasm"], env=env)
    node_prefix = run([*brew_command, "--prefix", "node@24"], env=env, capture=True)
    env["PATH"] = str(Path(node_prefix) / "bin") + ":" + env["PATH"]
    run(["node", "--version"], env=env)
    run(["npm", "--version"], env=env)
    return env


def prepare_vcpkg(stage, env):
    checkout = stage / "native/.vcpkg"
    if not (checkout / ".git").is_dir():
        checkout.mkdir(parents=True, exist_ok=True)
        run(["git", "init", checkout], env=env)
        run(["git", "-C", checkout, "remote", "add", "origin", "https://github.com/microsoft/vcpkg.git"], env=env)
    current = subprocess.run(["git", "-C", str(checkout), "rev-parse", "HEAD"], env=env, capture_output=True, text=True)
    if current.returncode != 0 or current.stdout.strip() != VCPKG_COMMIT:
        run(["git", "-C", checkout, "fetch", "--depth", "1", "origin", VCPKG_COMMIT], env=env)
        run(["git", "-C", checkout, "checkout", "--detach", "FETCH_HEAD"], env=env)
    run(["/bin/bash", checkout / "bootstrap-vcpkg.sh", "-disableMetrics"], env=env)


def make_icon(stage, env):
    iconset = stage / "build/mac-icon.iconset"
    iconset.mkdir(parents=True, exist_ok=True)
    png = stage / "Edit/assets/desktop-icon.png"
    for size in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            suffix = "@2x" if scale == 2 else ""
            run(["/usr/bin/sips", "-z", size * scale, size * scale, png, "--out", iconset / "icon_{}x{}{}.png".format(size, size, suffix)], env=env)
    run(["/usr/bin/iconutil", "-c", "icns", iconset, "-o", stage / "Edit/assets/desktop-icon.icns"], env=env)


def dependencies(file):
    output = subprocess.check_output(["/usr/bin/otool", "-L", str(file)], text=True)
    return [line.strip().split(" (", 1)[0] for line in output.splitlines()[1:] if " (" in line]


def rpaths(file):
    output = subprocess.check_output(["/usr/bin/otool", "-l", str(file)], text=True)
    return re.findall(r"cmd LC_RPATH\s+cmdsize \d+\s+path (.+?) \(offset", output)


def is_system_dependency(name):
    return name.startswith(("/System/Library/", "/usr/lib/"))


def resolve_dependency(name, origin, search):
    options = []
    if name.startswith("@loader_path/"):
        options.append(origin.parent / name[len("@loader_path/"):])
    elif name.startswith("@executable_path/"):
        options.append(origin.parent / name[len("@executable_path/"):])
    elif name.startswith("@rpath/"):
        for directory in rpaths(origin):
            directory = directory.replace("@loader_path", str(origin.parent)).replace("@executable_path", str(origin.parent))
            options.append(Path(directory) / name[len("@rpath/"):])
    else:
        options.append(Path(name))
    options.extend(directory / Path(name).name for directory in search)
    for option in options:
        if option.is_file():
            return option.resolve()
    raise RuntimeError("Cannot resolve native library {} from {}".format(name, origin))


def bundle_native(app, stage, arch, env):
    runtime = app / "Contents/Resources/app/native/build/Release"
    library_root = stage / "native/vcpkg_installed" / (arch + "-osx-dynamic")
    search = [library_root / "lib", runtime]
    binaries = [(runtime / name, stage / "native/build/Release" / name) for name in ("novel_player", "check_image")]
    copies = {}
    index = 0
    while index < len(binaries):
        destination, original = binaries[index]
        index += 1
        changes = []
        for dependency in dependencies(original):
            if is_system_dependency(dependency):
                continue
            name = Path(dependency).name
            # A dylib's first otool entry can be its own install ID.
            if destination.suffix == ".dylib" and name == destination.name:
                continue
            resolved = resolve_dependency(dependency, original, search)
            if name in copies and copies[name] != resolved:
                raise RuntimeError("Two different native libraries have the same filename: " + name)
            target = runtime / name
            if name not in copies:
                if resolved.suffix != ".dylib":
                    raise RuntimeError("Unsupported native library format: " + str(resolved))
                copies[name] = resolved
                shutil.copy2(resolved, target)
                target.chmod(0o755)
                binaries.append((target, resolved))
            changes.extend(["-change", dependency, "@loader_path/" + name])
        if destination.suffix == ".dylib":
            changes.extend(["-id", "@loader_path/" + destination.name])
        if changes:
            run(["/usr/bin/install_name_tool", *changes, destination], env=env)
        for directory in rpaths(destination):
            if directory.startswith("/") and not is_system_dependency(directory):
                run(["/usr/bin/install_name_tool", "-delete_rpath", directory, destination], env=env)
    for destination, original in binaries:
        for dependency in dependencies(destination):
            if is_system_dependency(dependency):
                continue
            if not dependency.startswith("@loader_path/") or not (runtime / dependency[len("@loader_path/"):]).is_file():
                raise RuntimeError("Nonportable native dependency: " + dependency)
    notices = app / "Contents/Resources/ThirdPartyLicenses/Native"
    notices.mkdir(parents=True, exist_ok=True)
    for copyright_file in (library_root / "share").glob("*/copyright"):
        shutil.copy2(copyright_file, notices / (copyright_file.parent.name + ".txt"))
    announce("Bundled {} native dylibs.".format(len(copies)))


def build(args):
    source = validate_sources()
    if args.check:
        announce("Check complete. No tools were installed and no app was built.")
        return
    if sys.platform != "darwin":
        raise RuntimeError("Run this Python file on a Mac. Use --check to verify the kit on another OS.")
    if os.geteuid() == 0:
        raise RuntimeError("Run as your normal Mac user, without sudo.")
    arch = mac_architecture()
    announce("Building for " + arch)
    ensure_developer_tools()
    env = ensure_brew(arch)
    env["NOVEL_MAC_ARCH"] = arch
    env["VCPKG_MAX_CONCURRENCY"] = str(args.jobs)
    env["CMAKE_BUILD_PARALLEL_LEVEL"] = str(args.jobs)
    env["VCPKG_DISABLE_METRICS"] = "1"
    env.pop("ELECTRON_RUN_AS_NODE", None)
    env.pop("NOVEL_PROJECT_ROOT", None)
    stage = ROOT / ".work" / ("source-" + arch)
    shutil.copytree(source, stage, dirs_exist_ok=True)
    prepare_vcpkg(stage, env)
    run(["npm", "ci", "--include=dev"], cwd=stage, env=env)
    run(["npm", "run", "build"], cwd=stage, env=env)
    env["LDFLAGS"] = (env.get("LDFLAGS", "") + " -Wl,-headerpad_max_install_names").strip()
    run(["npm", "run", "native:build"], cwd=stage, env=env)
    make_icon(stage, env)
    output = ROOT / "output" / (time.strftime("%Y%m%d-%H%M%S") + "-" + arch)
    output.mkdir(parents=True)
    env["NOVEL_EDITOR_PACKAGE_OUT"] = str(output)
    run(["node", "tools/package-mac.js"], cwd=stage, env=env)
    app = Path(json.loads((output / "app-path.json").read_text())["app"])
    bundle_native(app, stage, arch, env)
    run(["node", "tools/sign-mac.js", app], cwd=stage, env=env)
    run(["/usr/bin/codesign", "--verify", "--deep", "--strict", "--verbose=2", app], env=env)
    run(["node", "tools/mac-package-smoke.js", app], cwd=stage, env=env)
    archive = output / ("NovelScriptEditor-mac-" + arch + ".zip")
    run(["/usr/bin/ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", app, archive], env=env)
    (output / "BUILD-RESULT.json").write_text(json.dumps({"app": str(app), "archive": str(archive), "architecture": arch, "zipSha256": sha256(archive), "signature": "local ad-hoc", "checks": ["native library closure", "codesign verify", "packaged server/build/native dummy SDL smoke", "packaged Electron window/renderer/Mac dark titlebar"]}, ensure_ascii=False, indent=2), encoding="utf-8")
    announce("\nSUCCESS: " + str(app))
    announce("ZIP: " + str(archive))
    announce("You can move the complete .app into Applications.")
    if args.open:
        run(["/usr/bin/open", app], env=env)


def main():
    global LOG
    parser = argparse.ArgumentParser(description="Automatically build Novel Script Editor.app on this Mac.")
    parser.add_argument("--check", action="store_true", help="Verify the source snapshot without installing or building")
    parser.add_argument("--open", action="store_true", help="Open the application after a successful build")
    parser.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 2), help="Maximum native build parallelism")
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be at least 1")
    try:
        with (ROOT / "build-macos.log").open("a", encoding="utf-8") as log:
            LOG = log
            announce("\n=== Mac build " + time.strftime("%Y-%m-%d %H:%M:%S") + " ===")
            build(args)
        return 0
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        failure = "\nBUILD FAILED: " + str(error)
        print(failure, file=sys.stderr)
        try:
            with (ROOT / "build-macos.log").open("a", encoding="utf-8") as log:
                log.write(failure + "\n")
        except OSError:
            pass
        print("See build-macos.log. Fix the reported cause and run the same command again.", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nBuild interrupted. Run again to reuse the downloads/build cache.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
