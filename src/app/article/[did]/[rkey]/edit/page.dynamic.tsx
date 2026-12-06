"use client";

// Server builds only (registered via pageExtensions in next.config.ts).
// The GitHub Pages static export uses src/app/article/edit/page.tsx instead.

import { useParams } from "next/navigation";

import { ArticleEditPageView } from "@/components/article/ArticleEditPageView";
import { safeDecodeRouteParam } from "@/lib/articles/uri";

export default function EditArticlePage() {
  const params = useParams<{ did: string; rkey: string }>();
  const did = safeDecodeRouteParam(params?.did ?? "");
  const rkey = safeDecodeRouteParam(params?.rkey ?? "");
  return <ArticleEditPageView did={did} rkey={rkey} />;
}
