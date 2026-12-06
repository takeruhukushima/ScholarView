---
title: アーキテクチャ
description: Wadachi のクライアントサイド設計と AT Protocol の統合について
---

Wadachi は、ユーザーのブラウザ上で完結する **Client-Side First** な設計を採用しており、AT Protocol を通じてデータの所有権をユーザーに還元します。

## 1. クライアントサイド・データ管理 (IndexedDB)

Wadachi は、高速な操作と草稿の永続化のために、ブラウザ標準の **IndexedDB** を活用しています。

- **Local Storage (`scholarview-client-db`)**: 記事の草稿（Drafts）、ワークスペースのファイル構造、および PDS から取得したレコードのキャッシュをローカルに保存します。データベース名は既存の草稿を引き継ぐため、改名前の名前のままです。
- **Direct PDS Interaction**: データの書き込み（公開）は、OAuth セッションを通じてユーザーの PDS に対して直接行われます。中央サーバーを介しません。
- **草稿と公開の分離**: PDS 上の `sci.peer.article` は「公開済みの記事」、IndexedDB 上のデータは「手元の草稿」です。草稿はブラウザごとに保存されるため、別のブラウザやオリジン（例: Vercel 版と GitHub Pages 版）とは共有されません。PDS に公開した記事はどこからでも閲覧できます。

## 2. 認証プロトコル (AT Protocol OAuth)

認証には **`@atproto/oauth-client-browser`** を使用しています。

- **Secure Login**: ユーザーは自身の Bluesky ハンドル（AT Protocol アカウント）でログインします。
- **Scope-based Permission**: 記事レコード（`sci.peer.article`）、プロジェクト・文献レコード（`pub.paper.*`、`sci.peer.workspaceProject`）、Bluesky のポスト・いいね・リポスト（`app.bsky.feed.*`）など、機能に必要なレコード種別に限定した権限を要求します。
- **AppView Resolution**: ブラウザが直接 PDS および Bluesky の AppView と通信し、議論スレッドなどのソーシャルデータを取得します。

## 3. 独自レキシコン: `sci.peer.article`

記事の構造化データは `sci.peer.article` というカスタムレキシコンで定義されます。

- **ブロック構造**: 記事本文は、階層レベル（`level`: 1 = section, 2 = subsection …）・見出し（`heading`）・本文（`content`、TeX または Markdown）を持つブロックのフラットな配列として保存されます。
- **著者・引用・画像**: 著者リスト、BibTeX 形式の引用エントリ（`bibliography`）、および **PDS Blob**（画像アセット）への参照（`images`）を一つのレコードにまとめて管理します。
- **ワークスペースの復元**: 本文のワークスペース上のパス（`sourcePath`）や、プロジェクトのフォルダ構成（`sci.peer.workspaceProject`）も PDS に保存されるため、別の端末でもフォルダ構造を復元できます。

## 4. ハイブリッド連携 (Social & Academic)

Wadachi は、学術的なデータの厳密さと、Bluesky のソーシャルな拡散力を組み合わせています。

- **Academic Layer**: 記事の本体と構造を独自レキシコンで管理。
- **Social Layer**: コメント、議論、いいね、リポストなどのアクションは、すべて標準の Bluesky レコード（`app.bsky.feed.*`）を利用。

この設計により、記事を公開して Bluesky に告知した時点から、Bluesky のネットワーク上で議論を始められます。
