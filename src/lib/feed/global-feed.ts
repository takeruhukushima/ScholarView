/**
 * Cross-author article feed for the top page (v1, no AppView).
 *
 * Discovery uses only public, unauthenticated APIs:
 *   1. relay  com.atproto.sync.listReposByCollection  → DIDs that have sci.peer.article
 *   2. DID Document (plc.directory / did:web)          → each DID's PDS
 *   3. PDS    com.atproto.repo.listRecords              → current (non-deleted) articles
 *   4. AppView app.bsky.actor.getProfiles (public)      → display name / handle / avatar
 *
 * Everything is bounded by FEED_LIMITS. Per-repo failures are skipped quietly so
 * one broken PDS never blanks the whole feed. When the number of publishing
 * repos outgrows these limits, this must move to an AppView (Jetstream-fed index).
 */

import { ARTICLE_COLLECTION } from "@/lib/articles/uri";
import { parseArticleValue } from "@/lib/articles/record";
import type { ArticleBlock } from "@/lib/articles/blocks";
import { resolvePdsEndpoint } from "@/lib/atproto/did";
import type { ArticleAuthor } from "@/lib/types";

export const FEED_LIMITS = {
  /** Max repos (authors) scanned from the relay per load. */
  maxRepos: 100,
  /** Max records fetched per repo (listRecords returns newest rkeys first). */
  perRepo: 20,
  /** Max cards shown on the top page. */
  display: 50,
  /** Parallel per-repo fetches. */
  concurrency: 8,
  /** Per-request timeout. */
  requestTimeoutMs: 8_000,
  /** How long a fetched feed is reused before re-scanning. */
  cacheTtlMs: 5 * 60_000,
  /** Excerpt length in characters. */
  excerptLength: 160,
} as const;

export const FEED_ENDPOINTS = {
  relay: "https://bsky.network",
  publicAppView: "https://public.api.bsky.app",
} as const;

const PROFILE_BATCH = 25; // app.bsky.actor.getProfiles max actors per call
const RELAY_PAGE = 500;

export interface FeedAuthorProfile {
  did: string;
  handle: string | null;
  displayName: string | null;
  avatar: string | null;
}

export interface FeedItem {
  uri: string;
  did: string;
  rkey: string;
  title: string;
  createdAt: string;
  excerpt: string;
  authors: ArticleAuthor[];
  author: FeedAuthorProfile;
}

export interface GlobalFeedResult {
  items: FeedItem[];
  scannedRepos: number;
  failedRepos: number;
  fetchedAt: number;
}

type FetchLike = typeof fetch;

// ---------------------------------------------------------------- helpers ---

