# ScholarView

ScholarViewは、**研究執筆に特化したMarkdownエディタ**と、**AT Protocolでの公開・議論**をひとつにしたアプリです。

[公式ドキュメントはこちら](https://scholar-view-docs.vercel.app/)

## コンセプト

「ただ書く」だけではなく、次の3つを一気通貫で扱います。

1. 研究メモ/草稿をローカルワークスペースで編集する  
2. BibTeX・数式・図表を研究向けの文法で扱う  
3. 論文として公開し、Bluesky上でインライン議論する

汎用ノートではなく、**研究者の執筆フローに寄せた設計**が前提です。

## 何ができるか

- フォルダ/ファイル型ワークスペース（ドラッグ&ドロップで並び替え・フォルダ移動）
- Markdown中心のブロック編集（見出し、数式、画像、引用）
- `@` から citation 候補を出し、本文では `[n]` 形式で参照表示
- プロジェクト配下の複数 `.bib` を自動認識して参考文献を生成
- 参考文献を本文下に自動表示（本文の `[n]` からジャンプ可能）
- `.md` / `.tex` エクスポート（参考文献付き）
- `sci.peer.article` への公開と、Bluesky告知投稿
- 公開後のDiscussion同期（Bluesky thread + ローカル保存のマージ）

## 想定ワークフロー

1. プロジェクト用フォルダを作る（例: `paper-a/`）
2. 草稿ファイル（`.md` / `.tex`）と `references.bib` を置く
3. 本文で `@citationKey` を使って引用を挿入する
4. 保存しながら執筆し、必要なら `.md` / `.tex` で出力する
5. PublishでAT Protocolに公開し、Blueskyで議論する

## ローカルMCPサーバー

AIアシスタント（Claude Desktop / Claude Code / Cursor など）から、Markdown・TeX原稿を `sci.peer.article` として自分のPDSへ公開できる公式ローカルMCPサーバーを [`packages/mcp`](packages/mcp/README.md)（`@wadachi/mcp`）に用意しています。PC上でstdio経由で動くため、Web版のAIチャットからは使えません。

## セットアップ

### Nix (Flakes) + direnv を使用する場合 (推奨)

Nixをインストール済みの環境であれば、プロジェクトディレクトリに移動するだけで開発環境が整います。

1. [Nix](https://nixos.org/download.html) と [direnv](https://direnv.net/) をインストールします。
2. ディレクトリに入り、`direnv allow` を実行します。
   ```bash
   direnv allow
   ```
3. Node.js および pnpm が自動的にセットアップされます。

### 手動セットアップ

### 1. 依存関係をインストール

```bash
pnpm install
```

### 2. 環境変数を設定

`.env.local` 例:

```bash
NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000
```

`pnpm dev` / `pnpm build` 実行時に `public/client-metadata.json` が自動生成されます。
本番では `NEXT_PUBLIC_SITE_URL` を実際の公開URLに設定してください。

### 3. 開発サーバーを起動

`dev` 実行時にマイグレーションが自動実行されます。

```bash
pnpm dev
```

### 4. （必要時）Lexiconを再生成

`sci.peer.article` のLexiconは `lexicons/sci.peer.article.json` にあります。

```bash
lex build --importExt="" --indexFile --clear
```

## デプロイ

同じコードを Vercel と GitHub Pages の両方に公開します。どちらで動かすかは `next.config.ts` が環境変数で切り替えます。

### Vercel（既定）

- 通常の Next.js ビルド（`pnpm build`）です。ドメインのルート直下で配信し、記事 URL は `/article/<did>/<rkey>` の動的ルートで動きます。
- OAuth client metadata は Vercel の URL から自動生成されます（Preview デプロイではブランチの URL を使います）。

### GitHub Pages（静的エクスポート）

- 公開 URL: `https://takeruhukushima.github.io/<リポジトリ名>/`。プロジェクトサイトなので、リポジトリ名のパスの下で配信します。リポジトリ名は `Wadachi` なので、公開 URL は https://takeruhukushima.github.io/Wadachi/ です。
- workflow は `actions/configure-pages` が返す `base_path` と `base_url` をビルドに渡すので、リポジトリ名を変えても workflow を直す必要はありません。
- `DEPLOY_TARGET=github-pages` のときだけ、`output: "export"`、`basePath`（`NEXT_PUBLIC_BASE_PATH` の値）、`trailingSlash: true` が有効になります。
- ワークフロー: `.github/workflows/deploy-pages.yml`
  - `main` への push と、手動実行（`workflow_dispatch`）で動きます。
  - テスト → lint → アプリの静的ビルド → docs のビルド → Pages へのデプロイ、の順に実行します。
- docs（`docs/`、Astro）も同じ Pages サイトの `/docs/` 以下に公開します: https://takeruhukushima.github.io/Wadachi/docs/
  - 1つのリポジトリが持てる Pages サイトは1つだけで、デプロイのたびにサイト全体が置き換わります。そのため、アプリと docs は1つの workflow でまとめてデプロイします（docs のビルド結果を `out/docs/` にコピーします）。
  - docs の `site` と `base` は、環境変数 `DOCS_SITE` / `DOCS_BASE_PATH` があるときだけ設定します。Vercel 版の docs（https://scholar-view-docs.vercel.app/）は今までどおりルート直下で動きます。
- 動的ルートの代わりに静的ページ `/article/?did=&rkey=` と `/article/edit/?did=&rkey=` を使います。共有済みの `/article/<did>/<rkey>` 形式の URL は、ビルド時に生成する `404.html` が静的ページへ転送します（`quote` などのクエリと `#` 以降はそのまま引き継ぎます）。
- OAuth の `client_id` は `<公開URL>/client-metadata.json`、`redirect_uri` は `<公開URL>/` です（例: `https://takeruhukushima.github.io/Wadachi/`）。
- Vercel と GitHub Pages はオリジンが違うので、ブラウザ内の下書き（IndexedDB）とログイン状態は共有されません。PDS に公開した記事はどちらからでも見られます。

ローカルで Pages 用の出力（`out/`）を作る場合:

```bash
DEPLOY_TARGET=github-pages \
NEXT_PUBLIC_BASE_PATH=/Wadachi \
NEXT_PUBLIC_SITE_URL=https://takeruhukushima.github.io/Wadachi \
NEXT_PUBLIC_PUBLIC_URL=https://takeruhukushima.github.io/Wadachi \
pnpm build
```

このビルドは、git 管理下の `public/client-metadata.json` を Pages 用の内容で上書きします。終わったら `git checkout public/client-metadata.json` で元に戻してください。

初回だけ GitHub で設定が必要です: **Settings → Pages → Build and deployment → Source** を「GitHub Actions」にしてください。

## アーキテクチャ（SPA）

- ブラウザだけで動く SPA です（Vercel ではサーバービルド、GitHub Pages では静的エクスポート。上の「デプロイ」を参照）
- 認証: `@atproto/oauth-client-browser`
- ローカル永続化: IndexedDB
- `/api/*` はブラウザ内のfetchブリッジで処理（サーバーRoute Handlerなし）
- OAuth client metadataは `public/client-metadata.json` を静的配信

## ブランチ運用メモ

- 今回のSPA静的化（`@atproto/oauth-client-browser` への移行を含む）実装は `spa-static-migration` ブランチで実施
- `main` ブランチには段階的に反映する方針
- DB機能を使い、`sci.peer` Lexiconを通じて世界中の論文を検索する機能は `archive/monolith-with-db` ブランチにアーカイブ済み
- 世界中の論文検索機能を試したい場合は、このリポジトリをローカルに clone して `archive/monolith-with-db` ブランチをチェックアウトし、`pnpm dev` で起動して確認してください

## 補足

- OAuth scope: `atproto blob:*/* repo:sci.peer.article?action=create&action=update&action=delete repo:app.bsky.feed.post?action=create&action=delete repo:app.bsky.feed.like?action=create repo:app.bsky.feed.repost?action=create`
- `handleResolver` は `https://bsky.social` を使用
- Webhook保護のため、`TAP_ADMIN_PASSWORD` はTap側と必ず一致させてください
