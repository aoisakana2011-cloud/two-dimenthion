import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("mac_builder", Path(__file__).resolve().parents[1] / "tools/mac-build-kit/build_app.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class MacBuildKitTests(unittest.TestCase):
    def test_source_manifest_detects_changed_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            file = source / "package.json"
            file.write_text("{}")
            (root / "SOURCE_MANIFEST.json").write_text(json.dumps({"files": {"package.json": builder.sha256(file)}}))
            with patch.object(builder, "ROOT", root):
                self.assertEqual(builder.validate_sources(), source)
                file.write_text("changed")
                with self.assertRaisesRegex(RuntimeError, "missing or changed"):
                    builder.validate_sources()

    def test_physical_arm_cpu_wins_over_rosetta_python_architecture(self):
        with patch.object(builder.subprocess, "run") as command, patch.object(builder.platform, "machine", return_value="x86_64"):
            command.return_value.returncode = 0
            command.return_value.stdout = "1\n"
            self.assertEqual(builder.mac_architecture(), "arm64")

    def test_unresolved_native_library_is_a_build_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(builder, "rpaths", return_value=[]):
                with self.assertRaisesRegex(RuntimeError, "Cannot resolve"):
                    builder.resolve_dependency("@rpath/missing.dylib", Path(directory) / "player", [Path(directory)])

    def test_brew_runs_in_physical_cpu_architecture_under_rosetta(self):
        calls = []

        def run(command, **kwargs):
            calls.append(command)
            return "/opt/homebrew/opt/node@24" if "--prefix" in command else ""

        with patch.object(Path, "is_file", return_value=True), patch.object(builder, "run", side_effect=run):
            env = builder.ensure_brew("arm64")
        self.assertEqual(calls[0][:3], ["/usr/bin/arch", "-arm64", Path("/opt/homebrew/bin/brew")])
        self.assertEqual(calls[1][:3], calls[0][:3])
        self.assertTrue(env["PATH"].startswith(str(Path("/opt/homebrew/opt/node@24") / "bin") + ":"))

    def test_recursive_native_dependencies_are_copied_and_rewritten(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stage = root / "stage"
            app = root / "Editor.app"
            runtime = app / "Contents/Resources/app/native/build/Release"
            runtime.mkdir(parents=True)
            original_runtime = stage / "native/build/Release"
            original_runtime.mkdir(parents=True)
            library_root = stage / "native/vcpkg_installed/arm64-osx-dynamic/lib"
            library_root.mkdir(parents=True)
            first = library_root / "first.dylib"
            second = library_root / "second.dylib"
            for file in [original_runtime / "novel_player", original_runtime / "check_image", first, second]:
                file.write_bytes(b"fixture")
            for name in ["novel_player", "check_image"]:
                (runtime / name).write_bytes(b"fixture")
            by_name = {"novel_player": [str(first), "/usr/lib/libc++.1.dylib"], "check_image": [str(second)], "first.dylib": [str(first), str(second)], "second.dylib": [str(second), "/System/Library/Frameworks/Foundation.framework/Foundation"]}
            changed = {}
            calls = []

            def dependencies(file):
                return changed.get(str(file), by_name[file.name]).copy()

            def run(command, **kwargs):
                calls.append(command)
                target = command[-1]
                refs = dependencies(target)
                index = 1
                while index < len(command) - 1:
                    if command[index] == "-change":
                        old, new = command[index + 1:index + 3]
                        refs = [new if value == old else value for value in refs]
                        index += 3
                    elif command[index] == "-id":
                        refs[0] = command[index + 1]
                        index += 2
                changed[str(target)] = refs

            with patch.object(builder, "dependencies", side_effect=dependencies), patch.object(builder, "rpaths", return_value=[]), patch.object(builder, "run", side_effect=run):
                builder.bundle_native(app, stage, "arm64", {})
            self.assertEqual((runtime / "first.dylib").read_bytes(), b"fixture")
            self.assertEqual((runtime / "second.dylib").read_bytes(), b"fixture")
            self.assertIn("@loader_path/first.dylib", changed[str(runtime / "novel_player")])
            self.assertIn("@loader_path/second.dylib", changed[str(runtime / "first.dylib")])
            self.assertEqual(len(calls), 4)


if __name__ == "__main__":
    unittest.main()
