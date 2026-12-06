"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { ArticleCard } from "@/components/feed/ArticleCard";
import { buildArticlePath, extractDidAndRkey } from "@/lib/articles/uri";
import { installClientFetchBridge } from "@/lib/client/fetch-bridge";
import type { ArticleSummary } from "@/lib/types";
import { useRouter } from "next/navigation";

function useArticleSearch(initialQuery = "") {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function search(nextQuery = query) {
    const directTarget = extractDidAndRkey(nextQuery);
    if (directTarget) {
      router.push(buildArticlePath(directTarget.did, directTarget.rkey));
      return;
    }

    setLoading(true);
    setError(null);
    try {
      installClientFetchBridge();
      const qs = nextQuery.trim() ? `?q=${encodeURIComponent(nextQuery.trim())}` : "";
      const response = await fetch(`/api/articles${qs}`, { cache: "no-store" });
      const data = (await response.json()) as {
        success?: boolean;
        articles?: ArticleSummary[];
        error?: string;
      };
      if (!response.ok || !data.success || !Array.isArray(data.articles)) {
        throw new Error(data.error ?? "Failed to load articles");
      }
      setArticles(data.articles);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load articles");
    } finally {
      setLoading(false);
    }
  }

  return {
    query,
    setQuery,
    loading,
    articles,
    error,
    search,
  };
}

export default function ArticlesPage() {
  const { query, setQuery, loading, articles, error, search } = useArticleSearch();
  const resultLabel = useMemo(() => `${articles.length} result(s)`, [articles.length]);

  useEffect(() => {
    // The workspace sidebar links here as /articles?q=…
    const initial = new URLSearchParams(window.location.search).get("q") ?? "";
    setQuery(initial);
    void search(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_right,_#E9F4FF_0%,_#F8FAFC_45%)] p-4 md:p-6">
      <div className="mx-auto max-w-5xl rounded-xl border bg-white p-4 shadow-sm md:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Search articles</h1>
            <p className="text-sm text-slate-500">
              Search articles indexed on this device. For every author&apos;s latest articles, see
              the home feed.
            </p>
          </div>
          <div className="flex gap-2">
            <Link href="/" className="rounded-md border px-3 py-1.5 text-sm hover:bg-slate-50">
              Home feed
            </Link>
            <Link href="/workspace" className="rounded-md border px-3 py-1.5 text-sm hover:bg-slate-50">
              Workspace
            </Link>
          </div>
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void search(query);
          }}
          className="mb-4 flex gap-2"
        >
          <input
            type="search"
            name="q"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search title or content..."
            className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[#0085FF]"
          />
          <button
            type="submit"
            className="rounded-md bg-[#0085FF] px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            disabled={loading}
          >
            {loading ? "Searching..." : "Search"}
          </button>
        </form>

        {error ? <p className="mb-3 text-sm text-red-600">{error}</p> : null}
        <p className="mb-3 text-xs text-slate-500">{resultLabel}</p>

        {articles.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-slate-500">
            No articles found.
          </p>
        ) : (
          <ul className="space-y-2">
            {articles.map((article) => (
              <li key={article.uri}>
                <ArticleCard
                  href={buildArticlePath(article.did, article.rkey)}
                  title={article.title}
                  authorName={
                    article.authors?.find((a) => a.name?.trim())?.name ??
                    article.handle ??
                    article.authorDid
                  }
                  handle={article.handle}
                  createdAt={article.createdAt}
                  coAuthors={
                    article.authors?.length > 1
                      ? article.authors.map((a) => a.name || a.did).join(", ")
                      : undefined
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
