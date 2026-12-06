/**
 * Transport-independent tool logic. Both the stdio MCP server (today) and a
 * future Streamable HTTP entry point call these methods; nothing here knows
 * about MCP transports.
 */
import { readFile } from "node:fs/promises";
import { parseSource, type ArticleBlock } from "./article/blocks.js";
import { checkCitations, extractCitationKeys, parseBibtex } from "./article/citations.js";
import {
  buildRecord,
  computeDraftHash,
  newDraftId,
  recordMatchesDraft,
  type ArticleDraft,
  type DraftImage,
  type DraftStore,
  type ExistingDraftImage,
} from "./article/drafts.js";
import { inspectImage } from "./article/images.js";
import {
  ARTICLE_COLLECTION,
  validateArticle,
  type ArticleAuthor,
  type BlobRefJson,
} from "./article/validate.js";
import { ANNOUNCE_SCOPE, LOGIN_COMMAND, scopeCovers, type ActiveSession, type AuthProvider } from "./auth/client.js";
import { ConflictError, ForbiddenRepoError, OutcomeUnknownError, ReauthRequiredError } from "./pds/client.js";
import { generateTid } from "./util/tid.js";

export const DEFAULT_WEB_URL = "https://scholar-view.vercel.app";
const BSKY_POST_COLLECTION = "app.bsky.feed.post";
const BLOB_ORPHAN_NOTE =
  "Images uploaded before the failure may remain on your PDS as unreferenced blobs until the PDS garbage-collects them.";

export type ToolError = { code: string; message: string; details?: unknown };
export type ToolResult<T> = ({ ok: true } & T) | { ok: false; error: ToolError };

export type ImageInput = { sourcePath: string; path: string; alt?: string };
export type ArticleInput = {
  format: "markdown" | "tex";
  source: string;
  bibtex?: string;
  title?: string;
  authors?: ArticleAuthor[];
  images?: ImageInput[];
  allowUnresolvedCitations?: boolean;
};
export type UpdateInput = ArticleInput & { uri: string; keepExistingImages?: boolean };

export type ServiceDeps = {
  auth: AuthProvider;
  drafts: DraftStore;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  /** Base dir for relative image paths. */
  cwd?: string;
};

function fail(code: string, message: string, details?: unknown): { ok: false; error: ToolError } {
  return { ok: false, error: details === undefined ? { code, message } : { code, message, details } };
}

function errorResult(error: unknown): { ok: false; error: ToolError } {
  if (error instanceof ReauthRequiredError) return fail("reauth_required", error.message);
  if (error instanceof ForbiddenRepoError) return fail("forbidden_repo", error.message);
  if (error instanceof ConflictError) return fail("conflict", error.message);
  if (error instanceof OutcomeUnknownError) return fail("outcome_unknown", error.message);
  return fail("error", (error as Error)?.message ?? String(error));
}

