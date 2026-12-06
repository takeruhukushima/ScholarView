import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  FEED_LIMITS,
  buildExcerpt,
  fetchGlobalFeed,
  invalidateGlobalFeedCache,
  listArticleRepos,
  loadGlobalFeed,
  mergeFeed,
  resolveAuthorProfile,
} from "../global-feed";
import { isOAuthCallbackUrl } from "@/components/feed/HomeFeed";

type Handler = (url: URL) => unknown | Response;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** fetch mock routed by `host + pathname`; unknown routes → 404. */
function mockFetch(routes: Record<string, Handler>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const handler = routes[`${url.host}${decodeURIComponent(url.pathname)}`];
    if (!handler) return jsonResponse({ error: "not found" }, 404);
    const result = handler(url);
    return result instanceof Response ? result : jsonResponse(result);
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

function plcDoc(pds: string) {
  return { service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: pds }] };
}

function articleRecord(did: string, rkey: string, title: string, createdAt: string, content = "Body text") {
  return {
    uri: `at://${did}/sci.peer.article/${rkey}`,
    cid: "bafy",
    value: {
      $type: "sci.peer.article",
      title,
      authors: [{ name: `${title} author`, did }],
      blocks: [{ level: 1, heading: "Intro", content }],
      createdAt,
    },
  };
}

const ALICE = "did:plc:alice";
const BOB = "did:plc:bob";
const CAROL = "did:web:carol.example";

function standardRoutes(overrides: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    "bsky.network/xrpc/com.atproto.sync.listReposByCollection": () => ({
      repos: [{ did: ALICE }, { did: BOB }, { did: CAROL }],
    }),
    [`plc.directory/${ALICE}`]: () => plcDoc("https://pds-a.example"),
    [`plc.directory/${BOB}`]: () => plcDoc("https://pds-b.example/"),
    "carol.example/.well-known/did.json": () => plcDoc("https://pds-c.example"),
    "pds-a.example/xrpc/com.atproto.repo.listRecords": () => ({
      records: [
        articleRecord(ALICE, "a2", "Alice newest", "2026-12-05T10:00:00.000Z"),
        articleRecord(ALICE, "a1", "Alice older", "2026-11-01T10:00:00.000Z"),
      ],
    }),
    "pds-b.example/xrpc/com.atproto.repo.listRecords": () => ({
      records: [articleRecord(BOB, "b1", "Bob middle", "2026-12-01T10:00:00.000Z")],
    }),
    "pds-c.example/xrpc/com.atproto.repo.listRecords": () => ({
      records: [articleRecord(CAROL, "c1", "Carol latest", "2026-12-06T01:00:00.000Z")],
    }),
    "public.api.bsky.app/xrpc/app.bsky.actor.getProfiles": () => ({
      profiles: [
        { did: ALICE, handle: "alice.test", displayName: "Alice A.", avatar: "https://cdn/a.jpg" },
        { did: BOB, handle: "bob.test" },
      ],
    }),
    ...overrides,
  };
}

