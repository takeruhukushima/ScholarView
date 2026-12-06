---
title: Features
description: Wadachi's editing, publishing, and deliberation features
---

Wadachi provides a browser-based workspace designed so researchers can write, publish, and engage in dialogue seamlessly. This page describes the features implemented on the current `main` branch.

## 1. Three-column workspace

A functional layout that supports an efficient research workflow.

- **Sidebar (FileTree)**: A folder/file workspace for managing paper sources (Markdown/TeX), images, and BibTeX files. Supports drag-and-drop reordering and moving between folders. Workspace data is stored in your browser (IndexedDB).
- **Editor Panel (Workspace Editor)**: The main area for writing and managing your paper.
- **Right Panel (Discussion & Preview)**: Check the rendered output and follow discussion threads on Bluesky.

## 2. Hybrid block editor

Wadachi's editor uses a block-based, Markdown-centered design that also brings in the expressiveness of LaTeX.

- **TeX and Markdown support**: Real-time math rendering with KaTeX.
- **Automatic `.bib` detection**: Multiple `.bib` files in a project are picked up automatically to build the bibliography shown below the body. Citation numbers in the text link to their bibliography entries.
- **Automatic citations**: Type `\cite{}`, `[@citekey]`, or `[^citekey]` while writing, and candidates are suggested from the BibTeX files in your workspace, with citation numbers assigned automatically. `[@a; @b]` and `[^a][^b]` are treated as the same citation, and a key gets the same number in either form. A `[^label]` that has a `[^label]: text` definition in the article is treated as a regular footnote, not a citation.
- **Drag-and-drop images**: Drop an image file onto the editor to add it to the workspace and reference it from the text. When you publish, images are uploaded to your PDS as blobs and referenced from the paper record.

## 3. Export

Export your manuscript with its bibliography as **`.md` (Markdown)** or **`.tex` (LaTeX)**. You can also export a whole folder including images and `.bib` files.

## 4. Publishing to AT Protocol and Bluesky integration

Publish your finished paper to your own PDS.

- **Broadcast**: Saves the paper to your PDS as a `sci.peer.article` record.
- **Bluesky announcement (optional)**: When publishing, you can also post an announcement to Bluesky. You choose each time; publishing works without it.
- **Discussion sync**: The Bluesky thread for your paper is fetched and shown in the workspace, where you can like, repost, and reply.
- **Record management**: Update or delete published papers — optionally deleting the corresponding Bluesky post — directly from the workspace.

## 5. Inline deliberation (Contextual Annotations)

Enables in-depth discussion focused on a specific passage of a paper.

- **Highlight & comment**: Select text on a published paper's page to post a Bluesky comment about that passage.
- **Quote context preserved**: To make clear which text a comment refers to, the quoted context is embedded in the Bluesky external link card.
- **How it looks on Bluesky**: In the regular Bluesky app it appears as a post with a link to the paper; in Wadachi it is shown as an inline comment with the relevant passage highlighted.

## 6. Onboarding guide

A **Tutorial Tour** walks you through the main features step by step on your first visit.

## 7. Local MCP server (`@wadachi/mcp`)

The repository ships an official local MCP server in [`packages/mcp`](https://github.com/takeruhukushima/Wadachi/tree/main/packages/mcp) that lets AI assistants running on your computer (Claude Desktop, Claude Code, Cursor, and others) publish Markdown or TeX manuscripts to your own PDS as `sci.peer.article` records.

- It runs locally over stdio, so web-based AI chats cannot use it.
- Nothing is published until you review and approve a preview.
- It has no permission to delete records.

See [`packages/mcp/README.md`](https://github.com/takeruhukushima/Wadachi/blob/main/packages/mcp/README.md) for setup instructions.
