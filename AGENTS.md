# AGENTS.md — AI エージェント向け作業ガイド

このリポジトリは Novel Script/TDS のエディタ・コンパイラ・実行環境です。
`.tds` ファイルの解析・編集には **novelkit**（`tools/novelkit`）を使ってください。
パーサー/チェッカー（TypeScript, `src/`）が唯一の正本であり、独自パーサを書かないでください。

## 必須: novelkit の使い方

プロジェクトルートで:

```powershell
python -m novelkit info .          # サマリ
python -m novelkit check .         # 診断のみ
python -m novelkit schema Project  # API 契約（最重要・迷ったらこれ）
python -m novelkit eval "<code>" . # project 注入済み Python
python -m novelkit run script.py .
python -m novelkit apply ops.json . --dry-run   # 編集はまず dry-run
python -m novelkit mcp             # MCP stdio サーバ
```

- `project` オブジェクト: `scenes`, `lines()`, `characters`, `assets`, `functions`, `structs`, `variables`, `includes`, `search()`, `find_variable()`
- 書き込み: `replace_lines` / `replace_text` / `insert_say` / `delete_say` / `set_goto` / `rename`（`apply` ops または convenience helpers）
- `apply` は検証付きアトミック。**編集後は必ず `check` で診断ゼロを確認**
- `eval`/`run`/`shell` は任意 Python を実行する。**サンドボックスではない**

詳細: `docs/novelkit-api.md`（API/ops/rename 規則）、`docs/terminal-reference.md`（構文一覧）

## 検証コマンド

- `npm.cmd run build` — TypeScript ビルド（dist/ 生成。novelkit はこれを使う）
- `node --test test/*.test.js` — コアテスト
- `npm test` — build + 全テスト
- `python -m novelkit check <project>` — .tds 診断
- `npm.cmd run desktop` — エディタ起動（http://127.0.0.1:4173）

## 規約

- `.tds` を直接テキスト編集する場合も、保存前に `python -m novelkit check` で構文・型を確認
- 日本語テキストの校正診断（`japanese-*`）は say 本文のみに適用。助詞・文体の誤検知に注意
- 秘密情報・認証情報をコミットしない
- エディタ UI は `Edit/`、パーサ/チェッカーは `src/`、novelkit は `tools/novelkit/`
