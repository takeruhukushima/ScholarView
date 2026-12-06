"use client";

// Static article route: /article/?did=<did>&rkey=<rkey>
// Used for internal navigation on the GitHub Pages static export, and as the
// target of 404.html when a canonical /article/<did>/<rkey> URL is opened.

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { ArticlePageView } from "@/components/article/ArticlePageView";
import { safeDecodeRouteParam } from "@/lib/articles/uri";

function ArticleQueryRoute() {
  const searchParams = useSearchParams();
  // URLSearchParams already decoded once; one more pass keeps parity with the
  // dynamic route's tolerance for double-encoded DIDs.
  const did = safeDecodeRouteParam(searchParams.get("did") ?? "");
  const rkey = safeDecodeRouteParam(searchParams.get("rkey") ?? "");
  // Keyed so switching articles remounts the view, like distinct dynamic
  // segments do on server builds (no stale state from the previous article).
  return <ArticlePageView key={`${did}/${rkey}`} did={did} rkey={rkey} />;
}

export default function ArticleQueryPage() {
  return (
    <Suspense fallback={null}>
      <ArticleQueryRoute />
    </Suspense>
  );
}
