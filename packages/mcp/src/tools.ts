/**
 * MCP tool definitions. Each tool is a thin adapter from validated input to a
 * WadachiService method; transports are configured elsewhere (server.ts).
 */
import { z } from "zod";
import type { WadachiService } from "./service.js";

const author = z.object({
  name: z.string().min(1).describe("Author display name"),
  did: z.string().optional().describe("AT Protocol DID (optional). Listing a DID does not imply consent."),
  affiliation: z.string().optional(),
});

const image = z.object({
  sourcePath: z.string().min(1).describe("Local file path of the image (absolute, or relative to the server's cwd)"),
  path: z.string().min(1).describe("Path used to reference the image in the article text"),
  alt: z.string().optional(),
});

const articleFields = {
  format: z.enum(["markdown", "tex"]),
  source: z.string().min(1).describe("Full Markdown or TeX manuscript"),
  bibtex: z.string().optional().describe("BibTeX entries for cited keys"),
  title: z.string().optional().describe("Overrides the title detected in the source"),
  authors: z.array(author).optional().describe("Defaults to the signed-in account's profile display name"),
  images: z.array(image).optional(),
  allowUnresolvedCitations: z
    .boolean()
    .optional()
    .describe("Only set when the author explicitly accepts publishing with citations missing from the BibTeX"),
};

export type ToolSpec = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, z.ZodType>;
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  run: (service: WadachiService, args: Record<string, unknown>) => Promise<{ ok: boolean } & Record<string, unknown>>;
};

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: "auth_status",
    title: "Authentication status",
    description:
      "Whether the server is signed in to AT Protocol, with DID, handle, PDS, granted scopes and auth mode (hosted or loopback). When signed out, explains how to log in.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (s) => s.authStatus(),
  },
  {
    name: "prepare_article",
    title: "Prepare article draft",
    description:
      "Convert a Markdown/TeX manuscript into a sci.peer.article draft and validate it. Saves a LOCAL draft only; nothing is written to the PDS. Returns a preview (title, headings, citations, unresolved citations, images, warnings, content hash) and a draftId. Show the preview to the author before publishing.",
    inputSchema: articleFields,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: (s, a) => s.prepareArticle(a as never),
  },
  {
    name: "publish_article",
    title: "Publish article",
    description:
      "Publish a prepared draft as a PUBLIC sci.peer.article record on the signed-in account's PDS (uploads images, then creates the record). Only call after the author explicitly approves the preview. Idempotent: re-sending the same draftId never publishes twice.",
    inputSchema: { draftId: z.string().min(1) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: (s, a) => s.publishArticle(String(a.draftId)),
  },
  {
    name: "prepare_update",
    title: "Prepare article update",
    description:
      "Prepare an update to one of YOUR existing articles from a new manuscript. Fetches the current record and CID, and saves a local update draft with a change summary. Nothing is written to the PDS.",
    inputSchema: {
      uri: z.string().min(1).describe("at://<your DID>/sci.peer.article/<rkey>"),
      ...articleFields,
      keepExistingImages: z
        .boolean()
        .optional()
        .describe("Keep images already in the record unless replaced by the same path (default true)"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    run: (s, a) => s.prepareUpdate(a as never),
  },
  {
    name: "publish_update",
    title: "Publish article update",
    description:
      "Apply a prepared update draft with putRecord + swapRecord (expected CID). If the article changed since prepare_update, nothing is overwritten and a conflict is returned. Only call after the author approves the change summary.",
    inputSchema: { draftId: z.string().min(1) },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    run: (s, a) => s.publishUpdate(String(a.draftId)),
  },
  {
    name: "announce_article",
    title: "Announce on Bluesky",
    description:
      "Optional: post a Bluesky announcement (title + Wadachi link) for one of your published articles. Requires logging in with --with-announce. Never called automatically after publishing; ask the author first.",
    inputSchema: {
      uri: z.string().min(1).describe("at://<your DID>/sci.peer.article/<rkey>"),
      text: z.string().optional().describe("Intro text; the article link is appended"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    run: (s, a) => s.announceArticle(a as never),
  },
];