describe("fetchGlobalFeed", () => {
  it("merges several repos newest-first with profiles attached", async () => {
    const fetchImpl = mockFetch(standardRoutes());
    const result = await fetchGlobalFeed(fetchImpl, () => 42);

    expect(result.items.map((i) => i.title)).toEqual([
      "Carol latest",
      "Alice newest",
      "Bob middle",
      "Alice older",
    ]);
    expect(result.scannedRepos).toBe(3);
    expect(result.failedRepos).toBe(0);
    expect(result.fetchedAt).toBe(42);

    const alice = result.items[1];
    expect(alice).toMatchObject({ did: ALICE, rkey: "a2", excerpt: "Body text" });
    expect(alice.author).toEqual({
      did: ALICE,
      handle: "alice.test",
      displayName: "Alice A.",
      avatar: "https://cdn/a.jpg",
    });
    // Bob has a profile without displayName → falls back to the record author name.
    expect(result.items[2].author).toMatchObject({ handle: "bob.test", displayName: "Bob middle author" });
  });

  it("skips failing repos quietly and still returns the rest", async () => {
    const fetchImpl = mockFetch(
      standardRoutes({
        "pds-b.example/xrpc/com.atproto.repo.listRecords": () => jsonResponse({ error: "down" }, 500),
        "carol.example/.well-known/did.json": () => jsonResponse({}, 404),
      }),
    );
    const result = await fetchGlobalFeed(fetchImpl);
    expect(result.items.map((i) => i.did)).toEqual([ALICE, ALICE]);
    expect(result.failedRepos).toBe(2);
  });

  it("drops broken records and records from other repos", async () => {
    const fetchImpl = mockFetch(
      standardRoutes({
        "pds-a.example/xrpc/com.atproto.repo.listRecords": () => ({
          records: [
            { uri: `at://${ALICE}/sci.peer.article/x1`, value: { title: "", blocks: [] } },
            { uri: `at://${ALICE}/sci.peer.article/x2`, value: "garbage" },
            { uri: 123, value: {} },
            articleRecord(BOB, "spoof", "Spoofed", "2026-12-06T09:00:00.000Z"),
            articleRecord(ALICE, "ok", "Valid", "2026-12-02T00:00:00.000Z"),
          ],
        }),
      }),
    );
    const result = await fetchGlobalFeed(fetchImpl);
    const aliceTitles = result.items.filter((i) => i.did === ALICE).map((i) => i.title);
    expect(aliceTitles).toEqual(["Valid"]);
    expect(result.items.some((i) => i.title === "Spoofed")).toBe(false);
  });

  it("falls back to record authors and DID when profile lookup fails", async () => {
    const fetchImpl = mockFetch(
      standardRoutes({
        "public.api.bsky.app/xrpc/app.bsky.actor.getProfiles": () => jsonResponse({}, 502),
      }),
    );
    const result = await fetchGlobalFeed(fetchImpl);
    expect(result.items).toHaveLength(4);
    expect(result.items[0].author).toEqual({
      did: CAROL,
      handle: null,
      displayName: "Carol latest author",
      avatar: null,
    });
  });

  it("applies the per-repo record limit to listRecords", async () => {
    const fetchImpl = mockFetch(standardRoutes());
    await fetchGlobalFeed(fetchImpl);
    const listCalls = fetchImpl.mock.calls
      .map(([input]: [RequestInfo | URL]) => new URL(String(input)))
      .filter((u: URL) => u.pathname.endsWith("com.atproto.repo.listRecords"));
    expect(listCalls).toHaveLength(3);
    for (const u of listCalls) {
      expect(u.searchParams.get("limit")).toBe(String(FEED_LIMITS.perRepo));
      expect(u.searchParams.get("collection")).toBe("sci.peer.article");
    }
  });
});

describe("listArticleRepos", () => {
  it("follows relay cursors, de-duplicates, and stops at maxRepos", async () => {
    const pages: Record<string, unknown> = {
      "": { repos: [{ did: "did:plc:1" }, { did: "did:plc:2" }, { did: "did:plc:1" }], cursor: "p2" },
      p2: { repos: [{ did: "did:plc:3" }, { did: "not-a-did" }, { did: "did:plc:4" }], cursor: "p3" },
      p3: { repos: [{ did: "did:plc:5" }] },
    };
    const fetchImpl = mockFetch({
      "bsky.network/xrpc/com.atproto.sync.listReposByCollection": (url) =>
        pages[url.searchParams.get("cursor") ?? ""],
    });
    expect(await listArticleRepos(fetchImpl, 100)).toEqual([
      "did:plc:1",
      "did:plc:2",
      "did:plc:3",
      "did:plc:4",
      "did:plc:5",
    ]);
    expect(await listArticleRepos(fetchImpl, 3)).toEqual(["did:plc:1", "did:plc:2", "did:plc:3"]);
  });

  it("propagates relay failure (the feed shows an error state)", async () => {
    const fetchImpl = mockFetch({});
    await expect(fetchGlobalFeed(fetchImpl)).rejects.toThrow(/HTTP 404/);
  });
});

