# <img src="docs/assets/brand/emblem.png" width="48" height="48" alt=""> Intesia Fieldbook

普段のチャットで本人が決めたことを、根拠と意図とともに残す、案件単位の決定記録ツールです。記録はOKFに沿ったMarkdownで保存します。ローカルのダッシュボードでは、判断の分岐・合流、意図、出典をたどり、必要なCDRをZIPで取り出せます。

## はじめる

現行版の対象は **Windows・Python 3.10以上・D:上の実体フォルダ**です。チャットから記録するときは、Fieldbookスキルを読み込む対話エージェントを使います。ダッシュボードの閲覧にサーバーや別のローカルLLMは不要です。

- [利用ガイド（HTML）](docs/user-guide.html) · [詳しい導入・運用ガイド（Markdown）](docs/user-guide.md)
- [対話エージェント向けスキル](.agents/skills/fieldbook/SKILL.md)
- [入力形式](docs/capture-format.md) · [ZIPからの取り込み](docs/cdr-import.md)

## 入手方法

GitHub の **Code → Download ZIP** から取得し、D: 上に展開してください。`fieldbook_cdr.py` があるフォルダが配布ルートです。隠しフォルダの `.agents/` も含めて配置し、[利用ガイド](docs/user-guide.html) の「最初の設定と記録」に進んでください。

## 案件内で使う

配布版の `init` でスキルと実行資材を案件内へコピーします。以降は案件の `.fieldbook/runtime/fieldbook_cdr.py` を使います。ターミナルの利用が制限されていても、ファイル編集が許可されていれば未検証の入力を残せます。[診断・検証・更新・撤去の手順](docs/user-guide.md) を参照してください。

## ライセンスと同梱資材

Fieldbook独自のコード、文書、紋章は [Apache License 2.0](LICENSE) で提供します。[NOTICE](NOTICE) に同梱資材と変更点を記載しています。Pythonは標準ライブラリを使用し、処理系は同梱していません。

| 資材 | 用途 | ライセンス・表示 |
| --- | --- | --- |
| Archify 3.2.0 | ダッシュボードに埋め込む後継関係の図とビューアー | [Apache-2.0](dashboard/Archify.LICENSE)・[移行前のMIT](dashboard/Archify.LICENSE-MIT)・[著作権表示](dashboard/Archify.NOTICE)・[第三者の表示](dashboard/Archify.THIRD_PARTY_NOTICES.md) |
| JetBrains Mono | 図のHTMLに埋め込まれたフォントのサブセット | [SIL Open Font License 1.1 と著作権表示](dashboard/JetBrainsMono-OFL.txt) |

再配布時は上記のライセンスと表示を同梱し、変更したファイルには変更した旨を明記してください。生成したダッシュボードを共有する際は、埋め込まれた表示を保持し、会話の引用や出典を共有してよいか確認してください。
