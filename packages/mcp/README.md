# @wadachi/mcp

The official **local** MCP server for [Wadachi](https://github.com/takeruhukushima/Wadachi) (formerly ScholarView).
It lets an AI assistant on your computer turn a Markdown or TeX manuscript into a
`sci.peer.article` record and publish it to **your own** AT Protocol PDS. This is the
Wadachi project's own MCP server, not a third-party client.

- **Local only.** It runs on your machine over stdio. Web-based AI chats (claude.ai,
  ChatGPT on the web, …) cannot reach it. There is no remote server.
- **Prepare → review → publish.** Nothing is published until you approve a preview.
- **Drafts stay local.** Creating a `sci.peer.article` record *is* publishing, so drafts
  are stored on your computer, not on your PDS.
- **No delete permission.** The server cannot delete records.

## Requirements

- Node.js 20 or later
- An OS credential store: macOS Keychain, Windows Credential Manager, or a Secret
  Service provider on Linux (GNOME Keyring, KWallet, …)

## Set up your MCP client

### Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "wadachi": {
      "command": "npx",
      "args": ["-y", "@wadachi/mcp"]
    }
  }
}
```

### Claude Code

```sh
claude mcp add wadachi -- npx -y @wadachi/mcp
```

### Cursor

Add this to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "wadachi": { "command": "npx", "args": ["-y", "@wadachi/mcp"] }
  }
}
```

## Sign in

Run these in a terminal. They are not MCP tools, and the AI never sees your credentials.

```sh
npx -y @wadachi/mcp login alice.bsky.social          # handle or DID
npx -y @wadachi/mcp login alice.bsky.social --with-announce   # also allow Bluesky posts
npx -y @wadachi/mcp status                           # DID, handle, PDS, scopes, auth mode
npx -y @wadachi/mcp logout                           # revoke + delete local credentials
npx -y @wadachi/mcp doctor                           # diagnose Node, storage, keychain, session, PDS
```

`login` opens your browser on your PDS's authorization page. It uses AT Protocol
OAuth (PAR, PKCE and DPoP, handled by `@atproto/oauth-client-node`). The server never
asks for your password or an app password.

Tokens and the DPoP private key are stored **only** in the OS credential store, one
entry per DID. They are never written to files, environment variables or logs.

### Requested permissions (OAuth scopes)

| Scope | Why |
| --- | --- |
| `atproto` | Required for AT Protocol OAuth |
| `blob:image/*` | Upload article images |
| `repo:sci.peer.article?action=create&action=update` | Publish and update your articles |
| `repo:app.bsky.feed.post?action=create` | **Only with `--with-announce`**: post an announcement |

Delete permission is never requested, and neither is `transition:generic`.

### Authentication modes

| | hosted (production) | loopback (development) |
| --- | --- | --- |
| Enabled when | `WADACHI_MCP_CLIENT_ID` and `WADACHI_MCP_REDIRECT_URI` are set | the variables are not set |
| client_id | a public `mcp-client-metadata.json` (`application_type: native`) | the SDK's `http://localhost?...` loopback client |
| Status | metadata generation is implemented; **hosting it is still pending** (see below) | works for development; **some PDSes may reject the localhost exception** |

`status` and `doctor` show which mode is active. Loopback mode is a development
convenience, not the production authentication setup.

## Using it

Ask your assistant something like *"Publish `paper.md` with `refs.bib` to Wadachi"*. The tools are:

| Tool | Writes to PDS? | What it does |
| --- | --- | --- |
| `auth_status` | no | Shows the signed-in account, PDS, scopes and mode, or how to sign in |
| `prepare_article` | no | Converts and validates the manuscript, saves a **local draft**, returns a preview and a `draftId` |
| `publish_article` | yes | Publishes a draft: uploads images, then creates the record. Takes only a `draftId` |
| `prepare_update` | no | Prepares an update to one of your articles, with a change summary and the expected CID |
| `publish_update` | yes | Applies an update with `swapRecord`. If the article changed in the meantime, nothing is overwritten |
| `announce_article` | yes | Optional Bluesky announcement. Never called automatically |

The flow:

1. **prepare**: the AI calls `prepare_article`. You get the title, section headings,
   citation keys, **unresolved citations**, images, warnings and a content hash.
2. **review**: check the preview. Unresolved citations block publishing unless you
   explicitly re-prepare with `allowUnresolvedCitations: true`.
3. **publish**: only after you approve, the AI calls `publish_article` with the `draftId`.

### Input

- `format`: `markdown` or `tex`. Sections come from Markdown headings (`#` to `######`)
  or from `\section`, `\subsection` and `\subsubsection`.
