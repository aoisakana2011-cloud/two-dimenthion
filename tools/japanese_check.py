#!/usr/bin/env python3
"""Sudachi-based Japanese text analysis for the Novel Script editor.

Reads {"texts": [{"key": str, "text": str}]} from stdin and writes
{"results": {key: {...}}} to stdout. Char offsets are in Unicode code points.
"""
import json
import re
import sys
import unicodedata

import sudachipy
from sudachipy import Dictionary

_dictionary = Dictionary(dict="full")
_tokenizer = _dictionary.tokenizer()
_mode = sudachipy.SplitMode.C

_KANJI = re.compile(r"[一-鿿々〆ヵヶ]")
_HAN_KATA = re.compile(r"[ｦ-ﾟ]")
_PUNCT_RUN = re.compile(r"([。、．！？!?])\1+")
_NUMERAL = re.compile(r"^[0-9０-９一二三四五六七八九十百千万億兆]+$")

# 一段動詞の可能形の誤用（見れる等）は textlint no-dropping-the-ra が検出する。
# 漢字表記の表記ゆれ候補（ひらがな表記への統一を促す）。
_NOTATION = {
    "取り敢えず": "とりあえず", "或る": "ある", "殆ど": "ほとんど",
    "尤も": "もっとも", "予め": "あらかじめ", "概ね": "おおむね",
    "全て": "すべて", "此の": "この", "其の": "その", "如何にも": "いかにも",
    "何時も": "いつも", "勿論": "もちろん", "一寸": "ちょっと",
    "丁度": "ちょうど", "様々": "さまざま", "時々": "ときどき",
    "度々": "たびたび", "稍々": "やや", "互いに": "たがいに",
}
_CONTENT_POS = {"名詞", "動詞", "形容詞", "形容動詞", "副詞", "連体詞", "感動詞", "接続詞"}
# 日本語文字を一切含まないテキスト（ローマ字のみ等）は辞書検査の対象外。
_JAPANESE_CHAR = re.compile(r"[ぁ-んァ-ヶ一-鿿々〆ヵヶｦ-ﾟ。、「」『』！？…‥ー]")
# ローマ字・英数字のみの OOV トークンは辞書に載らないため unknown にしない。
_ASCII_WORD = re.compile(r"^[A-Za-z0-9_]+$")
# 「に」ではなく「で」を取ることが多い動作動詞。
_DE_LOCATION_VERBS = {
    "食べる", "飲む", "遊ぶ", "働く", "勉強する", "練習する", "研究する",
    "買い物する", "読書する", "運動する", "勉強", "仕事", "会議", "授業",
}
_POLITE_ENDINGS = {
    # です・ます調（活用・否定・疑問を含む）
    "です", "ます", "ました", "ません", "でした", "でしょう", "ましょう",
    "ませんでした", "ありません", "ありませんでした",
    "ございます", "ございません", "でございます", "でしょ",
    # 縮約形
    "んです", "のです", "んでした", "のです", "じゃありません",
    # 依頼・命令の丁寧形
    "ください", "下さい", "くださいます", "なさい",
    # 謙譲語・尊敬語の文末
    "します", "しました", "しません", "まいります", "参ります",
    "おります", "いたします", "いらっしゃいます", "おっしゃいます",
    "なさいます",
}
_PUNCT_MARKS = {"。", "！", "？", "!", "?", "…", "‥"}


def _to_hiragana(text):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in text)


def _category(char):
    return unicodedata.category(char)


def _is_word_surface(surface):
    return bool(surface.strip()) and not all(
        _category(c).startswith(("P", "S", "Z")) for c in surface
    )


def _tokens(text):
    result = []
    for m in _tokenizer.tokenize(text, _mode):
        pos = m.part_of_speech()
        result.append({
            "start": m.begin(), "end": m.end(), "surface": m.surface(),
            "pos": pos[0] if pos else "", "pos2": pos[1] if len(pos) > 1 else "",
            "reading": m.reading_form() or "", "oov": bool(m.is_oov()),
            "normalized": m.normalized_form() or "",
        })
    return result