describe("mergeFeed", () => {
  const item = (did: string, rkey: string, createdAt: string) => ({
    uri: `at://${did}/sci.peer.article/${rkey}`,
    did,
    rkey,
    title: rkey,
    createdAt,
    excerpt: "",
    authors: [],
  });

  it("sorts newest first, de-duplicates by URI and caps the display count", () => {
    const lists = [
      Array.from({ length: 40 }, (_, i) => item(ALICE, `a${i}`, new Date(Date.UTC(2026, 0, 1 + i)).toISOString())),
      Array.from({ length: 40 }, (_, i) => item(BOB, `b${i}`, new Date(Date.UTC(2026, 1, 1 + i)).toISOString())),
      [item(ALICE, "a39", "2026-02-09T00:00:00.000Z")],
    ];
    const merged = mergeFeed(lists);
    expect(merged).toHaveLength(FEED_LIMITS.display);
    expect(merged[0].rkey).toBe("b39");
    const times = merged.map((m) => Date.parse(m.createdAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(new Set(merged.map((m) => m.uri)).size).toBe(merged.length);
  });

  it("puts records with unparseable dates last", () => {
    const merged = mergeFeed([[item(ALICE, "bad", "not a date"), item(ALICE, "good", "2026-01-01T00:00:00Z")]]);
    expect(merged.map((m) => m.rkey)).toEqual(["good", "bad"]);
  });
});

describe("buildExcerpt", () => {
  it("uses the first block with body text and strips markup", () => {
    const excerpt = buildExcerpt([
      { level: 1, heading: "Title", content: "" },
      {
        level: 2,
        heading: "Intro",
        content: "## Heading\nWe study **graphs** with $O(n)$ cost [see](https://x.y) and ![img](a.png) [@smith2020].",
      },
    ]);
    expect(excerpt).toBe("Heading We study graphs with O(n) cost see and .");
  });

  it("truncates long text with an ellipsis", () => {
    const excerpt = buildExcerpt([{ level: 1, heading: "H", content: "word ".repeat(100) }], 20);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(21);
  });

  it("falls back to the heading when no block has content", () => {
    expect(buildExcerpt([{ level: 1, heading: "Only heading", content: "" }])).toBe("Only heading");
    expect(buildExcerpt([])).toBe("");
  });
});

describe("resolveAuthorProfile", () => {
  it("prefers the AppView profile, then the matching record author", () => {
    expect(
      resolveAuthorProfile(ALICE, [{ name: "Co" }, { name: "Alice R.", did: ALICE }], undefined),
    ).toEqual({ did: ALICE, handle: null, displayName: "Alice R.", avatar: null });
    expect(resolveAuthorProfile(ALICE, [], undefined).displayName).toBeNull();
  });
});

describe("loadGlobalFeed cache", () => {
  beforeEach(() => {
    invalidateGlobalFeedCache();
  });

  it("reuses a fresh result, re-scans after TTL, and refetches after invalidation", async () => {
    const fetchImpl = mockFetch(standardRoutes());
    let now = 1_000_000;
    const clock = () => now;
    const relayCalls = () =>
      fetchImpl.mock.calls.filter(([input]: [RequestInfo | URL]) =>
        String(input).includes("listReposByCollection"),
      ).length;

    await loadGlobalFeed({ fetchImpl, now: clock });
    await loadGlobalFeed({ fetchImpl, now: clock });
    expect(relayCalls()).toBe(1);

    now += FEED_LIMITS.cacheTtlMs + 1;
    await loadGlobalFeed({ fetchImpl, now: clock });
    expect(relayCalls()).toBe(2);

    invalidateGlobalFeedCache();
    await loadGlobalFeed({ fetchImpl, now: clock });
    expect(relayCalls()).toBe(3);
  });
});

describe("isOAuthCallbackUrl", () => {
  it("detects authorization responses in query or fragment only", () => {
    expect(isOAuthCallbackUrl("", "#state=s&iss=x&code=c")).toBe(true);
    expect(isOAuthCallbackUrl("?state=s&error=access_denied", "")).toBe(true);
    expect(isOAuthCallbackUrl("?fileId=abc", "")).toBe(false);
    expect(isOAuthCallbackUrl("", "#section-2")).toBe(false);
  });
});