export function parseArticleUri(uri: string): { authority: string; collection: string; rkey: string } | null {
  const match = uri.trim().match(/^at:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s?#]+)$/);
  if (!match) return null;
  return { authority: match[1]!, collection: match[2]!, rkey: match[3]! };
}

function graphemeLength(text: string): number {
  return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length;
}

function truncateGraphemes(text: string, max: number): string {
  const parts = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((s) => s.segment);
  return parts.length <= max ? text : `${parts.slice(0, Math.max(0, max - 1)).join("")}…`;
}

function diffSummary(oldValue: unknown, draft: Pick<ArticleDraft, "content" | "images">): string[] {
  const v = (oldValue ?? {}) as {
    title?: string;
    blocks?: ArticleBlock[];
    bibliography?: Array<{ key: string }>;
    images?: Array<{ path: string }>;
    authors?: ArticleAuthor[];
  };
  const out: string[] = [];
  if (v.title !== draft.content.title) out.push(`title: "${v.title ?? ""}" → "${draft.content.title}"`);
  if (JSON.stringify(v.authors ?? []) !== JSON.stringify(draft.content.authors)) out.push("authors changed");
  const oldBlocks = v.blocks ?? [];
  const newBlocks = draft.content.blocks;
  const oldHeadings = new Set(oldBlocks.map((b) => b.heading));
  const newHeadings = new Set(newBlocks.map((b) => b.heading));
  const added = newBlocks.filter((b) => !oldHeadings.has(b.heading)).map((b) => b.heading);
  const removed = oldBlocks.filter((b) => !newHeadings.has(b.heading)).map((b) => b.heading);
  const changed = newBlocks
    .filter((b) => {
      const old = oldBlocks.find((o) => o.heading === b.heading);
      return old && (old.content !== b.content || old.level !== b.level);
    })
    .map((b) => b.heading);
  out.push(`blocks: ${oldBlocks.length} → ${newBlocks.length}`);
  if (added.length) out.push(`sections added: ${added.join(", ")}`);
  if (removed.length) out.push(`sections removed: ${removed.join(", ")}`);
  if (changed.length) out.push(`sections changed: ${changed.join(", ")}`);
  const oldKeys = new Set((v.bibliography ?? []).map((e) => e.key));
  const newKeys = new Set(draft.content.bibliography.map((e) => e.key));
  const keysAdded = [...newKeys].filter((k) => !oldKeys.has(k));
  const keysRemoved = [...oldKeys].filter((k) => !newKeys.has(k));
  if (keysAdded.length) out.push(`bibliography added: ${keysAdded.join(", ")}`);
  if (keysRemoved.length) out.push(`bibliography removed: ${keysRemoved.join(", ")}`);
  const oldImages = new Set((v.images ?? []).map((i) => i.path));
  const newImages = new Set(draft.images.map((i) => i.path));
  const imgAdded = draft.images.filter((i) => i.kind === "local").map((i) => i.path);
  const imgRemoved = [...oldImages].filter((p) => !newImages.has(p));
  if (imgAdded.length) out.push(`images uploaded: ${imgAdded.join(", ")}`);
  if (imgRemoved.length) out.push(`images removed: ${imgRemoved.join(", ")}`);
  if (out.length === 1 && added.length + removed.length + changed.length === 0 && oldBlocks.length === newBlocks.length) {
    out.push("no content changes detected in blocks");
  }
  return out;
}

export class WadachiService {
  private readonly now: () => Date;
  private readonly env: NodeJS.ProcessEnv;
  private readonly cwd: string;

  constructor(private readonly deps: ServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.env = deps.env ?? process.env;
    this.cwd = deps.cwd ?? process.cwd();
  }

  async authStatus() {
    try {
      return { ok: true as const, ...(await this.deps.auth.status()) };
    } catch (error) {
      // Never let a status call take the server down.
      return {
        ok: true as const,
        authenticated: false,
        notes: [(error as Error).message],
        login: `Run "${LOGIN_COMMAND}" in a terminal.`,
      };
    }
  }

  private async defaultAuthor(session: ActiveSession): Promise<ArticleAuthor | null> {
    try {
      const profile = await session.pds.getRecord("app.bsky.actor.profile", "self");
      const name = (profile?.value as { displayName?: unknown } | undefined)?.displayName;
      if (typeof name === "string" && name.trim()) return { name: name.trim(), did: session.did };
    } catch {
      // fall through: do not invent a name
    }
    return null;
  }

  /** Shared conversion + validation. Returns draft fields or a failure. */
  private async buildDraft(
    input: ArticleInput,
    session: ActiveSession,
    opts: {
      kind: "create" | "update";
      rkey: string;
      createdAt: string;
      defaultAuthors?: ArticleAuthor[];
      existingImages?: ExistingDraftImage[];
    },
  ): Promise<ToolResult<{ draft: ArticleDraft }>> {
    if (input.format !== "markdown" && input.format !== "tex") {
      return fail("invalid_input", 'format must be "markdown" or "tex".');
    }
    if (!input.source || !input.source.trim()) return fail("invalid_input", "source is empty.");

    const warnings: string[] = [];
    const parsed = parseSource(input.format, input.source);
    const title = (input.title ?? parsed.detectedTitle ?? "").trim();
    if (!title) {
      return fail("invalid_input", "No title: pass `title`, or put one in front matter / \\title{} / a level-1 heading.");
    }
    if (!input.title && parsed.detectedTitle) warnings.push(`title taken from the source: "${title}"`);

    const bib = parseBibtex(input.bibtex ?? "");
    warnings.push(...bib.warnings);
    const citedKeys = extractCitationKeys(input.source);
    const check = checkCitations(citedKeys, bib.entries);
    for (const key of check.unresolved) warnings.push(`unresolved citation: "${key}" is not in the BibTeX.`);
    if (check.uncited.length) warnings.push(`BibTeX entries not cited in the text: ${check.uncited.join(", ")}`);

    let authors = input.authors?.map((a) => ({ ...a, name: a.name.trim() }));
    if (!authors || authors.length === 0) authors = opts.defaultAuthors;
    if (!authors || authors.length === 0) {
      const self = await this.defaultAuthor(session);
      if (!self) {
        return fail(
          "author_required",
          "Could not read a display name from your profile. Pass `authors` explicitly (e.g. [{ name: \"Your Name\" }]); no name is guessed.",
        );
      }
      authors = [self];
      warnings.push(`author defaulted to the signed-in account: ${self.name} (${self.did})`);
    }
    const otherDids = authors.filter((a) => a.did && a.did !== session.did);
    if (otherDids.length) {
      warnings.push(
        `authors include other DIDs (${otherDids.map((a) => a.did).join(", ")}). Listing a DID does not mean that person has agreed to co-authorship.`,
      );
    }

    const images: DraftImage[] = [];
    const imageErrors: string[] = [];
    const newPaths = new Set((input.images ?? []).map((i) => i.path));
    for (const image of input.images ?? []) {
      const inspected = await inspectImage(image.sourcePath, this.cwd);
      if (!inspected.ok) {
        imageErrors.push(`${image.path}: ${inspected.error}`);
        continue;
      }
      images.push({
        kind: "local",
        sourcePath: inspected.image.sourcePath,
        path: image.path,
        alt: image.alt,
        mimeType: inspected.image.mimeType,
        size: inspected.image.size,
        cid: inspected.image.cid,
      });
    }
    for (const existing of opts.existingImages ?? []) {
      if (!newPaths.has(existing.path)) images.push(existing);
    }
    for (const image of images) {
      if (!input.source.includes(image.path)) warnings.push(`image path "${image.path}" is not referenced in the source.`);
    }

    const content = { title, authors, blocks: parsed.blocks, bibliography: bib.entries, createdAt: opts.createdAt };
    const errors = [
      ...imageErrors,
      ...validateArticle({
        ...content,
        images: images.map((i) =>
          i.kind === "local"
            ? { path: i.path, alt: i.alt, mimeType: i.mimeType, size: i.size }
            : { path: i.path, alt: i.alt, mimeType: i.blob.mimeType, size: i.blob.size },
        ),
      }),
    ];
    if (errors.length) return fail("validation_failed", `The article cannot be published:\n- ${errors.join("\n- ")}`, errors);

    const timestamp = this.now().toISOString();
    const draft: ArticleDraft = {
      schemaVersion: 1,
      draftId: newDraftId(),
      kind: opts.kind,
      did: session.did,
      rkey: opts.rkey,
      format: input.format,
      content,
      images,
      citedKeys,
      unresolvedCitations: check.unresolved,
      allowUnresolvedCitations: input.allowUnresolvedCitations === true,
      warnings,
      contentHash: "",
      createdAt: timestamp,
      updatedAt: timestamp,
      status: "prepared",
    };
    return { ok: true, draft };
  }

  private preview(draft: ArticleDraft) {
    const blocked = draft.unresolvedCitations.length > 0 && !draft.allowUnresolvedCitations;
    return {
      draftId: draft.draftId,
      kind: draft.kind,
      status: draft.status,
      title: draft.content.title,
      authors: draft.content.authors,
      headings: draft.content.blocks.map((b) => ({ level: b.level, heading: b.heading, characters: b.content.length })),
      citedKeys: draft.citedKeys,
      unresolvedCitations: draft.unresolvedCitations,
      bibliographyKeys: draft.content.bibliography.map((e) => e.key),
      images: draft.images.map((i) =>
        i.kind === "local"
          ? { path: i.path, alt: i.alt, mimeType: i.mimeType, size: i.size, source: "local file (uploaded on publish)" }
          : { path: i.path, alt: i.alt, mimeType: i.blob.mimeType, size: i.blob.size, source: "existing blob (kept)" },
      ),
      warnings: draft.warnings,
      contentHash: draft.contentHash,
      rkey: draft.rkey,
      plannedUri: `at://${draft.did}/${ARTICLE_COLLECTION}/${draft.rkey}`,
      update: draft.update,
      publishable: !blocked,
      nextStep: blocked
        ? "Publishing is blocked by unresolved citations. Fix the BibTeX/source and prepare again, or prepare again with allowUnresolvedCitations: true."
        : `Show this preview to the author. After explicit approval, call ${draft.kind === "create" ? "publish_article" : "publish_update"} with this draftId. Publishing is public and immediate.`,
    };
  }

  async prepareArticle(input: ArticleInput) {
    try {
      const session = await this.deps.auth.session();
      const built = await this.buildDraft(input, session, {
        kind: "create",
        rkey: generateTid(this.now().getTime()),
        createdAt: this.now().toISOString(),
      });
      if (!built.ok) return built;
      const draft = built.draft;
      draft.contentHash = computeDraftHash(draft);
      await this.deps.drafts.save(draft);
      return { ok: true as const, ...this.preview(draft) };
    } catch (error) {
      return errorResult(error);
    }
  }

  async prepareUpdate(input: UpdateInput) {
    try {
      const session = await this.deps.auth.session();
      const parsed = parseArticleUri(input.uri ?? "");
      if (!parsed || parsed.collection !== ARTICLE_COLLECTION) {
        return fail("invalid_input", `uri must be at://<your DID>/${ARTICLE_COLLECTION}/<rkey>.`);
      }
      if (parsed.authority !== session.did && parsed.authority !== session.handle) {
        return fail("forbidden_repo", `Only your own articles can be updated (signed in as ${session.did}).`);
      }
      const current = await session.pds.getRecord(ARTICLE_COLLECTION, parsed.rkey);
      if (!current) return fail("not_found", `No article at ${input.uri}.`);
      const value = current.value as {
        createdAt?: string;
        authors?: ArticleAuthor[];
        images?: Array<{ path: string; alt?: string; blob: BlobRefJson }>;
      };
      const keep = input.keepExistingImages !== false;
      const existingImages: ExistingDraftImage[] = keep
        ? (value.images ?? []).map((i) => ({ kind: "existing", path: i.path, alt: i.alt, blob: i.blob }))
        : [];
      const built = await this.buildDraft(input, session, {
        kind: "update",
        rkey: parsed.rkey,
        createdAt: value.createdAt ?? this.now().toISOString(),
        defaultAuthors: value.authors,
        existingImages,
      });
      if (!built.ok) return built;
      const draft = built.draft;
      draft.update = {
        uri: `at://${session.did}/${ARTICLE_COLLECTION}/${parsed.rkey}`,
        expectedCid: current.cid,
        diffSummary: diffSummary(current.value, draft),
      };
      draft.contentHash = computeDraftHash(draft);
      await this.deps.drafts.save(draft);
      return { ok: true as const, ...this.preview(draft) };
    } catch (error) {
      return errorResult(error);
    }
  }

  /** Checks shared by publish_article and publish_update. */
  private async loadForPublish(
    draftId: string,
    kind: "create" | "update",
  ): Promise<{ fail: { ok: false; error: ToolError } } | { fail?: undefined; draft: ArticleDraft; session: ActiveSession }> {
    if (typeof draftId !== "string" || !draftId) return { fail: fail("invalid_input", "draftId is required.") };
    let draft: ArticleDraft | null;
    try {
      draft = await this.deps.drafts.load(draftId);
    } catch (error) {
      return { fail: fail("draft_unreadable", (error as Error).message) };
    }
    if (!draft) return { fail: fail("not_found", `No local draft ${draftId}.`) };
    if (draft.kind !== kind) {
      return {
        fail: fail(
          "wrong_tool",
          kind === "create" ? "This is an update draft; use publish_update." : "This is a new-article draft; use publish_article.",
        ),
      };
    }
    if (computeDraftHash(draft) !== draft.contentHash) {
      return { fail: fail("draft_modified", "The draft changed after it was prepared (hash mismatch). Prepare it again.") };
    }
    if (draft.unresolvedCitations.length && !draft.allowUnresolvedCitations) {
      return {
        fail: fail(
          "unresolved_citations",
          `Unresolved citations: ${draft.unresolvedCitations.join(", ")}. Fix them and prepare again, or prepare with allowUnresolvedCitations: true.`,
        ),
      };
    }
    for (const image of draft.images) {
      if (image.kind !== "local") continue;
      const inspected = await inspectImage(image.sourcePath, this.cwd);
      if (!inspected.ok) return { fail: fail("image_changed", `${image.path}: ${inspected.error}`) };
      if (inspected.image.cid !== image.cid) {
        return { fail: fail("image_changed", `${image.path} (${image.sourcePath}) changed after prepare. Prepare again.`) };
      }
    }
    const session = await this.deps.auth.session();
    if (session.did !== draft.did) {
      return {
        fail: fail("forbidden_repo", `This draft belongs to ${draft.did}, but you are signed in as ${session.did}.`),
      };
    }
    return { draft, session };
  }

  private async uploadImages(draft: ArticleDraft, session: ActiveSession): Promise<Map<string, BlobRefJson>> {
    const uploaded = new Map<string, BlobRefJson>();
    for (const image of draft.images) {
      if (image.kind !== "local") continue;
      const bytes = new Uint8Array(await readFile(image.sourcePath));
      const blob = await session.pds.uploadBlob(bytes, image.mimeType);
      if (blob.ref.$link !== image.cid) {
        throw new Error(
          `The PDS returned blob CID ${blob.ref.$link} for ${image.path}, expected ${image.cid}. Stopped before writing the record.`,
        );
      }
      uploaded.set(image.path, blob);
    }
    return uploaded;
  }

  private async markPublished(draft: ArticleDraft, ref: { uri: string; cid: string }) {
    const at = this.now().toISOString();
    draft.status = "published";
    draft.published = { uri: ref.uri, cid: ref.cid, rkey: draft.rkey, publishedAt: at };
    draft.updatedAt = at;
    await this.deps.drafts.save(draft);
  }

  async publishArticle(draftId: string) {
    const loaded = await this.loadForPublish(draftId, "create").catch((e) => ({ fail: errorResult(e) }));
    if (loaded.fail) return loaded.fail;
    const { draft, session } = loaded;
    try {
      const existing = await session.pds.getRecord(ARTICLE_COLLECTION, draft.rkey);
      if (existing) {
        if (recordMatchesDraft(existing.value, draft)) {
          await this.markPublished(draft, existing);
          return { ok: true as const, alreadyPublished: true, uri: existing.uri, cid: existing.cid, rkey: draft.rkey };
        }
        return fail(
          "conflict",
          `A different record already exists at ${existing.uri}. Nothing was written. Prepare a new draft to publish under a new rkey.`,
        );
      }
      if (draft.status === "published") {
        return fail(
          "published_record_missing",
          `This draft was published as ${draft.published?.uri}, but that record no longer exists. Not re-publishing automatically; prepare a new draft if you want to publish again.`,
        );
      }

      let uploaded: Map<string, BlobRefJson>;
      try {
        uploaded = await this.uploadImages(draft, session);
      } catch (error) {
        const r = errorResult(error);
        r.error.message += ` Nothing was published. ${BLOB_ORPHAN_NOTE}`;
        return r;
      }
      const record = buildRecord(draft, uploaded);
      try {
        const ref = await session.pds.createRecord(ARTICLE_COLLECTION, draft.rkey, record);
        await this.markPublished(draft, ref);
        return { ok: true as const, alreadyPublished: false, uri: ref.uri, cid: ref.cid, rkey: draft.rkey };
      } catch (error) {
        if (error instanceof OutcomeUnknownError) return this.recheckCreate(draft, session, error);
        const r = errorResult(error);
        r.error.message += ` The record was not created. ${BLOB_ORPHAN_NOTE}`;
        return r;
      }
    } catch (error) {
      return errorResult(error);
    }
  }

  private async recheckCreate(draft: ArticleDraft, session: ActiveSession, original: Error) {
    try {
      const after = await session.pds.getRecord(ARTICLE_COLLECTION, draft.rkey);
      if (after && recordMatchesDraft(after.value, draft)) {
        await this.markPublished(draft, after);
        return { ok: true as const, alreadyPublished: false, recovered: true, uri: after.uri, cid: after.cid, rkey: draft.rkey };
      }
      if (!after) {
        return fail(
          "publish_failed",
          `${original.message}. Re-checked rkey ${draft.rkey}: no record exists, so nothing was published. It is safe to call publish_article again. ${BLOB_ORPHAN_NOTE}`,
        );
      }
      return fail("conflict", `${original.message}. A different record now exists at ${after.uri}.`);
    } catch {
      return fail(
        "outcome_unknown",
        `${original.message}. Could not confirm whether the article was published. Call publish_article again with the same draftId: it checks rkey ${draft.rkey} first and will not publish twice.`,
      );
    }
  }

  async publishUpdate(draftId: string) {
    const loaded = await this.loadForPublish(draftId, "update").catch((e) => ({ fail: errorResult(e) }));
    if (loaded.fail) return loaded.fail;
    const { draft, session } = loaded;
    const update = draft.update!;
    try {
      const current = await session.pds.getRecord(ARTICLE_COLLECTION, draft.rkey);
      if (!current) return fail("conflict", `${update.uri} no longer exists. Nothing was written.`);
      if (current.cid !== update.expectedCid) {
        if (recordMatchesDraft(current.value, draft)) {
          await this.markPublished(draft, current);
          return { ok: true as const, alreadyApplied: true, uri: current.uri, cid: current.cid, rkey: draft.rkey };
        }
        return fail(
          "conflict",
          `The article changed since prepare_update (expected CID ${update.expectedCid}, now ${current.cid}). Nothing was overwritten. Run prepare_update again.`,
        );
      }
      if (recordMatchesDraft(current.value, draft)) {
        return { ok: true as const, unchanged: true, uri: current.uri, cid: current.cid, rkey: draft.rkey };
      }

      let uploaded: Map<string, BlobRefJson>;
      try {
        uploaded = await this.uploadImages(draft, session);
      } catch (error) {
        const r = errorResult(error);
        r.error.message += ` Nothing was updated. ${BLOB_ORPHAN_NOTE}`;
        return r;
      }
      const record = buildRecord(draft, uploaded);
      try {
        const ref = await session.pds.putRecord(ARTICLE_COLLECTION, draft.rkey, record, update.expectedCid);
        await this.markPublished(draft, ref);
        return { ok: true as const, alreadyApplied: false, uri: ref.uri, cid: ref.cid, rkey: draft.rkey };
      } catch (error) {
        if (error instanceof ConflictError) {
          return fail(
            "conflict",
            `The article changed concurrently (swapRecord ${update.expectedCid} rejected). Nothing was overwritten. Run prepare_update again. ${BLOB_ORPHAN_NOTE}`,
          );
        }
        if (error instanceof OutcomeUnknownError) {
          try {
            const after = await session.pds.getRecord(ARTICLE_COLLECTION, draft.rkey);
            if (after && recordMatchesDraft(after.value, draft)) {
              await this.markPublished(draft, after);
              return { ok: true as const, alreadyApplied: false, recovered: true, uri: after.uri, cid: after.cid, rkey: draft.rkey };
            }
            if (after && after.cid === update.expectedCid) {
              return fail("publish_failed", `${error.message}. The article is unchanged; it is safe to call publish_update again.`);
            }
          } catch {
            // fall through
          }
          return fail(
            "outcome_unknown",
            `${error.message}. Could not confirm the update. Call publish_update again with the same draftId; it re-checks the CID first.`,
          );
        }
        const r = errorResult(error);
        r.error.message += ` The article was not updated. ${BLOB_ORPHAN_NOTE}`;
        return r;
      }
    } catch (error) {
      return errorResult(error);
    }
  }

  async announceArticle(input: { uri: string; text?: string }) {
    try {
      const session = await this.deps.auth.session();
      if (!scopeCovers(session.scope, ANNOUNCE_SCOPE)) {
        return fail(
          "missing_scope",
          `Bluesky posting was not authorized. Run "${LOGIN_COMMAND} --with-announce" in a terminal to grant ${ANNOUNCE_SCOPE}, then retry.`,
        );
      }
      const parsed = parseArticleUri(input.uri ?? "");
      if (!parsed || parsed.collection !== ARTICLE_COLLECTION) {
        return fail("invalid_input", `uri must be at://<your DID>/${ARTICLE_COLLECTION}/<rkey>.`);
      }
      if (parsed.authority !== session.did && parsed.authority !== session.handle) {
        return fail("forbidden_repo", "Only your own articles can be announced.");
      }
      const article = await session.pds.getRecord(ARTICLE_COLLECTION, parsed.rkey);
      if (!article) return fail("not_found", `No article at ${input.uri}.`);
      const title = String((article.value as { title?: unknown }).title ?? "");

      const base = (this.env.WADACHI_WEB_URL || DEFAULT_WEB_URL).replace(/\/$/, "");
      const link = `${base}/article/${session.did}/${parsed.rkey}`;
      const intro = input.text?.trim() || `New article: ${title}`;
      const budget = 300 - graphemeLength(link) - 1;
      const text = `${truncateGraphemes(intro, budget)}\n${link}`;
      const byteStart = Buffer.byteLength(text.slice(0, text.length - link.length), "utf8");
      const record = {
        $type: BSKY_POST_COLLECTION,
        text,
        facets: [
          {
            index: { byteStart, byteEnd: byteStart + Buffer.byteLength(link, "utf8") },
            features: [{ $type: "app.bsky.richtext.facet#link", uri: link }],
          },
        ],
        createdAt: this.now().toISOString(),
      };
      const ref = await session.pds.createRecord(BSKY_POST_COLLECTION, generateTid(this.now().getTime()), record);
      return { ok: true as const, uri: ref.uri, cid: ref.cid, text, articleUri: article.uri };
    } catch (error) {
      return errorResult(error);
    }
  }
}
