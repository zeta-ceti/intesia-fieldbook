# CDRの取り込み

このZIPには、ダッシュボードの絞り込みに一致した全ページ分のCDRが入っています。各CDRは、ダッシュボードを生成した時点のMarkdown原本です。判断、意図、引用した会話、出典が含まれるため、共有前に内容を確認してください。

1. D:上の受け入れ先の案件でFieldbookを初期化します。すでに有効化している案件では、変数だけ設定します。パスは実際の配置先に置き換えてください。

   ~~~powershell
   $fieldbook = 'D:/Apps/Intesia-Fieldbook/fieldbook_cdr.py'
   $project = 'D:/Projects/example'
   python -B -X utf8 $fieldbook --project $project init
   ~~~

2. ZIPを一時フォルダへ展開し、`decisions` 内の `cdr-*.md` を受け入れ先の `<案件フォルダ>/.fieldbook/decisions/` にコピーします。`decisions` フォルダの入れ子を作らないようにします。同名ファイルがあれば上書きを避け、内容を確認してください。別案件で同じ論点IDを使っている場合も、取り込み前に判断の系譜を確認してください。
3. `list` で件数と内容を確認し、`dashboard` で閲覧用HTMLを再生成します。

   ~~~powershell
   python -B -X utf8 $fieldbook --project $project list
   python -B -X utf8 $fieldbook --project $project dashboard
   ~~~

後継や引継ぎの線は、関係する両方のCDRが受け入れ先にそろうと表示されます。出典に記録された元案件の文書パスは、受け入れ先からも同じ文書を参照できる場合に使えます。ZIPの対象はCDRで、確認待ちメモや出典文書は別途管理します。
