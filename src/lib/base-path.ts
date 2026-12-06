/**
 * Deployment base path shared by next.config.ts and client code.
 *
 * - Default (local / Vercel): served at the domain root, base path is "".
 * - GitHub Pages project site: served under "/ScholarView".
 *
 * next.config.ts re-exports the normalized value through `env`, so the client
 * always sees exactly the basePath Next was built with.
 */

export function normalizeBasePath(raw: string | undefined | null): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === "/") return "";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, "");
}

export const BASE_PATH = normalizeBasePath(process.env.NEXT_PUBLIC_BASE_PATH);

/**
 * True when built as a static export (GitHub Pages). Dynamic article routes do
 * not exist there, so internal navigation uses the query-string article pages.
 */
export const IS_STATIC_EXPORT = process.env.NEXT_PUBLIC_STATIC_EXPORT === "1";

/**
 * Prefix an app-relative path ("/foo") with the base path. Use only for raw
 * URLs (window.location, fetch, absolute links). Next's <Link> and router add
 * basePath automatically — do not pass their hrefs through this.
 */
export function withBasePath(path: string, basePath: string = BASE_PATH): string {
  if (!basePath || !path.startsWith("/")) return path;
  if (path === basePath || path.startsWith(`${basePath}/`)) return path;
  return `${basePath}${path}`;
}

/** Remove the base path from a pathname, returning an app-relative path. */
export function stripBasePath(pathname: string, basePath: string = BASE_PATH): string {
  if (!basePath) return pathname;
  if (pathname === basePath) return "/";
  if (pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length);
  return pathname;
}

/** Absolute URL of the app root in the browser, e.g. https://host/ScholarView */
export function getAppBaseUrl(): string {
  return `${window.location.origin}${BASE_PATH}`;
}
