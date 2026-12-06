---
title: Introduction
description: Wadachi's concept and its commitment to DeSci (Decentralized Science)
---

:::note[Renamed]
Wadachi was formerly called ScholarView; the project was renamed in December 2026. For compatibility, the app URL (`scholar-view.vercel.app`) and the Lexicon NSID (`sci.peer.article`) are unchanged.
:::

Wadachi is a **decentralized academic peer review and deliberation platform** built on AT Protocol. It provides next-generation scholarly infrastructure where researchers own their data and conduct peer review and discussion in the open.

## The problems Wadachi solves

Today's academic publishing system suffers from data lock-in by centralized publishers, opaque peer review, and expensive subscription fees. Grounded in the principles of **DeSci (Decentralized Science)**, Wadachi addresses these problems with technology.

- **Data sovereignty**: Paper data is stored on the researcher's own PDS (Personal Data Server) and does not depend on any single platform.
- **Transparent peer review**: Built on Bluesky's social infrastructure, deliberation is open — anyone can read it and take part.
- **Local-first**: Unpublished drafts are kept in your browser (IndexedDB) and are not written to your PDS until you publish.

## Core concepts

### 1. Structured data on AT Protocol
A paper is not just a PDF — it is managed as a structured record (`sci.peer.article`) on AT Protocol. This makes it easy to quote part of a paper or analyze it programmatically.

### 2. Seamless Bluesky integration
All review comments and discussions are handled as Bluesky posts (`app.bsky.feed.post`). By leveraging a massive social network, research reaches a wider audience and gathers more diverse feedback.

### 3. Hybrid block editing
A custom block editor that combines the strengths of TeX and Markdown lets you intuitively write advanced academic text, including mathematics.

## How Wadachi is organized

Wadachi consists of the following main components:

1.  **Workspace**: A browser-based web UI for writing papers, managing files, previewing, and publishing.
2.  **Lexicon**: A set of schemas that define data formats on the decentralized network (such as `sci.peer.article`).
3.  **Article Viewer**: A page that displays papers published to a PDS and lets readers post inline comments on specific passages via Bluesky.
