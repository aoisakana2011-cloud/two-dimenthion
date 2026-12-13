"""novelkit のユニットテスト（stdlib unittest、pytest 不要）。

一時ディレクトリに最小 .tds プロジェクトを作り、loader/model/apply を検証する。
実行: cd tools/novelkit && python -m unittest discover -s tests -v
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from novelkit.loader import load_path  # noqa: E402

MAIN_TDS = """\
character akari {
  name = "アカリ"
}
fn greet() -> str {
  return "やあ"
}
global int visited = 0
scene main {
  say akari "こんにちは"
  say "ナレーションです"
  say akari "{greet()} 世界" alpha 0.5
  if visited == 0 {
    set visited = 1
  } else {
    goto done
  }
}
scene done {
  say narrator "おわり"
}
scene other {
  say narrator "別の結末"
}
"""


class NovelkitTestBase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        (self.dir / "main.tds").write_text(MAIN_TDS, encoding="utf-8")
        self.project = load_path(self.dir)

    def tearDown(self):
        self._tmp.cleanup()

    def main_source(self) -> str:
        return (self.dir / "main.tds").read_text(encoding="utf-8")


class TestLoadAndModel(NovelkitTestBase):
    def test_files_and_scenes(self):
        self.assertEqual(len(self.project.files), 1)
        names = {s.name for s in self.project.scenes}
        self.assertEqual(names, {"main", "done", "other"})

    def test_characters_functions_variables(self):
        self.assertEqual([c.name for c in self.project.characters], ["akari"])
        self.assertEqual([f.name for f in self.project.functions], ["greet"])
        self.assertIn("visited", [v.name for v in self.project.variables])

    def test_say_lines(self):
        lines = list(self.project.lines())
        self.assertEqual(len(lines), 5)
        speakers = {l.speaker for l in lines}
        self.assertEqual(speakers, {"akari", "narrator"})
        texts = [l.text or "" for l in lines]
        self.assertTrue(any("こんにちは" in t for t in texts))
        # alpha オプションが SayLine.options に見える
        alpha_line = next(l for l in lines if "世界" in (l.text or ""))
        self.assertIn("alpha", alpha_line.options)

    def test_search_and_find_variable(self):
        says = self.project.search("say")
        self.assertEqual(len(says), 5)
        var = self.project.find_variable("visited")
        self.assertIsNotNone(var)
        self.assertTrue(var.references)


class TestApply(NovelkitTestBase):
    def test_insert_say_dry_run_then_real(self):
        op = {"op": "insert_say", "scene": "main", "speaker": "narrator",
              "text": "テスト挿入", "at": "end"}
        preview = self.project.apply([op], dry_run=True)
        self.assertTrue(preview.get("ok"))
        self.assertNotIn("テスト挿入", self.main_source())

        result = self.project.apply([op])
        self.assertTrue(result.get("ok"), result)
        self.assertIn("テスト挿入", self.main_source())
        self.assertEqual(len(list(self.project.lines())), 6)

    def test_delete_say(self):
        result = self.project.apply(
            [{"op": "delete_say", "contains": "ナレーション"}])
        self.assertTrue(result.get("ok"), result)
        self.assertNotIn("ナレーションです", self.main_source())
        self.assertEqual(len(list(self.project.lines())), 4)

    def test_replace_text(self):
        result = self.project.apply([{
            "op": "replace_text", "kind": "say",
            "find": "こんにちは", "replace": "こんばんは",
        }])
        self.assertTrue(result.get("ok"), result)
        self.assertIn("こんばんは", self.main_source())
        self.assertNotIn("こんにちは", self.main_source())

    def test_rename_variable(self):
        result = self.project.apply([{
            "op": "rename", "kind": "variable",
            "name": "visited", "to": "seen",
        }])
        self.assertTrue(result.get("ok"), result)
        src = self.main_source()
        self.assertIn("seen", src)
        self.assertNotIn("visited", src)
        self.assertIsNotNone(self.project.find_variable("seen"))

    def test_set_goto(self):
        result = self.project.apply([{
            "op": "set_goto", "scene": "main", "from": "done", "to": "other",
        }])
        self.assertTrue(result.get("ok"), result)
        self.assertIn("goto other", self.main_source())

    def test_invalid_op_rejected(self):
        result = self.project.apply([{
            "op": "insert_say", "scene": "nonexistent",
            "speaker": "narrator", "text": "x", "at": "end",
        }])
        self.assertFalse(result.get("ok"))
        self.assertNotIn("nonexistent", self.main_source())


class TestStaleReload(NovelkitTestBase):
    def test_is_stale_and_reload(self):
        self.assertFalse(self.project.is_stale())
        path = self.dir / "main.tds"
        path.write_text(self.main_source() + "\n# external edit\n", encoding="utf-8")
        self.assertTrue(self.project.is_stale())
        fresh = self.project.reload()
        self.assertFalse(fresh.is_stale())
        self.assertEqual(len(fresh.files), 1)


if __name__ == "__main__":
    unittest.main()
