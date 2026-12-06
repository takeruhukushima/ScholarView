---
title: Architecture
description: Wadachi's client-side design and its AT Protocol integration
---

Wadachi adopts a **Client-Side First** design that runs entirely in the user's browser, returning data ownership to the user through AT Protocol.

## 1. Client-side data management (IndexedDB)

Wadachi uses the browser's built-in **IndexedDB** for fast operation and draft persistence.

- **Local Storage (`scholarview-client-db`)**: Stores paper drafts, the workspace file structure, and a cache of records fetched from the PDS locally. The database keeps its pre-rename name so existing drafts carry over.
- **Direct PDS Interaction**: Writes (publishing) go directly to the user's PDS through an OAuth session, without a central server in between.
- **Drafts vs. published papers**: `sci.peer.article` records on the PDS are published papers; data in IndexedDB is your local drafts. Drafts are stored per browser and are not shared with other browsers or origins (for example, the Vercel and GitHub Pages builds). Papers published to the PDS can be viewed from anywhere.

## 2. Authentication (AT Protocol OAuth)

Authentication uses **`@atproto/oauth-client-browser`**.

- **Secure Login**: Users sign in with their own Bluesky handle (AT Protocol account).
- **Scope-based Permission**: Permissions are limited to the record types the features need: paper records (`sci.peer.article`), project and reference records (`pub.paper.*`, `sci.peer.workspaceProject`), and Bluesky posts, likes, and reposts (`app.bsky.feed.*`).
- **AppView Resolution**: The browser talks directly to the PDS and the Bluesky AppView to fetch social data such as discussion threads.

## 3. Custom lexicon: `sci.peer.article`

Structured paper data is defined by a custom lexicon called `sci.peer.article`.

- **Block structure**: The body is stored as a flat array of blocks, each with a hierarchy level (`level`: 1 = section, 2 = subsection, …), a heading (`heading`), and content (`content`, in TeX or Markdown).
- **Authors, citations, and images**: The author list, BibTeX citation entries (`bibliography`), and references to **PDS Blobs** (image assets, `images`) are managed together in one record.
- **Workspace restoration**: The source path in the workspace (`sourcePath`) and the project's folder layout (`sci.peer.workspaceProject`) are also saved to the PDS, so the folder structure can be restored on another device.

## 4. Hybrid integration (Social & Academic)

Wadachi combines the rigor of academic data with Bluesky's social reach.

- **Academic Layer**: The paper body and its structure are managed with the custom lexicon.
- **Social Layer**: Review comments, deliberation, likes, reposts, and other actions all use standard Bluesky records (`app.bsky.feed.*`).

With this design, peer review (deliberation) can begin across Bluesky's network as soon as a paper is published and announced.
