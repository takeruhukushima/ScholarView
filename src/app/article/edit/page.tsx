"use client";

// Static article editor route: /article/edit/?did=<did>&rkey=<rkey>
// See src/app/article/page.tsx.

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { ArticleEditPageView } from "@/components/article/ArticleEditPageView";

function ArticleEditQueryRoute() {
  const searchParams = useSearchParams();
  const did = searchParams.get("did") ?? "";
  const rkey = searchParams.get("rkey") ?? "";
  // Keyed so switching articles remounts the view, like distinct dynamic
  // segments do on server builds (no stale state from the previous article).
  return <ArticleEditPageView key={`${did}/${rkey}`} did={did} rkey={rkey} />;
}

export default function ArticleEditQueryPage() {
  return (
    <Suspense fallback={null}>
      <ArticleEditQueryRoute />
    </Suspense>
  );
}
