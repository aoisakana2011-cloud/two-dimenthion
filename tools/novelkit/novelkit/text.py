"""Text utilities for TDS say strings (ruby / emphasis markup)."""

from __future__ import annotations

import re

# 漢字《かんじ》 -> 漢字 / ｜text《よみ》 -> text / ［＃...］ マーカー除去
_RUBY_RE = re.compile(r"《[^》]*》")
_RUBY_START_RE = re.compile(r"｜")
_EMPHASIS_RE = re.compile(r"［＃[^］]*］")


def plain_text(s: str) -> str:
    """ルビ・傍点・太字などの注記マークアップを除いた表示文字列を返す。

    - 漢字《かんじ》 -> 漢字
    - ｜親文字《よみ》 -> 親文字
    - ［＃...］ -> 除去（太字・傍点マーカー）
    """
    t = _RUBY_RE.sub("", s)
    t = _RUBY_START_RE.sub("", t)
    t = _EMPHASIS_RE.sub("", t)
    return t


def char_count(s: str) -> int:
    """plain_text 後の文字数。"""
    return len(plain_text(s))


def reading_seconds(s: str, chars_per_sec: float = 5.0) -> float:
    """想定読み上げ時間（秒）。chars_per_sec はデフォルト 5.0。"""
    if chars_per_sec <= 0:
        raise ValueError("chars_per_sec must be positive")
    return char_count(s) / chars_per_sec
