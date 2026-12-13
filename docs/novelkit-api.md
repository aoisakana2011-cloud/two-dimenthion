# novelkit API 仕様

TDS シナリオを Python から分析・編集するための API と CLI の仕様。
実装は `tools/novelkit/`（Python）と `src/cli/tds-dump.ts`（Node）の2層構成。

## 設計原則

- **「TDSとして正しいか」の知識は Node 側だけが持つ。** Python は `.tds` を直接パースしない
- JSON は転送フォーマット、Python オブジェクトが公開 API
- Python は `.tds` を直接書き込まない（編集 API は将来、Node 経由の検証付きトランザクションのみ）
- 追加のみ互換。削除・改名は `novelkit.__version__` の major を上げる

## データフロー

```
.tds files → Node tds-dump (parse + checker) → AST JSON (schema "tds-ast/1")
          → Python novelkit.load() → Project オブジェクト → ユーザーコード
```

## Node 側: tds-dump

```
node dist/cli/tds-dump.js <file-or-dir> [--check] [--pretty]
```

- `.tds` を再帰収集し、各ファイルを `parse()` で AST 化
- struct 名は全ファイル横断で先に収集し `knownStructs` として渡す
- `--check` で `analyzeScript` の診断を同梱（ファイル単位・best effort）
- 出力（stdout、JSON のみ）:

```jsonc
{
  "schema": "tds-ast/1",
  "ok": true,
  "root": "<dir>",
  "files": [
    { "path": "senario/main.tds", "content": "...", "script": { ...AST... } },
    { "path": "bad.tds", "content": "...", "error": { "message": "...", "line": 3, "column": 5 } }
  ],
  "diagnostics": [
    { "severity": "error", "code": "...", "message": "...",
      "file": "senario/main.tds", "line": 12, "column": 3 }
  ]
}
```

- AST ノードは `src/parser/ast.ts` の `kind` とフィールド名（camelCase）をそのまま JSON 化
- `bigint` リテラルのみ `{"$type":"bigint","value":"123"}` で包む
- `say` は `{"kind":"command","name":"say",...}` のまま。「say の解釈」は Python 側
- 全ノードに `line`/`column`/`endLine`/`endColumn`（UTF-16 code unit 基準。Python の str index とはズレるので編集系は行範囲ベースを第一級にする）
- エラーは stderr に `{"ok":false,"error":{"code","message"}}` + 終了コード 1（入力エラーは 2）

## Python 側: novelkit

```python
import novelkit
p = novelkit.load("stories/test")        # ファイル or ディレクトリ
p = novelkit.load("stories/test", check=True)
```

`load()` は内部で `node dist/cli/tds-dump.js` を subprocess 実行して JSON を取得する。
node の探索順: 環境変数 `NOVELKIT_NODE` → PATH の `node`。リポジトリは
`NOVELKIT_REPO` → カレント/指定パスから上方探索（`package.json` + `dist/cli/tds-dump.js`）。

### オブジェクトモデル（全て frozen dataclass = read-only）