async function fetchJson(fetchImpl: FetchLike, url: string): Promise<unknown> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), FEED_LIMITS.requestTimeoutMs)
    : null;
  try {
    const res = await fetchImpl(url, { cache: "no-store", signal: controller?.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function rkeyFromUri(uri: string): string | null {
  const parts = uri.replace(/^at:\/\//, "").split("/");
  return parts.length === 3 && parts[1] === ARTICLE_COLLECTION ? parts[2] : null;
}

function timeOf(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/** Strip the most common Markdown / LaTeX markup for a plain-text preview. */
function toPlainText(source: string): string {
  return source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\\\[[\s\S]*?\\\]/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\\(?:cite[tp]?|ref|label|eqref)\{[^}]*\}/g, " ")
    .replace(/\[@[^\]]*\]/g, " ")
    .replace(/\\[a-zA-Z]+\*?(\{([^}]*)\})?/g, "$2")
    .replace(/\$([^$]*)\$/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Plain-text excerpt from the first block that has body text (falls back to
 * the first block's heading). Truncated to `maxLength` with an ellipsis.
 */
export function buildExcerpt(
  blocks: ArticleBlock[],
  maxLength: number = FEED_LIMITS.excerptLength,
): string {
  let text = "";
  for (const block of blocks) {
    text = toPlainText(block.content ?? "");
    if (text) break;
  }
  if (!text && blocks[0]) text = toPlainText(blocks[0].heading ?? "");
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trimEnd()}…`;
}

// ------------------------------------------------------------- discovery ---

export async function listArticleRepos(
  fetchImpl: FetchLike,
  maxRepos: number = FEED_LIMITS.maxRepos,
): Promise<string[]> {
  const dids: string[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({
      collection: ARTICLE_COLLECTION,
      limit: String(Math.min(RELAY_PAGE, maxRepos)),
    });
    if (cursor) query.set("cursor", cursor);
    const data = (await fetchJson(
      fetchImpl,
      `${FEED_ENDPOINTS.relay}/xrpc/com.atproto.sync.listReposByCollection?${query}`,
    )) as { repos?: Array<{ did?: unknown }>; cursor?: unknown };
    for (const repo of data.repos ?? []) {
      if (typeof repo?.did === "string" && repo.did.startsWith("did:") && !seen.has(repo.did)) {
        seen.add(repo.did);
        dids.push(repo.did);
        if (dids.length >= maxRepos) return dids;
      }
    }
    cursor = typeof data.cursor === "string" && data.cursor ? data.cursor : undefined;
  } while (cursor);
  return dids;
}

type RepoArticle = Omit<FeedItem, "author">;

export async function listRepoArticles(
  fetchImpl: FetchLike,
  did: string,
  perRepo: number = FEED_LIMITS.perRepo,
): Promise<RepoArticle[]> {
  const pds = await resolvePdsEndpoint(did, fetchImpl);
  if (!pds) throw new Error(`No PDS for ${did}`);
  const query = new URLSearchParams({
    repo: did,
    collection: ARTICLE_COLLECTION,
    limit: String(perRepo),
  });
  const data = (await fetchJson(
    fetchImpl,
    `${pds}/xrpc/com.atproto.repo.listRecords?${query}`,
  )) as { records?: Array<{ uri?: unknown; value?: unknown }> };

  const articles: RepoArticle[] = [];
  for (const record of data.records ?? []) {
    if (typeof record?.uri !== "string") continue;
    const rkey = rkeyFromUri(record.uri);
    // Only trust records that actually live in this repo.
    if (!rkey || !record.uri.startsWith(`at://${did}/`)) continue;
    const parsed = parseArticleValue(record.value);
    if (!parsed) continue; // broken / incomplete record → skip
    articles.push({
      uri: record.uri,
      did,
      rkey,
      title: parsed.title,
      createdAt: parsed.createdAt,
      excerpt: buildExcerpt(parsed.blocks),
      authors: parsed.authors,
    });
  }
  return articles;
}

export async function fetchProfiles(
  fetchImpl: FetchLike,
  dids: string[],
): Promise<Map<string, FeedAuthorProfile>> {
  const profiles = new Map<string, FeedAuthorProfile>();
  const batches: string[][] = [];
  for (let i = 0; i < dids.length; i += PROFILE_BATCH) {
    batches.push(dids.slice(i, i + PROFILE_BATCH));
  }
  await mapWithConcurrency(batches, FEED_LIMITS.concurrency, async (batch) => {
    try {
      const query = new URLSearchParams();
      for (const did of batch) query.append("actors", did);
      const data = (await fetchJson(
        fetchImpl,
        `${FEED_ENDPOINTS.publicAppView}/xrpc/app.bsky.actor.getProfiles?${query}`,
      )) as { profiles?: Array<Record<string, unknown>> };
      for (const p of data.profiles ?? []) {
        if (typeof p.did !== "string") continue;
        const handle = typeof p.handle === "string" && p.handle !== "handle.invalid" ? p.handle : null;
        profiles.set(p.did, {
          did: p.did,
          handle,
          displayName: typeof p.displayName === "string" && p.displayName.trim() ? p.displayName.trim() : null,
          avatar: typeof p.avatar === "string" ? p.avatar : null,
        });
      }
    } catch {
      // Profile lookup is best-effort; cards fall back to record authors / DID.
    }
  });
  return profiles;
}

/** Profile for a card: AppView profile, else the matching record author, else the DID. */
export function resolveAuthorProfile(
  did: string,
  authors: ArticleAuthor[],
  profile: FeedAuthorProfile | undefined,
): FeedAuthorProfile {
  const recordAuthor =
    authors.find((a) => a.did === did && a.name?.trim()) ?? authors.find((a) => a.name?.trim());
  return {
    did,
    handle: profile?.handle ?? null,
    displayName: profile?.displayName ?? recordAuthor?.name?.trim() ?? null,
    avatar: profile?.avatar ?? null,
  };
}

/** Merge per-repo article lists newest-first, de-duplicated by URI, capped. */
export function mergeFeed(
  lists: RepoArticle[][],
  limit: number = FEED_LIMITS.display,
): RepoArticle[] {
  const byUri = new Map<string, RepoArticle>();
  for (const list of lists) for (const item of list) byUri.set(item.uri, item);
  return [...byUri.values()]
    .sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt) || b.uri.localeCompare(a.uri))
    .slice(0, limit);
}