def analyze(text, glossary=None):
    glossary = glossary or {}
    if not _JAPANESE_CHAR.search(text):
        return {
            "unknown": [], "readings": [], "variants": [], "halfwidth": [],
            "punct": [], "tokens": [], "bunsetsu": [], "dupes": [], "misuse": [],
            "notation": [], "grammar": [], "style_mixed": None,
        }
    glossary_spans = []
    for word, reading in glossary.items():
        if not word:
            continue
        position = 0
        while True:
            index = text.find(word, position)
            if index < 0:
                break
            glossary_spans.append((word, reading, index))
            position = index + 1
    tokens = _tokens(text)
    unknown, readings, variants = [], [], []
    dupes, misuse, grammar, notation = [], [], [], []

    # 文節境界: 自立語の直前で区切る。
    bunsetsu = []
    for index, token in enumerate(tokens):
        if index > 0 and token["pos"] in _CONTENT_POS:
            bunsetsu.append(token["start"])

    seen_words = {}
    for token in tokens:
        surface = token["surface"]
        if not _is_word_surface(surface):
            continue
        begin, end = token["start"], token["end"]
        if token["oov"]:
            if not _NUMERAL.match(surface) and not _ASCII_WORD.match(surface):
                center = (begin + end) // 2
                covered = any(start <= center < start + len(word) for word, _, start in glossary_spans)
                if not covered:
                    unknown.append({"start": begin, "end": end, "word": surface})
            continue
        if _KANJI.search(surface) and token["reading"] and token["reading"] != surface:
            readings.append({
                "start": begin, "end": end, "word": surface,
                "reading": _to_hiragana(token["reading"]),
            })
        normalized = token["normalized"]
        if (normalized and normalized != surface and len(normalized) == len(surface)
                and token["pos"] not in {"動詞", "形容詞", "形容動詞"}):
            variants.append({"start": begin, "end": end, "word": surface, "normalized": normalized})
        # 表記ゆれ候補
        if surface in _NOTATION:
            notation.append({"start": begin, "end": end, "word": surface, "suggestion": _NOTATION[surface]})
        # 重複表現: 同じ自立語が極めて近接して繰り返される（吃り・畳語のみ）
        if len(surface) >= 2 and token["pos"] in _CONTENT_POS:
            previous = seen_words.get(surface)
            if previous is not None and 1 <= begin - previous["end"] <= 6:
                dupes.append({"start": begin, "end": end, "word": surface, "gap": begin - previous["end"]})
            seen_words[surface] = token

    # 助詞の取り違え候補（「文中」は 。！？… 等の文末記号で区切る）
    _SENTENCE_END = {"。", "！", "？", "!", "?", "…", "‥"}

    def _next_content(index):
        for j in range(index + 1, min(index + 4, len(tokens))):
            following = tokens[j]
            if following["surface"] in _SENTENCE_END:
                return None
            if following["pos"] != "補助記号":
                return following
        return None

    for index, token in enumerate(tokens):
        if token["pos"] != "助詞":
            continue
        following = _next_content(index)
        # 「を」の直後に助詞が来る（をが・をに 等）
        if token["surface"] == "を" and following and following["pos"] == "助詞":
            grammar.append({
                "start": token["start"], "end": following["end"], "word": "を" + following["surface"],
                "message": f"助詞「を」の後に「{following['surface']}」が来ています（取り違えの可能性）",
            })
        # 場所+「に」+動作動詞 → 「で」の可能性
        if token["surface"] == "に" and index > 0 and following and following["surface"] in _DE_LOCATION_VERBS:
            grammar.append({
                "start": token["start"], "end": token["end"], "word": "に",
                "message": f"助詞「に」+「{following['surface']}」— 場所なら「で」の可能性があります",
            })
        # 「が」の直後に「を」→ 係り受けのねじれ候補
        if token["surface"] == "が" and following and following["surface"] == "を":
            grammar.append({
                "start": token["start"], "end": following["end"], "word": "がを",
                "message": "助詞「が」「を」の並びが不自然です（取り違えの可能性）",
            })

    # 文体混在（です・ます調と常体）
    sentence_ends = [i for i, t in enumerate(tokens) if t["surface"] in _PUNCT_MARKS]
    bounds, previous = [], 0
    for end in sentence_ends:
        bounds.append((previous, end))
        previous = end + 1
    if previous < len(tokens):
        bounds.append((previous, len(tokens) - 1))
    # 文末の終助詞・接続助詞（か・ね・が・けど・のに 等）は文体判定から除く。
    # 「〜のですが……」のように接続助詞で終わる文も述語の文体で判定する。
    _TRAILING_PARTICLES = sorted(
        ["けれども", "けれど", "けど", "ものの", "ながら", "のに",
         "が", "し", "つつ", "か", "ね", "よ", "わ", "な", "さ", "ぞ", "ぜ"],
        key=len, reverse=True)
    # 説明調（のだ・んだ）は丁寧/常体どちらにも寄らない中立として扱う
    _NEUTRAL_ENDINGS = sorted(
        ["なんだ", "なのだ", "のだった", "んだった", "のだ", "んだ"],
        key=len, reverse=True)

    def _sentence_style(tail):
        """tail トークンから (style, marker_span) を返す。
        Sudachi は ません→ませ+ん のように分割するため、トークン結合文字列の
        語尾で判定し、マークは語尾を含むトークン範囲とする。"""
        content = [t for t in tail if t["pos"] != "補助記号"]
        if not content:
            return None, None
        text = "".join(t["surface"] for t in content)
        check = text
        for _ in range(4):
            stripped = check
            for p in _TRAILING_PARTICLES:
                if stripped.endswith(p) and len(stripped) > len(p):
                    stripped = stripped[:-len(p)]
                    break
            if stripped == check:
                break
            check = stripped
        if any(check.endswith(e) for e in _NEUTRAL_ENDINGS):
            return None, None
        best = None
        for e in sorted(_POLITE_ENDINGS, key=len, reverse=True):
            if check.endswith(e):
                best = e
                break
        if best is None:
            last = content[-1]
            return "plain", (last["start"], last["end"])
        s = len(check) - len(best)
        acc, start_tok, end_tok = 0, None, None
        for t in content:
            tend = acc + len(t["surface"])
            if start_tok is None and tend > s:
                start_tok = t
            if tend >= s + len(best):
                end_tok = t
                break
            acc = tend
        start_tok = start_tok or content[-1]
        end_tok = end_tok or content[-1]
        return "polite", (start_tok["start"], end_tok["end"])

    styles = set()
    style_ends = []
    for start, end in bounds:
        if start > end:
            continue
        tail = tokens[max(start, end - 4):end + 1]
        style, span = _sentence_style(tail)
        if style is not None:
            styles.add(style)
        if span is not None:
            style_ends.append({"start": span[0], "end": span[1], "style": style})
    if len(styles) > 1 and len(bounds) > 1:
        style_mixed = {"start": 0, "end": len(text), "word": "文体", "message": "文体が混在しています（です・ます調と常体）"}
    else:
        style_mixed = None

    # 文末の読点・助詞終わりは小説では意図的に使われるため検査しない。

    # 括弧の不対応
    for open_ch, close_ch, name in [("（", "）", "括弧"), ("「", "」", "かぎ括弧"), ("『", "』", "二重かぎ括弧")]:
        opens, closes = text.count(open_ch), text.count(close_ch)
        if opens != closes:
            grammar.append({"start": 0, "end": len(text), "word": name, "message": f"{name}の数が一致しません（{opens}個 / {closes}個）"})

    # 用語集の読みを候補に追加（Sudachiの読みと重ならない範囲のみ）
    for word, reading, start in glossary_spans:
        if not reading:
            continue
        end = start + len(word)
        if any(not (end <= r["start"] or start >= r["end"]) for r in readings):
            continue
        readings.append({"start": start, "end": end, "word": word, "reading": reading})

    halfwidth_matches = list(_HAN_KATA.finditer(text))
    halfwidth = []
    for match in halfwidth_matches:
        if halfwidth and match.start() == halfwidth[-1]["end"]:
            halfwidth[-1]["end"] = match.end()
            halfwidth[-1]["word"] += match.group(0)
        else:
            halfwidth.append({"start": match.start(), "end": match.end(), "word": match.group(0)})
    punct = [
        {"start": m.start(), "end": m.end(), "word": m.group(0)}
        for m in _PUNCT_RUN.finditer(text)
    ]
    return {
        "unknown": unknown, "readings": readings, "variants": variants,
        "halfwidth": halfwidth, "punct": punct,
        "tokens": [{"start": t["start"], "end": t["end"], "word": t["surface"], "pos": t["pos"], "pos2": t["pos2"], "reading": _to_hiragana(t["reading"]) if t["reading"] else ""} for t in tokens],
        "bunsetsu": bunsetsu,
        "dupes": dupes, "misuse": misuse, "notation": notation, "grammar": grammar,
        "style_mixed": style_mixed, "style_ends": style_ends,
    }


