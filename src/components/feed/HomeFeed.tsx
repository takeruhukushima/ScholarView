"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { ArticleCard } from "@/components/feed/ArticleCard";
import { buildArticlePath } from "@/lib/articles/uri";
import { initializeAuth } from "@/lib/auth/browser";
import { installClientFetchBridge } from "@/lib/client/fetch-bridge";
import { loadGlobalFeed, type FeedItem } from "@/lib/feed/global-feed";

export const WORKSPACE_PATH = "/workspace";

/** True when the URL carries an OAuth authorization response (query or fragment). */
export function isOAuthCallbackUrl(search: string, hash: string): boolean {
  const looksLikeCallback = (params: URLSearchParams) =>
    params.has("state") && (params.has("code") || params.has("error"));
  return (
    looksLikeCallback(new URLSearchParams(search)) ||
    looksLikeCallback(new URLSearchParams(hash.replace(/^#/, "")))
  );
}

type FeedState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: FeedItem[] };

function feedReady(result: { items: FeedItem[] }): FeedState {
  return { status: "ready", items: result.items };
}

function feedFailed(error: unknown): FeedState {
  return {
    status: "error",
    message: error instanceof Error ? error.message : "Failed to load articles",
  };
}

function coAuthorLine(item: FeedItem): string | undefined {
  const names = item.authors.map((a) => a.name?.trim()).filter(Boolean);
  if (names.length <= 1) return undefined;
  return names.join(", ");
}

export function HomeFeed() {
  const router = useRouter();
  const [feed, setFeed] = useState<FeedState>({ status: "loading" });
  const [handle, setHandle] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);

  const retry = useCallback(() => {
    setFeed({ status: "loading" });
    void loadGlobalFeed({ force: true }).then(feedReady, feedFailed).then(setFeed);
  }, []);

  useEffect(() => {
    let cancelled = false;
    installClientFetchBridge();

    // Redirect branches leave the feed in its loading skeleton until navigation.
    // `/` used to be the workspace: keep `/?fileId=…` deep links working.
    const search = window.location.search;
    const fileId = new URLSearchParams(search).get("fileId");
    if (fileId) {
      router.replace(`${WORKSPACE_PATH}?fileId=${encodeURIComponent(fileId)}`);
      return;
    }

    // The OAuth redirect_uri is the app root. Finish the sign-in here, then
    // continue to the workspace (sign-in always starts from a writing screen).
    if (isOAuthCallbackUrl(search, window.location.hash)) {
      void initializeAuth()
        .catch(() => null)
        .finally(() => {
          if (!cancelled) router.replace(WORKSPACE_PATH);
        });
      return () => {
        cancelled = true;
      };
    }

    // Reading never requires a session; this only personalises the header.
    void initializeAuth()
      .then((auth) => {
        if (cancelled) return;
        setSignedIn(Boolean(auth.did));
        setHandle(auth.handle);
      })
      .catch(() => {
        // Signed-out reading still works.
      });

    // Initial state is already "loading"; only the result is written back.
    void loadGlobalFeed()
      .then(feedReady, feedFailed)
      .then((next) => {
        if (!cancelled) setFeed(next);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top_right,_#EEF2FF_0%,_#F8FAFC_45%)]">
      <header className="sticky top-0 z-10 border-b border-slate-200/70 bg-white/85 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/" className="flex min-w-0 items-baseline gap-2">
            <span className="text-lg font-bold tracking-tight text-slate-900">Wadachi</span>
            <span className="hidden truncate text-xs text-slate-500 sm:inline">
              Read and write research on AT Protocol
            </span>
          </Link>
          <nav className="flex shrink-0 items-center gap-2">
            {signedIn && handle ? (
              <span className="hidden text-xs text-slate-500 sm:inline">@{handle}</span>
            ) : null}
            <Link
              href={WORKSPACE_PATH}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              {signedIn ? "Write" : "Sign in to write"}
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Latest articles</h1>
            <p className="text-sm text-slate-500">New articles from every author on Wadachi</p>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <Link href={WORKSPACE_PATH} className="font-medium text-indigo-700 hover:underline">
              My workspace →
            </Link>
          </div>
        </div>

        {feed.status === "loading" ? (
          <ul className="space-y-3" aria-busy="true" aria-label="Loading articles">
            {[0, 1, 2].map((i) => (
              <li key={i} className="h-32 animate-pulse rounded-xl border border-slate-200 bg-white/70" />
            ))}
          </ul>
        ) : feed.status === "error" ? (
          <div className="rounded-xl border border-red-200 bg-white p-5 text-sm text-red-700">
            <p>Could not load the article feed: {feed.message}</p>
            <button
              type="button"
              onClick={retry}
              className="mt-3 rounded-md border border-red-200 px-3 py-1.5 font-medium hover:bg-red-50"
            >
              Try again
            </button>
          </div>
        ) : feed.items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
            <p>No published articles yet.</p>
            <Link href={WORKSPACE_PATH} className="mt-2 inline-block font-medium text-indigo-700 hover:underline">
              Write the first one →
            </Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {feed.items.map((item) => (
              <li key={item.uri}>
                <ArticleCard
                  href={buildArticlePath(item.did, item.rkey)}
                  title={item.title}
                  authorName={item.author.displayName ?? item.author.handle ?? item.did}
                  handle={item.author.handle}
                  avatar={item.author.avatar}
                  createdAt={item.createdAt}
                  excerpt={item.excerpt}
                  coAuthors={coAuthorLine(item)}
                />
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
