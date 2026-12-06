"use client";

// Server builds only (registered via pageExtensions in next.config.ts).
// The GitHub Pages static export uses src/app/article/page.tsx instead.

import { useParams } from "next/navigation";

import { ArticlePageView } from "@/components/article/ArticlePageView";
import { safeDecodeRouteParam } from "@/lib/articles/uri";

export default function ArticlePage() {
  const params = useParams<{ did: string; rkey: string }>();
  // Double decode for DIDs that arrive encoded twice (some mobile share contexts).
  const did = safeDecodeRouteParam(params?.did ?? "", 2);
  const rkey = safeDecodeRouteParam(params?.rkey ?? "", 2);
  return <ArticlePageView did={did} rkey={rkey} />;
}
