# TDS ターミナル用クイックリファレンス

統合ターミナル（`Ctrl+\``）から使う `.tds` 構文と `novelkit` コマンドの一覧。詳細は [syntax-reference.md](syntax-reference.md)（言語契約）と [novelkit-api.md](novelkit-api.md)（Python API）を参照。

## 1. プロジェクト構成

```text
project/
  setting/setting.txt      # scenario_dir / asset_dir / start_file
  senario/ (or scenario/)  # .tds シナリオファイル
  assets/                  # 画像・音声など
```

- シナリオは `scene <name> { ... }` ブロック。ファイル間移動は `goto "path/file.tds"`（引用符必須）
- `include common.tds [as alias]` で関数・宣言を共有。`include std*` で標準ライブラリ一括
- 予約語・識別子は ASCII のみ（`[A-Za-z_][A-Za-z0-9_]*`）、日本語は文字列内のみ
- 文は1行1つ。コメントは `#` または `//`。ブロックは `{ }`（インデント無意味）
- 文字列は `"..."` のみ。エスケープは `\\` `\"` `\n`。式中の改行は辞書リテラル等に限る

## 2. 宣言

```tds
asset bg room = "bg/room.png"
asset bgm theme = "audio/theme.ogg" volume 0.7      # volume は bgm/se/voice のみ

character hero {
  name = "主人公"
  pose normal = "char/hero.png" y_offset = -8
}

struct Status {            # フィールドは int/float/str/bool のみ
  hp: int
  label: str
}

global int chapter = 1     # global / const も可
const float speed = 1.25
fn greet(who: str) -> str { return "こんにちは、" + who }
scene opening { ... }
```

- 変数宣言: `int x = 1` / `float` / `str` / `bool` / `list[int] xs = []` / `dict[str] d = {}` / `Status s = {"hp": 0}`
- `const` は再代入不可。`none` は関数戻り値専用
- struct は定義前でも参照可。include 先の名前はプロジェクト解析で解決

## 3. 文 (statement)

```ebnf
set x = 式 | unset x[添字].field | if 式 {} [elif 式 {}] [else {}]
for x in 式 {} | for i from a to b [step s] {} | while 式 {} | parallel {}
choice [式] { 式 {} 式 {} ... } | return [式] | goto Scene | goto "file.tds"
say [話者] 式 [opt 式 ...] | 関数呼出 | エンジンコマンド
```

- `assignable`: `name`、`name[式]`、`name.field`、`name[式].field` の組合せ
- `choice` の各肢は `式 { 文... }`。ラベルは str 式
- `for x in list` はスナップショット反復。`step` 省略時は 1
- `parallel {}` は timed visual command を同時開始（対応: bg遷移/show・hide fade/move/camera/effect fade）

## 4. 式

```ebnf
or > and > not(単項) > 比較(== != > >= < <=) > + - > * / % > 単項+/- > postfix > primary
postfix: 式[添字] / 式.field    primary: 数値 "文字列" true false 名前 呼出 (式) [list] {dict}
```

- 同一優先度は左結合。`and`/`or` は短絡評価
- 文字列連結は `+` のみ。`==` 等の比較は bool
- 補間: `"{name}"` `{hero.hp}` `{score()}`。`{{` `}}` はリテラル波括弧
- list/dict リテラル: `[1, 2]`、`{"key": 式}`（dict キーは文字列のみ）
- builtin: `str()` `int()` `float()`、`list.*`（length/append/contains/remove_all）、`text.*`（trim/normalize_space/split/replace/join）、`runtime.state.*`
- 標準ライブラリ: `include std*` → `math.sin()` `math.cos()` `text.*` `collections.*` `walk.character()` `effects.*`

## 5. say（セリフ・ナレーション）

```tds
say "本文"                        # narrator 省略形
say hero "本文"                   # character 話者
say "表示名" "本文"               # 引用符付き話者（未定義OK、例 "？？？"）
say narrator 式                   # str 式の本文
say akari "小声で……" alpha 0.5   # オプション: opacity/size/alpha/color
```

- オプションは `名前 式` ペアで複数可、同名重複はエラー
  - `opacity`/`alpha`: float 0.0..1.0、`size`: 正の float、`color`: str（CSS色）
  - その台詞だけに適用、次の台詞で戻る
- 本文中の青空文庫注記: `漢字《かんじ》`、`｜親文字《よみ》`、`［＃太字］...［＃太字終わり］`、`［＃「..」に傍点］`
- 話者 `none` も指定可（話者なし表示）