- `bibtex`: BibTeX entries. Citations are recognised as `[@key]`, `[@a; @b]`, `[^key]`,
  `[^a][^b]` and `\cite{a, b}` (plus `\citep`, `\citet`, …). A `[^label]` that has a
  footnote definition (`[^label]: …`) is treated as a footnote, not a citation.
- `title`: optional. If omitted, it is taken from front matter, `\title{}`, or the first H1.
- `authors`: optional. If omitted, the server uses the display name from your Bluesky
  profile together with your DID. If you have no display name, you must pass `authors`;
  no name is guessed. **Adding someone else's DID to `authors` does not mean they have
  agreed to be a co-author.**
- `images`: `{ sourcePath, path, alt }`. `sourcePath` is a local file; `path` is how the
  text refers to it. Each image must be an image file of 10 MB or less. Local paths are
  never written to the public record.

Limits match the Wadachi app and lexicon: title ≤ 300 (UTF-8 bytes), ≤ 200 sections,
heading ≤ 200 characters, section content ≤ 20,000 characters, ≤ 500 bibliography
entries, images ≤ 10 MB. Anything over a limit is reported as an error. Nothing is
silently truncated.

### Safety properties

- **Your repo only.** Writes go only to the signed-in DID's repository. Other repos are refused.
- **No duplicate posts.** The record key is fixed when the draft is prepared. Re-sending
  `publish_article` first checks that key: if the same content is already there, it reports
  success; if different content is there, it stops with a conflict.
- **Uncertain outcomes are checked.** After a network error, the server checks the record
  key again before reporting whether the publish happened.
- **Tamper check.** Drafts carry a content hash. If the draft or any image file changes
  after `prepare`, publishing stops.
- **Orphaned blobs are possible.** Images are uploaded before the record is created. If
  record creation fails, uploaded images can stay on your PDS as unreferenced blobs until
  the PDS garbage-collects them. The error message says when this may have happened.

### Where data is stored

| Data | Location |
| --- | --- |
| Tokens and DPoP key | OS credential store, service `wadachi-mcp`, one entry per DID |
| Drafts and account metadata (no secrets) | macOS `~/Library/Application Support/wadachi-mcp`, Linux `$XDG_DATA_HOME/wadachi-mcp`, Windows `%APPDATA%\wadachi-mcp`; override with `WADACHI_MCP_DATA_DIR` |

### Environment variables

| Variable | Purpose |
| --- | --- |
| `WADACHI_MCP_CLIENT_ID` | hosted mode: URL of the MCP client metadata JSON |
| `WADACHI_MCP_REDIRECT_URI` | hosted mode: a redirect URI listed in that metadata |
| `WADACHI_MCP_DATA_DIR` | override the data directory |
| `WADACHI_WEB_URL` | base URL used in announcement links (default `https://scholar-view.vercel.app`) |
| `WADACHI_MCP_DEBUG` | verbose logs on stderr |

stdout carries only the MCP protocol. All logs go to stderr.

## License

AGPL-3.0-only, the same as the Wadachi repository. See `LICENSE`.

---

## For maintainers

### Develop

```sh
pnpm install
pnpm mcp:build        # or: pnpm --filter @wadachi/mcp build
pnpm mcp:test
pnpm --filter @wadachi/mcp typecheck
pnpm mcp:dev          # run from source over stdio
```

The tool logic (`src/service.ts`) does not depend on any transport. `src/server.ts`
registers it on an `McpServer`, and `src/index.ts` attaches stdio. A future Streamable
HTTP entry point can reuse `createMcpServer()`.

### Enable hosted OAuth

1. Choose a redirect URI for the CLI: a fixed loopback port such as
   `http://127.0.0.1:<port>/callback`, or a private-use scheme you control.
2. Build the web app with `WADACHI_MCP_REDIRECT_URI=<uri>` and an https
   `NEXT_PUBLIC_SITE_URL`. `src/scripts/generate-client-metadata.mjs` then also writes
   `public/mcp-client-metadata.json` (native, DPoP, authorization_code + refresh_token,
   minimal scopes). The web `client-metadata.json` is unchanged.
3. Deploy it, and set `WADACHI_MCP_CLIENT_ID=https://<site>/mcp-client-metadata.json`
   and `WADACHI_MCP_REDIRECT_URI` for users. To make hosted mode the default, ship
   both values as defaults in a release.

### Publish to npm

1. Create the npm organisation `wadachi` (the scope was unclaimed on 2026-12-06).
2. `cd packages/mcp && npm pack --dry-run` and check the file list: `dist/`,
   `README.md`, `LICENSE`, `package.json` only.
3. `npm publish --access public`. `prepublishOnly` runs typecheck, tests and build.
