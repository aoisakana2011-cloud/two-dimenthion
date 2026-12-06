# Macでアプリを作る

このフォルダー全体をMacへコピーしてください。ZIPの場合は、先に展開してください。

Python 3.9以降を使い、ターミナルでこのフォルダーを開いて次を実行します。

```sh
python3 build_app.py
```

Apple Silicon / Intelを自動判定し、エディタとNative Playerをビルドして`output/`内へ`Novel Script Editor.app`を作成します。完成した`.app`は、まとめて「アプリケーション」フォルダーへ移動できます。完成アプリの実行にPython・Node.js・Homebrewは不要です。

初回はインターネット接続が必要です。Homebrewがなければ公式インストーラーを起動し、必要なビルド用ツールを自動導入します。Homebrewの初回導入ではMacのパスワードやReturnキーの入力を求められる場合があります。AppleのCommand Line Toolsがなければインストール画面を開きます。画面の案内で導入を終えてから、同じPythonファイルをもう一度実行してください。

Homebrewの要件に合う新しいmacOSを推奨します。Intel Macや古いmacOSでは、Homebrewがツールをソースからビルドする場合があります。

ビルドには時間と空き容量が必要です。SDL・FFmpegなどの初回ビルドが長くても、ターミナルに進捗が出ていれば処理中です。途中で止めた場合も、同じコマンドでダウンロードやビルドのキャッシュを再利用できます。

完成した`.app`とMac用ZIPの場所は最後に表示します。記録は`build-macos.log`、完成結果は出力フォルダーの`BUILD-RESULT.json`に保存します。既存の出力は残し、新しい日時のフォルダーへ作成します。

作成後に起動する場合:

```sh
python3 build_app.py --open
```

フォルダーの内容だけ検査する場合（Windowsでも実行可）:

```sh
python3 build_app.py --check
```

このキットは現在のエディタソースを同梱し、作品データとWindowsのビルド済みEXEは含みません。作品はアプリ起動後に「ファイル」→「フォルダーを開く…」で選びます。

完成時にNativeライブラリの同梱確認・ローカル署名の検証・配布物のサーバー起動/Build/Native smoke・エディタのウィンドウ起動とMac用タイトルバーの確認を自動実行します。Native smokeはダミー映像・音声を使用します。実際の表示全体と音声は、完成アプリを起動して確認してください。

署名はそのMacで使うためのローカル署名です。AppleのDeveloper ID署名・公証は行いません。別のMacへ一般配布する場合の公証は別途必要です。

参考:

- Homebrewの導入・対応環境: https://docs.brew.sh/Installation
- vcpkgのMac依存: https://learn.microsoft.com/en-us/vcpkg/concepts/supported-hosts
- Electronの署名・公証: https://www.electronjs.org/docs/latest/tutorial/code-signing
