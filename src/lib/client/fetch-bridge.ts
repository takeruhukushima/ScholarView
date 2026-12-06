"use client";

import { BASE_PATH, withBasePath } from "@/lib/base-path";
import { handleClientApiRequest } from "@/lib/client/api";

let installed = false;

/**
 * App code calls the in-browser API as `fetch("/api/...")`. On a subpath
 * deployment (GitHub Pages: /ScholarView) that would resolve to the domain
 * root, so app-relative /api URLs get the base path prepended exactly once
 * (already-prefixed URLs are left alone). Everything else passes through.
 */
export function resolveAppApiInput(
  input: RequestInfo | URL,
  basePath: string = BASE_PATH,
): RequestInfo | URL {
  if (!basePath || typeof input !== "string") return input;
  if (input === "/api" || input.startsWith("/api/") || input.startsWith("/api?")) {
    return withBasePath(input, basePath);
  }
  return input;
}

export function installClientFetchBridge(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const resolved = resolveAppApiInput(input);
    try {
      const intercepted = await handleClientApiRequest(resolved, init, originalFetch);
      if (intercepted) return intercepted;
    } catch {
      // Fall through to native fetch on bridge errors.
    }
    return originalFetch(resolved, init);
  };
}
