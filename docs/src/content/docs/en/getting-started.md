---
title: Getting Started
description: Using Wadachi, setting up a development environment, and the basic workflow
---

This guide explains how to start using Wadachi in your browser and how to run it locally.

## Use the app

Wadachi runs entirely in the browser — no installation required.

- **Production app (Vercel)**: [https://scholar-view.vercel.app](https://scholar-view.vercel.app)
- **GitHub Pages build**: [https://takeruhukushima.github.io/Wadachi/](https://takeruhukushima.github.io/Wadachi/)

:::note
The production URL still uses the former name (`scholar-view`) on purpose, not because it was missed. It is kept after the rename to preserve existing links and login configuration.
:::

The Vercel and GitHub Pages builds are different origins, so browser drafts (IndexedDB) and login state are not shared between them. Papers published to your PDS can be viewed from either.

## Basic workflow

1. **Log in**: Enter your Bluesky handle in the login form in the sidebar and complete OAuth authentication.
2. **Create a workspace**: Create a project folder in the file tree in the left sidebar, add `.md` or `.tex` manuscripts and a `.bib` file, and start writing.
3. **Citations and images**: Insert citations by typing `@citekey` and similar syntax. Add images by dropping them onto the editor.
4. **Export (optional)**: Export your manuscript as `.md` / `.tex` when needed.
5. **Publish your paper**: When you're done writing, use "Broadcast" in the editor to publish the paper to your PDS. You can choose whether to also post an announcement to Bluesky.
6. **Join the deliberation**: Review and reply to feedback on Bluesky in the Discussion section of the right panel.

## Local development

### Prerequisites

- **Node.js**: v20.9 or later (required by Next.js 16)
- **pnpm**: package manager

If you use [Nix](https://nixos.org/download.html) (Flakes) and [direnv](https://direnv.net/), run `direnv allow` in the repository and Node.js and pnpm are set up automatically.

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/takeruhukushima/Wadachi.git
   cd Wadachi
   ```

2. **Install dependencies**
   ```bash
   pnpm install
   ```

3. **Set environment variables**
   Set the public URL in `.env.local`. Running `pnpm dev` / `pnpm build` generates `public/client-metadata.json` for OAuth automatically.
   ```bash
   NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000
   ```

4. **Start the application**
   ```bash
   pnpm dev
   ```

### Regenerating the lexicons (only when needed)

When you change the lexicon definitions (`lexicons/*.json`), regenerate the TypeScript types with the [lex CLI](https://www.npmjs.com/package/@atproto/lex) (`npm install -g @atproto/lex`). The generated code is committed to the repository, so this is not needed for normal development.

```bash
lex build --importExt="" --indexFile --clear
```

## Developer community

Please report bugs and propose new features on [GitHub Issues](https://github.com/takeruhukushima/Wadachi/issues). Wadachi is 100% open source, and contributions are welcome.
