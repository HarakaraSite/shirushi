# 変更履歴

English version: [CHANGELOG.md](CHANGELOG.md)

## 1.5.0

### 変更

- 検索の待ち時間を300ミリ秒から150ミリ秒に短縮しました。Enterや入力欄のクリアで即時に検索し、IME変換中の検索や古い結果の上書きを防ぎます。
- 起動時はタグ一覧や機能の確認を待たずにブックマークを表示します。編集画面はすぐに開き、最新データの取得後に入力できます。保存中やページ切り替え中は進行状況を表示します。
- 編集やタグの一括操作では、必要なカードだけを更新し、検索や絞り込みに影響するときは一覧を再取得します。変わらないカードや画像、タグを再利用し、画面外の描画を抑えます。
- 一括操作バーを画面下部に固定しました。選択や解除のたびに一覧が上下に動かなくなります。

## 1.4.0

### 追加

- ブックマークのサムネイルを長辺最大640pxのJPEGに縮小し、サーバーでキャッシュします。
  既存のブックマークは一覧に表示された分から生成します。

### 変更

- タグ削除後に、タグ管理画面とフィルターが使用中のタグ一覧を共有します。
- SQLite ドライバを `modernc.org/sqlite` v1.62.0（SQLite 3.54.1）に、ブラウザテスト用の Playwright を 1.65.1 に更新しました。

### 更新時の注意

- 既存の `shirushi.db` をそのまま使用できます。縮小画像は起動時の作業ディレクトリにある `thumbnail-cache/` に保存されます。

## 1.3.1

### 修正

- 別LXC・別ホストのCaddy経由でログイン失敗カウントが全クライアントに共有される問題に対応。
  `SHIRUSHI_TRUSTED_PROXIES` にCaddyのIPを指定すると、元のクライアントIPごとに失敗を数えます。

### 注意事項

- 別LXC・別ホスト構成では、更新後に `SHIRUSHI_TRUSTED_PROXIES` の設定が必要です。
  未設定時は従来どおりループバックだけを信頼します。

## 1.3.0

### 変更

- 同梱Pico CSSへの依存を削除し、既存のデスクトップ・モバイル操作を維持したまま、
  base・form・layout・操作状態のstyleをShirushi独自CSSへ移行。
- hover、disabled、keyboard focus-visibleの状態をShirushi design tokenで統一。

### 品質

- FirefoxとChromium向けに、非同期404チェックを含む視覚・操作回帰テストを
  repository-local Playwright Testで追加。

## 1.2.1

### 修正

- crates.ioやclaude.comなど、HTML用の`Accept`リクエストヘッダーを必要とするサイトを
  誤って404と判定する問題を修正。

## 1.2.0

### 追加

- 保存済みbookmarkの全URLを並行数制限付きで確認し、HTTP 404のサムネイルを同梱404画像へ変更する、非同期の「404チェック」操作。
- 404チェックの進捗ポーリングと、通信失敗件数を含む完了結果表示。

### 変更

- マイグレーション完了後、SQLiteの`PRAGMA user_version`へスキーマ世代を記録。
- Forgejoのtag release workflowでtest・vet、CGOなし4バイナリbuild、`SHA256SUMS`公開を実施。

### 注意事項

- 404判定時は`image_url`と`modified_at`を更新。確認中にURLが編集された場合、古い結果で編集後のbookmarkを上書きしない。
- 404ジョブの進捗はメモリ内だけに保持し、Shirushi再起動後は復元しない。

## 1.1.0

### 追加

- ブラウザ拡張などのAPIクライアントが、正規化後のURL完全一致で保存済みbookmarkを取得できる`GET /api/bookmarks/by-url`。

## 1.0.0

### 追加

- [Henji](https://forge.harakara.site/littleisland/henji)を使った、保存済みブックマーク本文の任意の日本語要約。
- 編集前に最新bookmarkを取得する`GET /api/bookmarks/{id}`。
- Henji実行ファイル、provider、model、入力上限を起動引数で指定する設定。

### 変更

- Henjiが利用可能なとき、bookmarkカードに「AI」操作を表示。
- 編集モーダルを開く前にサーバーの最新bookmarkを読むことで、完了済み要約を古い画面データで上書きしないよう改善。
- 長いExcerptを読み書きしやすいよう、編集モーダルを拡大。

### 注意事項

- Henjiは任意の外部コマンドで、設定は別に行います。Shirushiはprovider APIキーを管理しません。
- 要約は非同期です。進捗表示、完了通知、ポーリング、自動再試行、再起動後の再開は意図的に提供しません。