```
Project
├─ root: Path
├─ files: list[File]              # path, content, ast(生dict), error|None
├─ scenes: list[Scene]
├─ characters: list[Character]
├─ structs: list[StructDef]       # name, fields: dict[str,str]
├─ functions: list[FunctionDef]   # name, params, return_type, body
├─ assets: list[Asset]            # kind, name, path, volume
├─ variables: list[Variable]      # 全コンテナの宣言（container 属性で区別）
├─ includes: list[Include]        # path, alias, file
├─ diagnostics: list[Diagnostic]
├─ fingerprint: dict              # path → {mtime, size}（is_stale 判定用）
├─ is_stale() -> bool
├─ reload() -> Project
├─ source(path) -> str
├─ lines() -> Iterator[SayLine]   # 全 say を走査順で
├─ find_scene / find_character / find_asset / find_variable / find_function / find_struct
└─ search(kind=..., **filters) -> list

File
├─ path: str                      # root からの相対パス（/ 区切り）
├─ content: str
├─ ast: dict | None
└─ includes: list[Include]

Scene
├─ name, file, line, end_line
├─ statements: list[Statement]    # トップレベルのみ
├─ lines: list[SayLine]           # if/choice/for/while/parallel 内も平坦化
├─ gotos: list[str]               # 外向きジャンプ先
├─ labels: list[JumpSource]       # このシーンへ飛んでくる元
├─ includes: list[Include]        # 同一ファイルの include（mirror）
└─ container: "scene:<name>"

JumpSource = {scene: str, file: str, line: int}

Statement  # kind は実効kind。say コマンドは 'say'、それ以外は AST の kind
├─ kind: 'declare'|'set'|'unset'|'say'|'command'|'if'|'for'|'forEach'|
│        'while'|'choice'|'parallel'|'call'|'return'|'goto'
├─ line, column, end_line, end_column, file
├─ raw: dict                      # AST そのまま（逃げ道）
├─ name: str | None               # command名/宣言名/関数名
├─ speaker / text / text_expr / options / is_narration   # say のみ
├─ target / value                 # set/unset
├─ body / otherwise / else_if / options                   # 制御文の子
└─ container: str                 # "global"|"fn:x"|"scene:y"

SayLine = Statement(kind='say')

Character
├─ name, file, line
├─ properties: dict[str, Any]     # 定数プロパティ（name= 等）
└─ poses: list[Pose]              # name, path, y_offset, line

Variable
├─ name, type: str                # "int"|"list[int]"|"dict[str]"|"StructName" 等
├─ const: bool, is_global: bool
├─ container: str                 # "global"|"fn:x"|"scene:y"
├─ file, line, column
├─ references: list[Reference]    # 静的推定（下記参照）
└─ uses: int                      # len(references)

Reference = {file, line, column, container, access: "read"|"write"}

Asset / StructDef / FunctionDef / Include / Diagnostic
# Diagnostic: severity, code, message, file, line, column
```

### 重要な規約

- `say` の speaker は宣言済みキャラ名とは限らない（例: `"？？？"`, `"宗助"`）。単なる文字列として扱う
- `is_narration` = speaker が `"narrator"` または `"none"`
- `scene.lines` は制御文の内側も実行順に平坦化する
- `project.lines()` は scene / function / トップレベルの全 say を yield。`line.scene` は所属コンテナ名（scene名、`fn:<name>`、`global`）
- `labels` = このシーン名を指す `goto` の発生源一覧（TDS にラベル構文はないため「到達元」として定義）
- `Variable.references` は静的推定。`dict`/`list` 経由・修飾名・動的参照は含まない近似値。文字列補間 `{name}` 内の名前は read として拾う
- `find_*` は最初の一致を返す（`None` 可）。全件は `search(kind=..., name=...)`

### search()

```python
project.search(kind="say", speaker="akari")
project.search(kind="variable", name__contains="affection")
project.search(kind="scene", file="chapter*.tds")
```

- `kind`: `say|scene|character|asset|variable|function|struct|include|diagnostic`（省略不可）
- `field=value`: 完全一致、`field__contains=x`: 部分一致、`file=`: glob
- 未知フィールドはエラー。見つからない場合は空リスト

### novelkit.text

```python
text.plain_text(s)      # ルビ《》・傍点・太字マークアップを除いた表示文字列
text.char_count(s)      # 表示文字数
text.reading_seconds(s, chars_per_sec=5.0)
```

## 編集 API（v2）

Python は `.tds` を直接書かない。編集は ops として Node (`tds-apply`) に渡し、
Node が「全ファイル分の編集をメモリ上で適用 → 変更ファイルを再 parse + analyzeScript
→ エラーがあれば一切書き込まず中止 → 全ファイル書き込み（書き込み失敗時はロールバック）」
を1トランザクションで行う。

### ops 形式

```json
{"ops": [
  {"op": "replace_lines", "file": "senario/main.tds",
   "start_line": 10, "end_line": 12, "text": "scene x {\n  say narrator \"hi\"\n"},
  {"op": "rename", "kind": "variable", "name": "trust", "to": "affection"},
  {"op": "replace_text", "speaker": "？？？", "find": "飲んで", "replace": "飲んでね"},
  {"op": "insert_say", "scene": "ending", "speaker": "girl", "text": "また会おうね",
   "options": {"opacity": 0.8}},
  {"op": "delete_say", "speaker": "kamiya", "contains": "了解"},
  {"op": "set_goto", "scene": "story", "from": "ending", "to": "main"}
]}
```

- `replace_lines`: `start_line`〜`end_line`（両端含む）を `text` で置換。
  `end_line = start_line - 1` で純粋挿入。`text` が末尾改行を持たず EOF でもない場合は自動補完。
