import { AtUri } from "@atproto/syntax";

import { BASE_PATH, IS_STATIC_EXPORT } from "@/lib/base-path";

export const ARTICLE_COLLECTION = "sci.peer.article";

// Minori-owned collections (schema unchanged; ScholarView interoperates).
export const PAPER_COLLECTION = "pub.paper.collection";
export const PAPER_REFERENCE = "pub.paper.reference";
export const PAPER_COLLECTION_ITEM = "pub.paper.collectionItem";

// ScholarView-owned: workspace placement for a pub.paper.collection.
export const WORKSPACE_PROJECT = "sci.peer.workspaceProject";

/**
 * Get the public base URL of the application, including the deployment base
 * path (e.g. "https://takeruhukushima.github.io/ScholarView"). No trailing slash.
 * Prioritizes NEXT_PUBLIC_PUBLIC_URL, then the current origin + base path in the
 * browser, and finally falls back to the production URL.
 */
export function getPublicBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_PUBLIC_URL) {
    return process.env.NEXT_PUBLIC_PUBLIC_URL.replace(/\/+$/, "");
  }
  if (typeof window !== "undefined") {
    return `${window.location.origin}${BASE_PATH}`;
  }
  return "https://scholar-view.vercel.app";
}

export function buildArticleUri(did: string, rkey: string): string {
  return `at://${did}/${ARTICLE_COLLECTION}/${rkey}`;
}

/**
 * Canonical, shareable article path. This format is what gets published in
 * announcement posts and must stay stable on every deployment. On GitHub Pages
 * it is served by 404.html, which forwards to the static query route.
 */
export function buildCanonicalArticlePath(did: string, rkey: string): string {
  return `/article/${did}/${rkey}`;
}

function buildStaticArticleQueryPath(route: string, did: string, rkey: string): string {
  const params = new URLSearchParams({ did, rkey });
  return `${route}?${params.toString()}`;
}

/**
 * Internal navigation path for <Link>/router (Next adds basePath itself).
 * Static exports have no dynamic routes, so they use the query-string page.
 */
export function buildArticlePath(did: string, rkey: string): string {
  if (IS_STATIC_EXPORT) return buildStaticArticleQueryPath("/article/", did, rkey);
  return buildCanonicalArticlePath(did, rkey);
}

export function buildArticleEditPath(did: string, rkey: string): string {
  if (IS_STATIC_EXPORT) return buildStaticArticleQueryPath("/article/edit/", did, rkey);
  return `/article/${did}/${rkey}/edit`;
}

/** Join an app-relative path onto a base URL without dropping its pathname. */
function joinPublicUrl(baseUrl: string, path: string): URL {
  return new URL(`${baseUrl.replace(/\/+$/, "")}${path}`);
}

export function buildScholarViewArticleUrl(
  did: string,
  rkey: string,
  quote?: string,
): string {
  return buildArticleUrl(getPublicBaseUrl(), did, rkey, quote);
}

export function buildArticleUrl(
  publicUrl: string,
  did: string,
  rkey: string,
  quote?: string,
): string {
  const url = joinPublicUrl(publicUrl, buildCanonicalArticlePath(did, rkey));
  if (quote) {
    url.searchParams.set("quote", quote);
  }
  return url.toString();
}

/**
 * Raw (still URL-encoded) did/rkey segments of an article URL pathname:
 * "/article/<did>/<rkey>" at the root or under one base-path segment
 * ("/ScholarView/article/<did>/<rkey>").
 */
export function matchArticlePathSegments(
  pathname: string,
): { did: string; rkey: string } | null {
  const parts = pathname.split("/").filter(Boolean);
  const index = parts.indexOf("article");
  if (index < 0 || index > 1) return null;
  const did = parts[index + 1];
  const rkey = parts[index + 2];
  if (!did || !rkey || did === "edit") return null;
  return { did, rkey };
}

export function buildBskyPostUrl(uri: string): string | null {
  try {
    const atUri = new AtUri(uri);
    if (atUri.collection !== "app.bsky.feed.post") return null;
    return `https://bsky.app/profile/${atUri.hostname}/post/${atUri.rkey}`;
  } catch {
    return null;
  }
}

export function decodeRouteParam(value: string): string {
  return decodeURIComponent(value);
}

/**
 * Decode a did/rkey route value up to `times` times, stopping (instead of
 * throwing) on malformed input. Article routes tolerate double-encoded DIDs,
 * which some mobile share sheets produce.
 */
export function safeDecodeRouteParam(value: string, times = 1): string {
  let current = value;
  for (let i = 0; i < times; i += 1) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

export function parseArticleUri(uri: string): { did: string; rkey: string } | null {
  try {
    const atUri = new AtUri(uri);
    if (atUri.collection !== ARTICLE_COLLECTION) return null;
    return {
      did: atUri.hostname,
      rkey: atUri.rkey,
    };
  } catch {
    return null;
  }
}

export function extractQuoteFromExternalUri(uri: string): string | null {
  try {
    const url = new URL(uri);
    const quote = url.searchParams.get("quote");
    if (!quote) return null;
    return quote;
  } catch {
    return null;
  }
}

export function extractDidAndRkey(query: string): { did: string; rkey: string } | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("at://")) {
    return parseArticleUri(trimmed);
  }

  try {
    const url = new URL(trimmed);
    const fromPath = matchArticlePathSegments(url.pathname);
    if (fromPath) return fromPath;
    // Static (GitHub Pages) article URLs: /article/?did=...&rkey=...
    const did = url.searchParams.get("did");
    const rkey = url.searchParams.get("rkey");
    if (did && rkey && /\/article\/(edit\/)?$/.test(url.pathname)) {
      return { did, rkey };
    }
  } catch {
    return null;
  }

  return null;
}
