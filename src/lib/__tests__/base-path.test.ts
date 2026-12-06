import { describe, expect, it } from "vitest";

import { normalizeBasePath, stripBasePath, withBasePath } from "../base-path";

describe("base-path", () => {
  it("normalizes env values", () => {
    expect(normalizeBasePath(undefined)).toBe("");
    expect(normalizeBasePath("")).toBe("");
    expect(normalizeBasePath("/")).toBe("");
    expect(normalizeBasePath("/ScholarView")).toBe("/ScholarView");
    expect(normalizeBasePath("ScholarView/")).toBe("/ScholarView");
    expect(normalizeBasePath(" /ScholarView// ")).toBe("/ScholarView");
  });

  it("prefixes app-relative paths exactly once", () => {
    expect(withBasePath("/", "/ScholarView")).toBe("/ScholarView/");
    expect(withBasePath("/api/articles", "/ScholarView")).toBe("/ScholarView/api/articles");
    expect(withBasePath("/ScholarView/api/articles", "/ScholarView")).toBe(
      "/ScholarView/api/articles",
    );
    expect(withBasePath("https://example.com/x", "/ScholarView")).toBe("https://example.com/x");
    expect(withBasePath("/api/articles", "")).toBe("/api/articles");
  });

  it("strips the base path from pathnames", () => {
    expect(stripBasePath("/ScholarView/api/articles", "/ScholarView")).toBe("/api/articles");
    expect(stripBasePath("/ScholarView", "/ScholarView")).toBe("/");
    expect(stripBasePath("/ScholarViewer/api", "/ScholarView")).toBe("/ScholarViewer/api");
    expect(stripBasePath("/api/articles", "")).toBe("/api/articles");
  });
});
