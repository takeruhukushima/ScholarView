---
title: はじめかた
description: Wadachi の使い始め方、開発環境のセットアップ、基本的なワークフロー
---

Wadachi をブラウザで使い始める方法と、ローカルで開発環境を起動する手順を説明します。

## アプリを使う

Wadachi はブラウザだけで動作します。インストールは不要です。

- **本番アプリ（Vercel）**: [https://scholar-view.vercel.app](https://scholar-view.vercel.app)
- **GitHub Pages 版**: [https://takeruhukushima.github.io/Wadachi/](https://takeruhukushima.github.io/Wadachi/)

:::note
本番アプリの URL が旧名（`scholar-view`）のままなのは、更新漏れではありません。既存のリンクやログイン設定を維持するため、改名後もこの URL を使い続けています。
:::

Vercel 版と GitHub Pages 版はオリジンが異なるため、ブラウザ内の草稿（IndexedDB）とログイン状態は共有されません。PDS に公開した記事はどちらからでも閲覧できます。

## 基本的な操作フロー

1. **ログイン**: サイドバーのログインフォームに Bluesky のハンドルを入力し、OAuth 認証を完了させます。
2. **ワークスペース作成**: 左サイドバーのファイルツリーでプロジェクト用のフォルダを作り、`.md` や `.tex` の原稿と `.bib` ファイルを置いて執筆を始めます。
3. **引用と画像**: 本文で `@citekey` などを入力して引用を挿入します。画像ファイルはエディタにドロップして追加します。
4. **エクスポート（任意）**: 必要に応じて、原稿を `.md` / `.tex` として書き出します。
5. **記事の公開**: 書き上げたら、エディタの「Broadcast」から自分の PDS に記事を公開します。このとき Bluesky への告知投稿を行うかどうかを選べます。
6. **議論への参加**: 右パネルの Discussion で、Bluesky 上のフィードバックを確認・返信します。

## ローカル開発環境

### 必須環境 (Prerequisites)

- **Node.js**: v20.9 以上（Next.js 16 の要件）
- **pnpm**: パッケージマネージャー

[Nix](https://nixos.org/download.html)（Flakes）と [direnv](https://direnv.net/) を使う場合は、リポジトリで `direnv allow` を実行すると Node.js と pnpm が自動的にセットアップされます。

### セットアップ手順 (Installation)

1. **リポジトリのクローン**
   ```bash
   git clone https://github.com/takeruhukushima/Wadachi.git
   cd Wadachi
   ```

2. **依存関係のインストール**
   ```bash
   pnpm install
   ```

3. **環境変数の設定**
   `.env.local` に公開 URL を設定します。`pnpm dev` / `pnpm build` の実行時に、OAuth 用の `public/client-metadata.json` が自動生成されます。
   ```bash
   NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000
   ```

4. **アプリケーションの起動**
   ```bash
   pnpm dev
   ```

### レキシコンの再生成（必要な場合のみ）

レキシコン定義（`lexicons/*.json`）を変更したときは、[lex CLI](https://www.npmjs.com/package/@atproto/lex)（`npm install -g @atproto/lex`）で TypeScript の型定義を再生成します。生成済みのコードはリポジトリに含まれているため、通常の開発では不要です。

```bash
lex build --importExt="" --indexFile --clear
```

## 開発コミュニティ

不具合の報告や新機能の提案は、[GitHub Issues](https://github.com/takeruhukushima/Wadachi/issues) までお寄せください。Wadachi は 100% オープンソースであり、皆様の貢献を歓迎します。
