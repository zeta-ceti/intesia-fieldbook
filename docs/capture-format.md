# 会話からのCDR入力形式

ここに示すJSONは対話エージェントが作ります。CLIが検証できる範囲は、渡された発言者の種別と引用の一致です。クライアントの署名照合は行わないため、対象案件が認めた信頼できるエージェントから使います。

```json
{
  "topic": "release-check",
  "title": "公開前に復元テストを通す",
  "summary": "公開は復元テストを通過した版に限る。",
  "outcome": "adopted",
  "subtype": "ADR",
  "turns": [
    {
      "ref": "trial-chat/turn-2",
      "actor": "human",
      "text": "公開直後は古い端末からも閲覧されます。"
    },
    {
      "ref": "trial-chat/turn-3",
      "actor": "human",
      "text": "公開条件は復元テストの通過にします。旧形式の資料も公開後に読めるようにしたいです。利用者が自力で資料を探せるようにもしたいです。"
    }
  ],
  "decision": {
    "ref": "trial-chat/turn-3",
    "quote": "公開条件は復元テストの通過にします。"
  },
  "intents": [
    {
      "intent": {"ref": "trial-chat/turn-3", "quote": "旧形式の資料も公開後に読めるようにしたいです。"},
      "context": {"when": {"ref": "trial-chat/turn-2", "quote": "公開直後"}}
    },
    {
      "intent": {"ref": "trial-chat/turn-3", "quote": "利用者が自力で資料を探せるようにもしたいです。"}
    }
  ]
}
```

- `topic` は案件内の安定した論点IDです。英小文字・数字・ハイフンを使います。再送、後日の変更、メモからの確定でも同じIDを使います。
- `title` と `summary` は対話エージェントが作る見出しと要約です。判断の原文とは別に保存します。
- `outcome` は `adopted`（採用）、`declined`（不採用）、`deferred`（明示的な見送り）、`unclear`（未確定）。未確定時も `decision` に検討の根拠となる本人発言を渡します。
- `subtype` は任意で、`ADR`（技術・システムの設計）、`BDR`（事業の運営・提供）、`DDR`（技術以外の成果物の設計・構成）のいずれかを指定できます。個人の学習計画や家計など、該当する分類がない場合や不明な場合はキーを省略します。指定した値はCDRのフロントマターに入り、`list` と `show` で確認できます。確認待ちメモにはこの項目が付きません。
- `ref` は実際の発言参照を使います。クライアントの参照がなければ会話と発言を区別する論理IDを付け、再送でも同じ値を使います。会話の全文のうち保存するのは選んだ引用部分です。
- `reason` と `applies_when` は任意で、`decision` と同様に出典と原文を渡します。
- `intents` は同じ判断に属する意図の配列です。各項目の `intent` は必須です。CLIが原文を照合し、IDを発行して同じ原文をCDR本文の引用とIntesia YAMLに書きます。意図が確認できない場合は `intents` を省略するか空配列を渡し、確認待ちメモにします。
- 各意図の任意項目は `actor`・`context`・`expected_result` です。根拠がある値だけに、項目ごとに `{"ref":"発言の参照","quote":"連続した原文"}` を渡します。既存Intesia文書が根拠なら `{"path":"docs/intents/intent.md","quote":"記載された原文"}` と指定できます。CDR本文に各値の出典が付きます。
- 以前の単一項目 `intent`（トップレベルの出典と原文）は、意図1件分の入力として使えます。`intents` と併記した入力や、原文照合に失敗した値はエラーになります。
- `supersedes` には、実質的な判断変更の場合にその論点の現行CDRのIDを指定します。旧CDRの後継とメモの解決状況は、それぞれ `show` の結果からたどれます。
- `inherits` には、今回の判断に引き継ぐ既存CDRのIDを配列で指定できます。複数のCDRを受け継ぐ場合はすべて列挙します。複数の判断が同じCDRを引き継ぐ場合は、各判断の入力に同じIDを指定します。参照したCDRの状態は変わりません。同じ論点の現行判断を更新する場合は `supersedes` を使います。
- 同じ論点の未解決メモが一件だけなら新CDRに紐づけます。複数あるときはCDRを保存したうえでメモを未解決のまま保持します。

## 意図ごとの5W1H

各意図の `context` に、原文で確認できる項目だけを入れます。該当する項目が一つもなければ `context` ごと省略でき、`id` と `intent` で意図を記録できます。

| 項目 | 記録する内容 | 原文の例 |
| --- | --- | --- |
| `who` | 関係者・対象者 | 「初めて使う人」 |
| `what` | 対象となるもの・行為 | 「旧形式の資料」 |
| `when` | 時点・期間・意図が適用される条件 | 「公開直後」「通信が切れたとき」 |
| `where` | 場所・空間的範囲 | 「避難所内」 |
| `why` | 意図の背景・理由 | 「夜間は係員がいないため」 |
| `how` | 実現・維持の方法 | 「端末に保存した手順書を使って」 |

`applies_when` は判断全体の適用条件、`context.when` は個々の意図の時期や条件です。保存されるブロックの構造は [Intesia YAMLスキーマ](intesia-yaml.schema.json) を参照してください。

## PowerShellで渡す

通常は対話を担当するAIが実行します。`$project` は対象案件のルートです。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$fieldbook = Join-Path $project '.fieldbook/runtime/fieldbook_cdr.py'
$json | python -B -X utf8 $fieldbook --project $project capture
```

## 未検証Markdown

ターミナルを使えず、案件内への記録とファイル編集は許可されている場合に使います。導入済み案件の `.fieldbook/.pending/` に、UTF-8で1件ずつ保存します。以下は入力例です。初期設定ではこのファイルは作られません。拡張子の前は半角英小文字・数字・ハイフンの計1〜100文字で、先頭は英数字です。見出し・空行・JSONブロックの順で、JSONは通常の capture と同じ形式です。

~~~~markdown
# Fieldbook 未検証

```json
{
  "topic": "release-check",
  "title": "復元テストを公開条件とする",
  "summary": "復元テストに通った版を公開する。",
  "outcome": "adopted",
  "turns": [{"ref":"trial/3","actor":"human","text":"復元テストを公開条件にします。旧形式を読めるようにしたいです。"}],
  "decision": {"ref":"trial/3","quote":"復元テストを公開条件にします。"},
  "intents": [{"intent":{"ref":"trial/3","quote":"旧形式を読めるようにしたいです。"}}]
}
```
~~~~

`validate` はプレビューです。`status: ok` で `drafts: []` なら追加操作はありません。取り込み可能な項目の `apply_command` は実際のファイル名と入力のSHA-256を含みます。本人の元発言を照合してから使用してください。検証後に内容が変わった場合は再検証が必要です。新規保存が成功したときだけ入力を除去します。再送（`replayed: true`）や検証失敗時は既存記録と入力を残します。