export async function fetchGlobalFeed(
  fetchImpl: FetchLike = fetch,
  now: () => number = Date.now,
): Promise<GlobalFeedResult> {
  const dids = await listArticleRepos(fetchImpl);
  let failedRepos = 0;
  const lists = await mapWithConcurrency(dids, FEED_LIMITS.concurrency, async (did) => {
    try {
      return await listRepoArticles(fetchImpl, did);
    } catch {
      failedRepos += 1;
      return [];
    }
  });
  const merged = mergeFeed(lists);
  const profiles = await fetchProfiles(fetchImpl, [...new Set(merged.map((a) => a.did))]);
  return {
    items: merged.map((a) => ({
      ...a,
      author: resolveAuthorProfile(a.did, a.authors, profiles.get(a.did)),
    })),
    scannedRepos: dids.length,
    failedRepos,
    fetchedAt: now(),
  };
}

// ----------------------------------------------------------------- cache ---
// Short-lived cache so revisiting the top page does not re-scan every repo.
// Memory + sessionStorage only (per tab, expires with FEED_LIMITS.cacheTtlMs);
// deliberately kept out of the workspace IndexedDB schema.

const CACHE_KEY = "wadachi:global-feed:v1";
let memoryCache: GlobalFeedResult | null = null;
let inFlight: Promise<GlobalFeedResult> | null = null;

function isFresh(entry: GlobalFeedResult | null, nowMs: number): entry is GlobalFeedResult {
  return !!entry && nowMs - entry.fetchedAt >= 0 && nowMs - entry.fetchedAt < FEED_LIMITS.cacheTtlMs;
}

function readSessionCache(): GlobalFeedResult | null {
  try {
    const raw = window.sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GlobalFeedResult;
    return Array.isArray(parsed?.items) && typeof parsed.fetchedAt === "number" ? parsed : null;
  } catch {
    return null;
  }
}

function writeSessionCache(entry: GlobalFeedResult): void {
  try {
    window.sessionStorage.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Storage full / unavailable: memory cache still applies.
  }
}

export function invalidateGlobalFeedCache(): void {
  memoryCache = null;
  try {
    window.sessionStorage.removeItem(CACHE_KEY);
  } catch {
    // ignore
  }
}

export async function loadGlobalFeed(options?: {
  force?: boolean;
  fetchImpl?: FetchLike;
  now?: () => number;
}): Promise<GlobalFeedResult> {
  const now = options?.now ?? Date.now;
  if (!options?.force) {
    if (isFresh(memoryCache, now())) return memoryCache;
    const stored = typeof window !== "undefined" ? readSessionCache() : null;
    if (isFresh(stored, now())) {
      memoryCache = stored;
      return stored;
    }
    if (inFlight) return inFlight;
  }
  const request = fetchGlobalFeed(options?.fetchImpl ?? fetch, now).then((result) => {
    memoryCache = result;
    if (typeof window !== "undefined") writeSessionCache(result);
    return result;
  });
  inFlight = request;
  try {
    return await request;
  } finally {
    if (inFlight === request) inFlight = null;
  }
}
