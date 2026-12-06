/**
 * Local drafts. Drafts never go to the PDS: creating a sci.peer.article record
 * IS publishing. Drafts live in the per-user data directory, one JSON file per
 * draft, mode 0600 in a 0700 directory. They never contain tokens or keys.
 */
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rawBlobCid, sha256Hex, stableStringify } from "../util/hash.js";
import type { ArticleBlock } from "./blocks.js";
import type { BibliographyEntry } from "./citations.js";
import type { ArticleAuthor, ArticleRecord, BlobRefJson } from "./validate.js";

export type LocalDraftImage = {
  kind: "local";
  /** Absolute local file path. Local only; never written to the record. */
  sourcePath: string;
  path: string;
  alt?: string;
  mimeType: string;
  size: number;
  /** CID the PDS will assign to these exact bytes (raw, sha2-256). */
  cid: string;
};

export type ExistingDraftImage = {
  kind: "existing";
  path: string;
  alt?: string;
  blob: BlobRefJson;
};

export type DraftImage = LocalDraftImage | ExistingDraftImage;

export type DraftContent = {
  title: string;
  authors: ArticleAuthor[];
  blocks: ArticleBlock[];
  bibliography: BibliographyEntry[];
  createdAt: string;
};

export type DraftUpdateInfo = {
  uri: string;
  expectedCid: string;
  diffSummary: string[];
};

export type DraftPublishResult = {
  uri: string;
  cid: string;
  rkey: string;
  publishedAt: string;
};

export type ArticleDraft = {
  schemaVersion: 1;
  draftId: string;
  kind: "create" | "update";
  /** Repo owner DID at prepare time. Publishing requires the same signed-in DID. */
  did: string;
  /** Record key, fixed at prepare time so publish is idempotent. */
  rkey: string;
  format: "markdown" | "tex";
  content: DraftContent;
  images: DraftImage[];
  citedKeys: string[];
  unresolvedCitations: string[];
  allowUnresolvedCitations: boolean;
  warnings: string[];
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  status: "prepared" | "published";
  update?: DraftUpdateInfo;
  published?: DraftPublishResult;
};

const DRAFT_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function newDraftId(): string {
  return randomUUID();
}

export function isDraftId(value: string): boolean {
  return DRAFT_ID_REGEX.test(value);
}

function imageCid(image: DraftImage): string {
  return image.kind === "local" ? image.cid : image.blob.ref.$link;
}

/**
 * Canonical comparable form of an article: what must match for a remote record
 * to be considered "the same publication" as a draft. Blobs are compared by CID.
 */
export function comparableFromDraft(draft: Pick<ArticleDraft, "content" | "images">) {
  return {
    title: draft.content.title,
    authors: draft.content.authors.map(normalizeAuthor),
    blocks: draft.content.blocks.map((b) => ({ level: b.level, heading: b.heading, content: b.content })),
    bibliography: draft.content.bibliography.map((e) => ({ key: e.key, rawBibtex: e.rawBibtex })),
    images: draft.images.map((i) => ({ path: i.path, alt: i.alt ?? null, cid: imageCid(i) })),
    createdAt: draft.content.createdAt,
  };
}

function normalizeAuthor(a: ArticleAuthor) {
  return { name: a.name, did: a.did ?? null, affiliation: a.affiliation ?? null };
}

/** Same comparable form from a record value read back from the PDS (JSON form). */
export function comparableFromRecord(value: unknown) {
  const v = (value ?? {}) as Record<string, unknown>;
  const arr = (x: unknown) => (Array.isArray(x) ? (x as Record<string, unknown>[]) : []);
  return {
    title: typeof v.title === "string" ? v.title : null,
    authors: arr(v.authors).map((a) => ({
      name: a.name ?? null,
      did: a.did ?? null,
      affiliation: a.affiliation ?? null,
    })),
    blocks: arr(v.blocks).map((b) => ({ level: b.level, heading: b.heading, content: b.content })),
    bibliography: arr(v.bibliography).map((e) => ({ key: e.key, rawBibtex: e.rawBibtex })),
    images: arr(v.images).map((i) => {
      const blob = (i.blob ?? {}) as { ref?: { $link?: unknown } };
      return { path: i.path ?? null, alt: i.alt ?? null, cid: blob.ref?.$link ?? null };
    }),
    createdAt: typeof v.createdAt === "string" ? v.createdAt : null,
  };
}