## 6. エンジンコマンド

時間引数は int ミリ秒。`--only`/`--layer` は表示系のみ。

| コマンド | 形式 |
|---|---|
| `screen title` | 開始画面を表示し Start 待ち（top-level/scene/fn 内可） |
| `bg` | `bg <id> [fade|crossfade|wipe-* <ms>] [--only]` / `bg <id> pan-left|pan-right <ms> zoom <float> [--only]` |
| `bgm` | `bgm <id>` |
| `show` | `show <char>.<pose> <far_left|left|center|right|far_right> [fade <ms>] [--only]` / `show image <id> <pos> [--only]` |
| `hide` | `hide <char> [fade <ms>]` |
| `clear` | `clear bg|bgm|image [image-id]` |
| `move` | `move character <id> by x+5 y-3 [over <ms>]` / `move bg by ...`（`x+ <式>` も可、±100万px、軸1回） |
| `play` | `play se|voice|video|bgm <id> [volume f] [opacity f(video)] [crossfade ms(bgm)] [character c(voice)] [blocking|async(voice/video)] [--only|--layer n(video)]` |
| `volume` | `volume bgm|se|voice <float 0.0..1.0>` |
| `wait` | `wait <int ms>` |
| `camera` | `camera zoom <float 0.1..8> at <x:int> <y:int> [over <ms>]` / `camera reset [over <ms>]` |
| `layer` | `layer background|video|character|image|fog|dialogue|controls|menu <0..7.999>` |
| `effect` | `effect fade black|white [<ms>]` |
| `dialog` | `dialog opacity <float>` / `dialog visible <bool>` |

- `char`/`at`/`image`/`se` は独立コマンドではない（asset kind としてのみ）
- `play` の blocking/async は voice/video のみ・排他。BGM/SE には不可

## 7. novelkit（ターミナルからの解析・編集）

`python -m novelkit` でプロジェクトを操作。作業ディレクトリはプロジェクトルート。

```powershell
# 構文・診断
python -m novelkit info .
python -m novelkit check .
python -m novelkit schema Scene --json        # モデル一覧は引数なし

# ワンライナー解析（project オブジェクトが注入される）
python -m novelkit query "sum(1 for s in project.scenes for l in s.lines if l.speaker=='akari')" .
python -m novelkit eval "print(project.scenes[0].name)" .
python -m novelkit run analysis.py .          # .py を実行
python -m novelkit shell .                    # REPL

# 編集（検証付き・アトミック）
python -m novelkit apply ops.json . --dry-run
python -m novelkit watch . --interval 2       # 変更時に自動 reload
```

### Python API 例

```python
for scene in project.scenes:
    akari = sum(1 for line in scene.lines if line.speaker == "akari")
    print(scene.name, akari)

project.find_variable("chapter")
project.search("ズンドコ")
project.rename("kind", "old", "new")
project.insert_say(scene="main", speaker="narrator", text="挿入", at="before_goto")
project.delete_say(contains="消したい")
project.set_goto(scene="main", to="next")
project.replace_say_text("古い文", "新しい文", whole=True)
project.apply([{"op": "replace_lines", ...}])
project.is_stale(); project.reload()
```

- 書き込み系は `replace_lines`/`replace_text`/`insert_say`/`delete_say`/`set_goto`/`rename`
- `rename` は include グラフ・スコープ・シャドウイングを考慮（scene=ファイル内、function/variable=可視範囲）
- MCP サーバー: `python -m novelkit mcp`（LLM クライアントから project を操作）

## 8. 日本語校正（エディタ診断）

- say 本文を Sudachi（未知語・誤用・表記揺れ・文法）と textlint（preset-japanese）で検査
- 診断コード: `japanese-unknown`/`misuse`/`notation`/`grammar`/`dupes`/`halfwidth`/`punct`/`style`/`japanese-textlint`/`japanese-reading`
- 問題の単語に波線、クリックで同一 say 文の関連単語を強調
- 辞書への登録: `setting/japanese-words.txt`
- 文体混在（です・ます/常体）は `のだ`/`んだ` 系を中立として除外、文末は `。` 区切り

## 9. よくある拒否

- 型なし宣言 `let x =`、初期値なし宣言、`none` 型変数
- `dict[dict[int]]` 等の複合要素型、struct 内 struct フィールド
- 非引用の外部 goto、絶対パス、`.`/`..` を含むパス
- ブロック内のトップレベル宣言（asset/character/struct/fn/scene/include）
- 未知のエスケープ、単引用符、複数行文字列、`;` 区切り
