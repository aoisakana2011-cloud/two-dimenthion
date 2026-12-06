# .tds 文法とエディタ作法

この文書は Parser、Checker、Browser/Native Player、IDE の現在仕様に合わせたガイドです。

## プロジェクト

推奨構成:

~~~text
Project/
  setting.txt
  senario/main.tds
  asset/{bg,char,bgm,se,voice,video,image}/
  .novel/
~~~

setting.txt:

~~~text
scenario_dir = senario
asset_dir = asset
start_file = main.tds
title = My Novel
~~~

パスはプロジェクトルートからの相対パスです。絶対パス、.. による脱出、プロジェクト外のリンク参照は使えません。シナリオ拡張子は .tds のみです。

### ファイルの置き方

作品の正本は、エディター本体とは別の作品フォルダーに置きます。標準構成は次のとおりです。`scenario_dir` と `asset_dir` は変更できますが、設定値と実際のフォルダー名を一致させてください。

~~~text
Project/
  setting.txt                 # 作品ルートの設定。必須
  senario/                    # scenario_dir。シナリオ本体
    main.tds                  # start_file。最初にパッケージする入口
    common.tds                # include対象
    chapter/
      first.tds
  asset/                      # asset_dir。素材の実体
    bg/                       # 背景画像
    char/                     # 立ち絵
    image/                    # 一般画像
    bgm/                      # BGM
    se/                       # 効果音
    voice/                    # ボイス
    video/                    # 動画
  .novel/                     # エディターが生成する管理領域
    variables.json            # 変数テーブルと解析結果
    assets.json               # 素材索引
    *.schema.json             # メタデータの形式
    build/                    # パッケージ出力
~~~

`Edit/`、`src/`、`dist/`、`native/` はエディター/コンパイラ側のファイルであり、作品フォルダーへコピーして編集しません。`.novel/` は手編集の正本ではなく生成物です。作品を移動・配布するときは、`setting.txt`、シナリオ、素材を保持し、`.novel/build` は再生成できます。

配置と基準ディレクトリは次のように分かれます。

| 対象 | DSLでの指定例 | 実ファイルの基準 |
|---|---|---|
| Declaration module | `include common.tds` | `scenario_dir` |
| Standard module | `include std*` または `include std/math.tds` | エディター同梱の標準ライブラリ |
| 外部goto | `goto "chapter/first.tds"` | `scenario_dir` |
| 素材 | `"asset/bg/classroom.png"` | 作品ルートの `asset_dir`。`asset/` を付ける表記を推奨 |
| 開始ファイル | `start_file = main.tds` | 作品ルートの `scenario_dir` |

標準ライブラリは `include std*` または `include std *` でまとめて読み込めます。一括指定の行で右クリックして「include先を開く」を選ぶと、開くモジュールを一覧から選択できます。個別に使う場合は `include std/math.tds` のように指定します。引用符と `as` は省略でき、`as` を省略するとファイル名を使って `math.sin(...)` のように呼び出します。名前を変える場合は `include std/math.tds as numeric` と書きます。`std/` は同梱ライブラリ専用のパスで、作品内に同じパスのファイルがあっても同梱ライブラリが読み込まれます。

作品内のファイルを読む `include` と外部ファイルへの `goto` は、設定の `scenario_dir` を基準に指定します。`goto next_scene` のように名前だけを書く場合は、同じファイル内のsceneへ移動します。外部ファイルのパスには空白、空のパス要素、`.`、`..`、Windows予約名を使わないでください。

素材は `asset/` から始まる作品ルート相対パスで指定し、実体は `asset_dir` 配下に配置します。`assets/`、絶対パス、空のディレクトリ要素、`.`、`..`、末尾が空白・ドットの名前、Windows予約名、種別に合わない拡張子は診断対象です。

## 基本規則

- コマンドは原則1行1つ。
- ブロックは { } で囲み、インデントは半角スペース2個。
- セミコロンは使わない。
- # または // から行末までがコメント。
- 文字列は `"..."`。使用できる主なエスケープは `\\`（バックスラッシュ）、`\"`（引用符）、`\n`（改行）です。
- 識別子は [A-Za-z_][A-Za-z0-9_]*。
- 予約語は識別子に使えない。
- 整数は符号付き64-bit。
- say "本文" は say narrator "本文" の短縮形。