- `replace_text`: say 本文の文字列置換。フィルタ: `file`/`scene`/`speaker`/`contains`。
  `find`+`replace` で全出現を置換、`whole:true`+`replace` で本文全体を置換。
  本文が文字列リテラル式の場合のみ対象（式・変数参照は `skipped` 計上）。
  エスケープ・文字列補間 `{expr}` は保持される。結果の `matched`/`skipped` で
  ヒット数を確認できる。
- `insert_say`: say 文をシーンに挿入。`scene` 必須（複数ファイルに同名がある場合は
  `file` で限定）。`speaker` 省略時は narrator。識別子でない話者名は自動で
  引用符付き話者になる。`options` は say オプション（opacity/size/alpha/color）。
  挿入位置: `at` = `start`（シーン先頭）/ `before_goto`（既定: 末尾が goto なら
  その直前、到達可能な位置に入る）/ `end`（閉じ `}` の直前）/ `after_line` で
  行指定も可能。
- `delete_say`: フィルタ（`file`/`scene`/`speaker`/`contains`）に一致する say 文を
  行ごと削除。
- `set_goto`: goto の遷移先を変更。`scene` で対象シーン内に限定、`from` で現在の
  遷移先フィルタ（省略時はスコープ内の全 goto）。`to` は識別子または `"path"`。
- `rename`: `kind` = `variable|scene|function|character|asset|struct|include`。
  `file` で対象ファイル限定、`container` で変数のスコープ限定が可能。
  AST のソース位置に基づく識別子置換（文字列リテラル内部は対象外。
  変数は文字列補間 `{name}` 内も更新する）。

### rename のスコープ解決

- **variable**: 字句スコープで解決。スコープパスは
  `<file>::<scene:name|fn:name|global>` + ブロック階層。
  同名宣言が複数あっても、各参照は最も内側の宣言にのみ紐付く
  （fn ローカルと global、choice 分岐内宣言と外側宣言を区別）。
  関数パラメータも宣言として扱う。for/forEach のループ変数は
  ループ本体スコープに属する。文字列補間 `{name}` / `{name.field}` も更新。
  トップレベル宣言（global）は include で伝播するため、
  宣言ファイルを推移的に include しているファイルの参照も更新する。
  `container` オプションで `scene:<name>` / `fn:<name>` / `global` に限定可能。
- **scene**: ファイルスコープ。scene 宣言 + 同一ファイル内の `goto name` のみ
  （goto のシーン名はファイルローカルに解決されるため）。
- **function**: fn 宣言 + 同一ファイルの非修飾呼出 + `alias.fn` の末尾
  セグメント（include alias が宣言ファイルを指す場合のみ）。
- **character**: character 宣言 + say の単語話者 + show/hide/move の
  `name`/`name.pose` 参照。include で伝播するため、宣言ファイルを
  推移的に include するファイルの参照も更新。引用符話者・
  アセットパスは対象外。
- **asset**: asset ID は checker 上ファイルスコープのため、
  宣言を持つファイル内の宣言 + コマンドのリテラル引数のみ更新。
- **struct**: struct 宣言 + 変数宣言の型位置（`Old 変数名 =` の型側）+
  fn 引数型 `p: Old` + 戻り値型 `-> Old`（署名行範囲を走査）。
- **include**: include の `as alias`（無ければ行末に ` as <to>` 追加）+
  同一ファイル内の `alias.fn` 修飾呼出。

### 検証セマンティクス

適用後の診断を適用前と比較し、**新規エラーのみ**を失敗条件とする。
既存エラーを持つプロジェクトでも、エラーを増やさない編集は適用できる。
診断比較は行番号を除いた `(file, code, message)` で行う。

### 結果

```json
{"ok": true, "dry_run": false, "applied": 2,
 "files": [{"rel": "senario/main.tds", "count": 11}],
 "diagnostics": [...]}
```

失敗時 `{"ok": false, "error": {"code": "..."}, "diagnostics": [...]}`。
`OP_OVERLAP`（編集範囲の重複）、`VALIDATION_FAILED`（適用後に parse/checker エラー）、
`FILE_NOT_FOUND`、`BAD_OP`/`BAD_OPS`。

### Python API / CLI

```python
project.apply(ops, dry_run=True)   # -> result dict
```

```bash
tds apply ops.json <path> [--dry-run]   # ops.json または '-' (stdin)
```

