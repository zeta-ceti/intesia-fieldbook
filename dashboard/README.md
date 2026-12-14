# ダッシュボードの資材

正式な紋章「星の連なり」の原本は [fieldbook-mark.svg](fieldbook-mark.svg) です。白い i は意図、三つの八芒星は会話から記録した判断を表します。記録を重ねると、意図の軌跡が見えてきます。

ヘッダーとタブには原本のSVGを埋め込みます。タブ用に [favicon.ico](../docs/assets/brand/favicon.ico) も埋め込みます。紋章を更新したら、案件ごとに dashboard コマンドでHTMLを再生成してください。

`fieldbook_cdr.py dashboard` はこのフォルダのHTML・CSS・JSとArchifyの図を単一HTMLに埋め込みます。表示設定の更新時は html-ui-template の `theme.css` と `color-outline.css` を順に連結して `theme.css` に、`theme-picker.js` と `design-edition.js` を順に連結して `theme-picker.js` に保存します。Fieldbook固有の配色と配置は `dashboard.css` にあります。

`successor.sequence.html` は Archify `44781293f38728baf04dbad33ce1a0cef8c39cca` の生成物です。後継関係の両端にある具体的な判断は、ダッシュボードが図の上に表示します。図を修正するときは `successor.sequence.json` を編集し、対応するArchifyで再生成します。

~~~powershell
node <archifyの配置先>/archify/bin/archify.mjs render sequence dashboard/successor.sequence.json dashboard/successor.sequence.html
~~~

Archifyのライセンスとクレジットは同梱の `Archify.*` を参照してください。通常のダッシュボード生成と閲覧にはNode.jsやArchifyのインストールは不要です。

The standalone sequence export is from the pinned Archify version. Fieldbook trims blank-line indentation and adds its own embed adapter at dashboard generation time. The bundled JetBrains Mono font license is also provided in JetBrainsMono-OFL.txt.