export function recordMatchesDraft(value: unknown, draft: Pick<ArticleDraft, "content" | "images">): boolean {
  return stableStringify(comparableFromRecord(value)) === stableStringify(comparableFromDraft(draft));
}

/** Hash over everything that determines what gets published. */
export function computeDraftHash(
  draft: Pick<
    ArticleDraft,
    "kind" | "did" | "rkey" | "content" | "images" | "allowUnresolvedCitations" | "update"
  >,
): string {
  return sha256Hex(
    stableStringify({
      kind: draft.kind,
      did: draft.did,
      rkey: draft.rkey,
      article: comparableFromDraft(draft),
      imageFiles: draft.images.map((i) =>
        i.kind === "local" ? { mimeType: i.mimeType, size: i.size } : { mimeType: i.blob.mimeType },
      ),
      allowUnresolvedCitations: draft.allowUnresolvedCitations,
      update: draft.update ? { uri: draft.update.uri, expectedCid: draft.update.expectedCid } : null,
    }),
  );
}

/** Build the public record. Local-only fields (sourcePath, local file paths) are never copied. */
export function buildRecord(draft: ArticleDraft, uploaded: Map<string, BlobRefJson>): ArticleRecord {
  const images = draft.images.map((image) => {
    const blob = image.kind === "existing" ? image.blob : uploaded.get(image.path);
    if (!blob) throw new Error(`image ${image.path} has not been uploaded`);
    return image.alt ? { path: image.path, alt: image.alt, blob } : { path: image.path, blob };
  });
  const record: ArticleRecord = {
    $type: "sci.peer.article",
    title: draft.content.title,
    authors: draft.content.authors.map((a) => {
      const out: ArticleAuthor = { name: a.name };
      if (a.did) out.did = a.did;
      if (a.affiliation) out.affiliation = a.affiliation;
      return out;
    }),
    blocks: draft.content.blocks.map((b) => ({ level: b.level, heading: b.heading, content: b.content })),
    createdAt: draft.content.createdAt,
  };
  if (draft.content.bibliography.length > 0) {
    record.bibliography = draft.content.bibliography.map((e) => ({ key: e.key, rawBibtex: e.rawBibtex }));
  }
  if (images.length > 0) record.images = images;
  return record;
}

export function localImageCid(bytes: Uint8Array): string {
  return rawBlobCid(bytes);
}

export interface DraftStore {
  save(draft: ArticleDraft): Promise<void>;
  load(draftId: string): Promise<ArticleDraft | null>;
  list(): Promise<ArticleDraft[]>;
  readonly location: string;
}

export class FileDraftStore implements DraftStore {
  readonly location: string;

  constructor(dataDir: string) {
    this.location = join(dataDir, "drafts");
  }

  private async ensureDir(): Promise<void> {
    await mkdir(this.location, { recursive: true, mode: 0o700 });
    await chmod(this.location, 0o700).catch(() => {});
  }

  private fileFor(draftId: string): string {
    if (!isDraftId(draftId)) throw new Error(`invalid draftId: ${draftId}`);
    return join(this.location, `${draftId}.json`);
  }

  async save(draft: ArticleDraft): Promise<void> {
    await this.ensureDir();
    const file = this.fileFor(draft.draftId);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(draft, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, file);
  }

  async load(draftId: string): Promise<ArticleDraft | null> {
    let raw: string;
    try {
      raw = await readFile(this.fileFor(draftId), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const parsed = JSON.parse(raw) as ArticleDraft;
    if (parsed.schemaVersion !== 1 || parsed.draftId !== draftId) {
      throw new Error(`draft ${draftId} is corrupted or from an unsupported version`);
    }
    return parsed;
  }

  async list(): Promise<ArticleDraft[]> {
    let names: string[];
    try {
      names = await readdir(this.location);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const drafts: ArticleDraft[] = [];
    for (const name of names) {
      const id = name.replace(/\.json$/, "");
      if (!name.endsWith(".json") || !isDraftId(id)) continue;
      const draft = await this.load(id).catch(() => null);
      if (draft) drafts.push(draft);
    }
    return drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
}
