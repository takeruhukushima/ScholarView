import { describe, expect, it } from "vitest";

import { resolveAppApiInput } from "../fetch-bridge";

describe("resolveAppApiInput", () => {
  it("adds the base path to app-relative /api URLs exactly once", () => {
    expect(resolveAppApiInput("/api/articles", "/ScholarView")).toBe("/ScholarView/api/articles");
    expect(resolveAppApiInput("/api?x=1", "/ScholarView")).toBe("/ScholarView/api?x=1");
    expect(resolveAppApiInput("/ScholarView/api/articles", "/ScholarView")).toBe(
      "/ScholarView/api/articles",
    );
  });

  it("leaves everything else untouched", () => {
    expect(resolveAppApiInput("/api/articles", "")).toBe("/api/articles");
    expect(resolveAppApiInput("/apiary", "/ScholarView")).toBe("/apiary");
    expect(resolveAppApiInput("https://bsky.social/xrpc/x", "/ScholarView")).toBe(
      "https://bsky.social/xrpc/x",
    );
    const url = new URL("https://example.com/api/x");
    expect(resolveAppApiInput(url, "/ScholarView")).toBe(url);
  });
});