## MCP サーバ（`tds mcp`）

MCP 対応クライアントから novelkit を直接利用できる。stdio 上の
JSON-RPC 2.0（`initialize`/`tools/list`/`tools/call`）を自前実装
（外部依存なし、stdio は UTF-8 固定）。

公開ツール:

| tool | 引数 | 内容 |
|---|---|---|
| `tds_schema` | `model?` | API 契約（`tds schema` 相当） |
| `tds_info` | `path` | プロジェクトサマリ |
| `tds_check` | `path` | checker 診断 JSON |
| `tds_query` | `path`, `code` | Python 式評価（project 注入） |
| `tds_eval` | `path`, `code` | 任意 Python 実行（信頼コードのみ） |
| `tds_apply` | `path`, `ops`, `dry_run?` | 編集 ops アトミック適用 |

クライアント設定例（stdio）:

```json
{"mcpServers": {"novelkit": {"command": "python", "args": ["-m", "novelkit", "mcp"]}}}
```

`tds_eval`/`tds_query` はサンドボックスではない。パスは各呼び出しで指定する
（ステートレス。ファイル変更後も常に最新を読む）。

## Python convenience helpers

`project.apply(ops)` の薄いラッパー:

```python
project.rename("scene", "main", "opening")
project.replace_lines("senario/main.tds", 10, 12, "...")
project.replace_say_text("飲んで", "飲んでね", speaker="？？？")
project.insert_say("ending", "また会おうね", speaker="girl", options={"opacity": 0.8})
project.delete_say(speaker="kamiya", contains="了解")
project.set_goto("main", scene="story", **{"from": "ending"})
```

## watch / 自動リロード

- `Project.is_stale()`: ロード後に .tds が外部変更されたかを fingerprint
  （mtime+size）で検出。
- `project.reload()`: 新しい Project を返す。`project.apply()` は
  **成功時に自動で内部状態をリロード**するため、apply 後はそのまま
  最新のモデルを参照できる。
- `tds watch <path>`: .tds をポーリング監視し、変更を JSONL で stdout に
  出力する。`{"event":"ready",...}` で開始、`{"event":"change","files":[...],
  "scenes":N,"say_lines":M,"diagnostics":K,"errors":E}` を変更毎に出力。
  パース失敗時は `{"event":"error",...}`。LLM/エージェントが変更を
  購読する用途を想定。

## CLI `tds`（`python -m novelkit`）

| コマンド | 動作 |
|---|---|
| `tds schema [Model[.kind]] [--json]` | オブジェクトモデル契約。最重要コマンド |
| `tds info <path> [--json]` | 件数サマリ |
| `tds check <path> [--json]` | diagnostics のみ |
| `tds query '<expr>' <path> [--json]` | 式を評価して結果出力 |
| `tds eval '<code>' <path>` | Python コードを exec 実行（複数行可） |
| `tds run <script.py> <path>` | Python ファイル実行 |
| `tds apply <ops.json\|-> <path> [--dry-run]` | 編集 ops をアトミック適用 |
| `tds mcp` | MCP stdio サーバ（LLM クライアント向け） |
| `tds watch <path> [--interval SEC]` | .tds 変更監視。JSONL イベントを stdout に出力 |
| `tds shell <path>` | 対話 REPL（stdlib InteractiveConsole） |

- `schema` の各モデル記述: 属性名+型、メソッド+引数+戻り値、read-only 表記、使用例、api version
- `eval`/`run`/`shell` は任意 Python を実行する。**サンドボックスではない**。信頼できるプロジェクトでのみ使用
- path 省略時は cwd から上方探索（`catalog.txt` or `*.tds` を含む dir）。`--root` で明示
- 出力規約: stdout=結果のみ / stderr=診断・警告 / JSON モードで stdout に余計な文字を混ぜない
- 終了コード: `0` 成功 / `1` 実行時エラー / `2` 入力（パース）エラー
- エラー形式: `{"ok":false,"error":{"code","message"}}` を stderr へ

## 実装順序

1. Node: tds-dump（AST JSON、bigint、複数ファイル、schema_version、stdout/stderr 分離）
2. Python: ローダー + Project/File/Scene/Statement/SayLine/Character/Asset/Variable/診断
3. 解析 API: find_*/lines()/source()/search()
4. CLI 基本: schema/info/check/query/eval
5. 実行環境: shell/run
6. novelkit.text