## トップレベル

推奨順序は include、asset/character/struct、global変数、fn、scene です。

~~~tds
include "functions.tds" as funcs
asset bg classroom = "asset/bg/classroom.png"
global int score = 0

fn add(a: int) -> int {
  return a + 1
}

fn next_score() -> int {
  return funcs.add(1)
}

scene main {
  say narrator "開始"
}
~~~

include は `include functions.tds` のように指定します。引用符と `as` は省略でき、`as` を省略するとファイル名で `functions.add(1)` のように呼び出します。`include functions.tds as funcs` とすれば `funcs.add(1)` で呼び出せます。拡張子省略時は .tds が補われ、循環includeは禁止です。include先は declaration module であり、scene宣言や実行命令は置けません。シナリオファイルへの移動には `goto "chapter/next.tds"` を使います。

`std/` は同梱標準ライブラリの予約パスです。`include "std/math.tds" as math`、`include "std/motion/walk.tds" as walk`、`include "std/text.tds" as strings`、`include "std/collections.tds" as collections` のように読み込み、別名経由で関数を呼び出します。関数一覧と引数の意味は [標準ライブラリガイド](../std/README.md) を参照してください。

## セリフとナレーション内の注記

通常のTDSの `say` 本文に、[青空文庫の注記書式](https://www.aozora.gr.jp/annotation/)を直接書けます。専用の原稿ファイルや編集モードは不要です。

~~~tds
say narrator "青空《あおぞら》を見上げた。"
say hero "｜春の空《はるのそら》が好き。"
say hero "大切［＃「大切」に傍点］な話だよ。"
say narrator "［＃太字］強い言葉［＃太字終わり］が響いた。"
say hero "波線［＃「波線」に波線］と大きい［＃「大きい」は２段階大きな文字］。"
~~~

ルビの親文字に複数の文字種が混ざる場合は `｜親文字《よみ》` と書きます。傍点・傍線・太字・斜体・文字サイズは、対象語句の後に注記する形式と、開始／終了で囲む形式に対応します。注記は `say` の1回ごとに完結させてください。変数展開後の本文に適用され、Browser／Nativeの文字送りと履歴にも反映されます。ルビの読みや注記記号自体は文字送りの字数に含めません。

セリフとナレーションは設定の文字速度に合わせて順番に表示されます。文字速度は `0` が低速（1文字60ms）、`1` が高速（1文字12ms）です。表示中のクリック・Enter・Spaceは全文表示になり、次の操作で次のセリフへ進みます。スキップ中は即時表示し、オート再生の待ち時間は全文表示後に始まります。

### ゲーム画面のフォント

「画面・会話UI」の「画面」で作品の標準フォントを選びます。「本文」「話者名」「選択肢」のフォント欄では個別の書体を指定でき、「標準」を選ぶと作品の設定を継承します。しっぽり明朝、ZEN角ゴシック New、ZEN丸ゴシック、クレー One、BIZ UDゴシック、解星デコールの6書体を同梱しています。新規作品の標準はしっぽり明朝です。

保存先は Player UI Theme の `font`、`dialog.message.font`、`dialog.nameplate.text.font`、`choices.text.font` です。編集プレビュー・Browser・Nativeで同じフォントファイルを使用します。パッケージには使用する書体とライセンスだけを同梱するため、実行先でのフォントインストールや外部通信は不要です。Player側で明朝・ゴシックへの変更を選んだ場合は、その設定を優先します。

対応する文字装飾は、傍点9種と左側指定、傍線5種と左側指定、太字、斜体、上付き／下付き小文字、行右／行左小書き、文字サイズ、罫囲み、横組み／縦中横です。横書きの会話欄では、左側指定は本文の下側に表示します。文字サイズは1・2・3段階以上の表示倍率を使います。

書籍の改ページ・字下げ・見出し・挿絵・外字変換などは、この会話欄の文字装飾の対象外です。未対応の注記や成立しない注記は、本文から削除せず、そのまま表示します。通常の `〔括弧〕` も保持します。HTMLを本文に書いてもタグとしては実行されません。

## 素材

~~~tds
asset bg classroom = "asset/bg/classroom.png"
asset char hero_asset = "asset/char/hero.png"
asset image logo = "asset/image/logo.png"
asset bgm morning = "asset/bgm/morning.ogg"
asset se door = "asset/se/door.wav"
asset voice greeting = "asset/voice/greeting.ogg"
asset video opening = "asset/video/opening.mp4"
~~~

種別は bg、char、image、bgm、se、voice、video。画像は png/jpg/jpeg/webp/gif、音声は wav/ogg/mp3/flac、動画は mp4/webm を使います。

Browser は GIF の再生をブラウザーに任せます。Native は GIF の各フレームを更新し、埋め込みのループ回数を尊重します。ループ指定がない GIF は一度だけ再生され、0 回指定は無限、正数は初回の後に指定回数だけ繰り返します。

## キャラクター

~~~tds
character hero {
  name = "主人公"
  affection = 0
  route = "common"
  pose normal = "asset/char/hero/normal.png"
  pose smile = "asset/char/hero/smile.png" y_offset = -20
}
~~~

name は表示名です。その他のフィールドは `int`、`float`、`str`、`bool` の初期値、pose は立ち絵宣言です。

`pose` 宣言の画像パスの後ろに `y_offset = -20` のように書くと、その画像だけの基本Y位置を整数pxで設定できます。指定できる範囲は `-1000000`〜`1000000` です。正の値は下、負の値は上で、省略時は0です。`show` の `y+` / `y-` 指定はこの画像設定に加算されます。

## 型と変数

~~~tds
int score = 0
str route = "common"
const int max_score = 100
global int shared_score = 0
global const str title = "Novel"
~~~

変数の基本型は `int`、`float`、`str`、`bool`。複合型に `dict[T]`、`list[T]`（`T` は基本型）、宣言済みstructを使えます。`none` は関数の戻り値型専用です。変数は初期値必須で、constは変更不可です。`int` と `float` の間に暗黙変換はありません。main.tds のトップレベル変数は暗黙に共有され、それ以外のファイルから共有するには global を付けます。

~~~tds
dict[int] status = { "hp": 100, "affection": 0 }
dict[float] offsets = { "x": 0.0, "y": 0.0 }
bool route_open = false
list[str] names = ["綾瀬", "美緒"]
list[int] scores = [2, 4, 6]
for score in scores { say narrator "{score}" }
set scores = list.append(scores, 8)
list[str] fragments = text.split("a,,b", ",")
str normalized = text.normalize_space("  雨　 の  日  ")
set status["hp"] = status["hp"] - 10
unset status["affection"]

if score >= 10 and route == "common" {
  say narrator "条件成立"
}
~~~

演算子は not、単項+/-、*/%、+-、比較、and、or の順に強く結合します。floatでは `+`、`-`、`*`、`/` と数値比較を同じ型同士で使えます。`%` はint同士のみです。`true` / `false` はboolリテラルで、`null` はありません。listは同じ基本型の要素だけを保持し、添字は0始まり、`for item in list { ... }` で順に走査します。`text.split` は空要素も保持し、`text.normalize_space` は連続する対応空白をASCIIスペース1つにします。

## struct

~~~tds
struct Player {
  name: str
  coins: int
}

Player player = { "name": "ユイ", "coins": 0 }
set player.coins = player.coins + 1
say narrator "{player.name}: {player.coins}"
~~~

フィールド型は `int`、`float`、`str`、`bool`。structの入れ子、動的フィールド追加、フィールドのunsetはできません。

## 関数

~~~tds
fn add_score(amount: int) -> int {
  return score + amount
}

fn announce() -> none {
  say narrator "開始"
  return
}

set score = add_score(5)
announce()
~~~

引数と戻り値の型を明示し、再帰は使いません。

## 制御構文

~~~tds
if score >= 10 {
  say narrator "成功"
} elif score > 0 {
  say narrator "途中"
} else {
  say narrator "最初から"
}

for index from 0 to 3 step 1 {
  say narrator "{index}"
}

while score < 5 {
  set score = score + 1
}

choice "どうする？" {
  "進む" { goto next_scene }
  "待つ" { wait 500 }
}
~~~

choice はプロンプトを省略して choice { ... } とも書けます。for は from/to/step、whileは条件式を使います。過大なループや停止しない可能性のあるループは診断対象です。

~~~tds
goto "chapter/chapter2.tds"
return
return score
~~~

外部 `goto` のパスは必ず引用符で囲みます。パスは `/` に正規化され、シナリオフォルダー内に限定されます。Windows区切りを使う場合は文字列内で `\\` とエスケープしますが、`/` を推奨します。

Buildでは、到達可能なsceneの末尾へ進む経路をエラーにします。`if`・`choice`の各分岐で`goto`を指定していれば、最後の行に別の`goto`は不要です。`screen title`は画面を閉じると後続へ戻るため、その後にも遷移が必要です。ゲームオーバーやエンディングでは、タイトルを表示するsceneへ`goto`で戻せます。

## 演出コマンド

背景・BGM:

~~~tds
bg classroom
bgm morning
bgm morning
clear bg
clear bgm
~~~

立ち絵・画像:

~~~tds
show hero.normal center
show hero.smile left fade 250
show hero.smile left y+50
show hero.smile right x-10 y+40 fade 300
move character hero by x+5 y+5 over 300
move bg by x-8 y+4 over 500
show hero.sad far_right
hide hero
hide hero fade 250
show image logo right
clear image logo
~~~

位置は far_left、left、center、right、far_right。同じslotへのshowは置き換えです。`x+30` / `x-20` は基準位置から左右へ、`y+50` / `y-10` は上下へpx単位でずらします（x+は右、y+は下）。x/yは各1回、±1,000,000 pxまで指定でき、`fade <ms>` と併用できます。

表示中の立ち絵や設定済み背景は `move character hero by x+5 y+5 over 300` / `move bg by x-8 y+4 over 500` のように、現在位置からpx単位で移動できます。`over <ms>` を付けるとその時間をかけて動き、完了してから次の命令に進みます。時間を省略すると即時移動です。x/yはそれぞれ1回までで、累積位置は±1,000,000 px以内です。

音声・動画:

~~~tds
play se door
play voice greeting
play voice greeting blocking
play voice greeting async
play video opening
play video opening async
play bgm morning
~~~

voice は blocking なら完了待ち、async または省略時は進行を止めません。動画は省略時blockingで完了まで物語の進行と入力を止めます。動画と物語を並行させる場合だけ `async` を明記します。

待機・効果:

~~~tds
wait 500
effect fade black 300
effect fade white 300
~~~

時間はミリ秒の非負整数。effectの色はblackまたはwhiteです。

背景切替・カメラ・会話欄:

~~~tds
bg classroom fade 500
bg classroom crossfade 500
bg classroom wipe-left 500
play video rain async opacity 0.5
camera zoom 1.25 at 640 360 over 700
camera reset over 400
dialog visible false
dialog visible true
~~~

### timed visual commandの同時実行

`parallel { ... }`を使うと、複数のtimed visual commandを同時に開始できます。blockは最も長いanimationが終わった後に完了し、次のscript commandへ進みます。対応commandはtimed `bg` transition、characterの`show`/`hide` fade、`move`、timed `camera` change、`effect fade`です。1つのblock内で同じtargetの同じpropertyを複数回animationしないでください。

~~~tds
parallel {
  bg classroom crossfade 600
  show sister.normal left fade 400
  camera zoom 1.08 at 640 360 over 600
}
say sister "場面が同時に切り替わりました。"
~~~

blockに含められるのはvisual commandだけです。dialogue、choice、wait、assignment、control flowはblockの外に置きます。BrowserとNativeは同じタイミングで開始し、すべてのanimationを待ってから次へ進みます。1つのblockで表示するcharacterはそれぞれ別のcharacter、別のslotにしてください。slotにはcharacterを1体だけ配置できるため、同じslotを使う表示はCheckerが拒否します。

### Render layer

Playerには8つのrender categoryがあり、既定値はbackground `0`、video `1`、character `2`、image `3`、bottom fog `4`、dialogue/choice `5`、player controls `6`、menu/overlay `7`です。UI Settings IDEのLayers pageで既定値を変更し、player UI themeと一緒に保存できます。scriptの実行中にcategoryを指定することもできます。

~~~tds
layer dialogue 5.2
layer menu 7.1
~~~

表示要素に`--layer <number>`を指定すると、categoryの既定値を上書きできます。`bg`、`show <character>.<pose>`、`show image`、`play video`で使えます。

~~~tds
bg classroom --layer 0.3
show sister.normal center --layer 2.2
show image sparkle center --layer 3.5
play video rain async --layer 1.4
~~~

Layer numbers range from `0` through `7.999`, with at most three decimal places. Statically known values are checked during compilation; expressions whose values depend on runtime state are checked when the command executes. Higher values draw in front of lower values. Items with the same value keep their existing insertion order. `--only` can follow `--layer` when both options are used.

背景切替は `fade` / `crossfade` / `wipe-left` / `wipe-right` / `wipe-up` / `wipe-down` を指定できます。遷移中も次の命令へ進まず、時間はミリ秒です。動画の `opacity` は 0.0〜1.0。動画は背景より上、キャラクターより下に描画され、`async` と組み合わせると背後で物語を進行できます。`camera zoom` の焦点座標はゲーム画面（標準1280×720）のpxで、ズームは背景・動画・キャラクター・画像に適用され、会話欄とメニューUIは画面位置に残ります。`dialog visible` は会話欄と選択肢を一時的に隠し、再表示します。背景揺れなどの反復演出は専用命令を増やさず、`move` と `std/motion/effects.tds` の計算関数を組み合わせて表現します。

背景を拡大して左右の端からスライドする演出:

~~~tds
bg classroom pan-left 3000 zoom 1.2
bg classroom pan-right 3000 zoom 1.2
~~~

`pan-left` は画像を左へ、`pan-right` は右へ動かします。時間はms、拡大率はcoverサイズに対する倍率で、1より大きく8以下のfloatです。背景だけが動き、キャラクター・会話欄は動きません。終了まで待ち、終了位置と倍率を保持します。`parallel` 内でも使えます。通常の `bg classroom` で倍率と位置を戻せます。

## 変数テーブル

`staticVariables` の `type` は `int` / `float` / `str`。`float` の `value`、`min`、`max`、`possibleValues` には有限の小数を指定できます。`min` / `max` は `int` と `float` に指定でき、`str` では使えません。整数は64-bitの正確な値を保つため、安全な整数範囲を超える値は文字列で指定してください。`int` と `float` の演算には暗黙変換がないため `float(i)` を使います。

.novel/variables.json:

~~~json
{
  "staticVariables": [
    {
      "name": "score",
      "type": "int",
      "value": "0",
      "min": "0",
      "max": "100",
      "possibleValues": ["0", "50", "100"]
    },
    {
      "name": "route",
      "type": "str",
      "value": "common",
      "possibleValues": ["common", "heroine", "bad"]
    }
  ]
}
~~~

typeはint/float/str。intは符号付き64-bit、floatは有限値です。min/maxはintまたはfloatに指定でき、strでは使えません。possibleValuesは空配列・重複不可。constant: true は変更不可。valueは制約を満たす必要があります。これらの制約はIDE、プロジェクトコンパイラ、Browser、Nativeで共有されます。

## IDEのお作法

- Ctrl+Sで保存。
- Ctrl+Z/Ctrl+YでUndo/Redo。
- Ctrl+Shift+Fで現在シーンを整形。
- 編集メニューの全シーン整形で全ファイルを整形・保存。
- Tab/Shift+Tabで選択範囲のインデントを変更。
- Enterでscene、if、choice、function等のブロック入力を補助。
- 保存、コンパイル、ページ離脱時に正規化されたソースを使用。
- 外部変更後に古い内容を保存すると競合として拒否。

整形規則は2スペース、演算子周辺の空白、括弧・カンマ・コロンの空白、else/elifの結合、CRLF/CR/Unicode改行/BOMの正規化です。文字列・コメント内の記号や辞書リテラルは保護され、何度整形しても結果は変わりません。IDEとCLIは同じ共有Lexer/CST formatterを使います。

検証の順番は、字句・構文解析、型チェック、変数/制御フロー解析、素材/シーン/プロジェクト検証です。赤い診断を先に直し、警告も意図した演出か確認します。

推奨作業順は、setting確認 → asset/character宣言 → 変数テーブル → scene/goto骨格 → 台詞/choice → 演出 → 整形/診断 → コンパイル → Browser → Native です。

## よくあるミス

~~~tds
# 未宣言asset
bg unknown_background

# 立ち絵はposeと位置が必要
show hero.normal center

# 同じslotを意図せず上書き
show hero.normal left
show heroine.normal right

# 時間は非負
wait 100

# 話者は narrator または宣言済みcharacter
say narrator "本文"
say hero "本文"
~~~