def reading_for(text):
    """Return the hiragana reading for text, or None when the dictionary
    cannot provide a complete reading (unknown words, missing readings)."""
    parts = []
    for morpheme in _tokenizer.tokenize(text, _mode):
        surface = morpheme.surface()
        if not surface.strip() or all(
            unicodedata.category(c).startswith(("P", "S", "Z")) for c in surface
        ):
            continue
        if morpheme.is_oov():
            return None
        reading = morpheme.reading_form()
        if not reading:
            return None
        parts.append(reading)
    reading = _to_hiragana("".join(parts))
    return reading or None


def main():
    raw = sys.stdin.buffer.read().decode("utf-8")
    payload = json.loads(raw)
    if "reading" in payload:
        glossary = payload.get("glossary") or {}
        requested = str(payload.get("reading") or "")
        try:
            result = glossary.get(requested) or reading_for(requested)
        except Exception:
            result = None
        sys.stdout.buffer.write(
            json.dumps({"reading": result}, ensure_ascii=False).encode("utf-8")
        )
        return
    texts = payload.get("texts") or []
    glossary = payload.get("glossary") or {}

    results = {}
    for item in texts:
        key = str(item.get("key", ""))
        text = str(item.get("text", ""))
        try:
            results[key] = analyze(text, glossary)
        except Exception as error:  # never break the editor over one text
            results[key] = {"error": str(error)}

    sys.stdout.buffer.write(
        json.dumps({"results": results}, ensure_ascii=False).encode("utf-8")
    )


if __name__ == "__main__":
    main()
