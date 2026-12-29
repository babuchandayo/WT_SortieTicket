# SortieTicket ウェルカム連携（わんコメ用プラグイン）

わんコメ（5.2 以上）が受け取ったコメントのうち、ウェルカム演出の判定に使う項目だけを SortieTicket（同じ PC の 127.0.0.1:4630）に送ります。

## 入れ方
1. このフォルダ（`sortieticket-welcome`）ごと、わんコメのプラグインフォルダに入れる
2. わんコメを再起動し、プラグイン一覧で「SortieTicket ウェルカム連携」を有効にする
3. SortieTicket の「ウェルカム」タブの「わんコメから届いたコメント」に、コメントが並べば連携できています

## 送る項目
サイト（youtube / twitch など）、ユーザー ID、名前、初コメ/再訪の印、メンバーかどうか、YouTube の giftType、Twitch の subType、ギフトの数。コメント本文は送りません。SortieTicket 側でもメモリに直近 30 件を持つだけで、ファイルには保存しません（アプリを閉じると消えます）。

## 状態の確認
`http://localhost:11180/api/plugins/sortieticket-welcome` を開くと、最後に送れたか・失敗の理由が見られます。
