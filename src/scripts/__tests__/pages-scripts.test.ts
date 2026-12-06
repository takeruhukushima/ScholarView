// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// @ts-expect-error -- plain .mjs build script without type declarations
import { buildPages404Html } from "../write-pages-404.mjs";

const scriptsDir = resolve(__dirname, "..");

function generateMetadata(env: Record<string, string>, withSvg = false) {
  const cwd = mkdtempSync(join(tmpdir(), "sv-meta-"));
  if (withSvg) {
    mkdirSync(join(cwd, "public"));
    writeFileSync(join(cwd, "public", "favicon.svg"), "<svg/>");
  }
  const cleanEnv = { PATH: process.env.PATH ?? "", ...env };
  execFileSync(process.execPath, [join(scriptsDir, "generate-client-metadata.mjs")], {
    cwd,
    env: cleanEnv,
  });
  return JSON.parse(readFileSync(join(cwd, "public", "client-metadata.json"), "utf8"));
}

describe("generate-client-metadata", () => {
  it("keeps the project-site base path", () => {
    const meta = generateMetadata({
      NEXT_PUBLIC_SITE_URL: "https://takeruhukushima.github.io/ScholarView",
    });
    expect(meta.client_id).toBe("https://takeruhukushima.github.io/ScholarView/client-metadata.json");
    expect(meta.client_uri).toBe("https://takeruhukushima.github.io/ScholarView");
    expect(meta.redirect_uris).toEqual(["https://takeruhukushima.github.io/ScholarView/"]);
    expect(meta.logo_uri).toBe("https://takeruhukushima.github.io/ScholarView/favicon.ico");
  });

  it("points logo_uri at favicon.svg when it exists", () => {
    const meta = generateMetadata(
      { NEXT_PUBLIC_SITE_URL: "https://takeruhukushima.github.io/ScholarView/" },
      true,
    );
    expect(meta.logo_uri).toBe("https://takeruhukushima.github.io/ScholarView/favicon.svg");
  });

  it("keeps root deployments unchanged", () => {
    const vercel = generateMetadata({ NEXT_PUBLIC_SITE_URL: "https://scholar-view.vercel.app" });
    expect(vercel.client_id).toBe("https://scholar-view.vercel.app/client-metadata.json");
    expect(vercel.redirect_uris).toEqual(["https://scholar-view.vercel.app"]);

    const local = generateMetadata({});
    expect(local.client_id).toBe("http://127.0.0.1:3000/client-metadata.json");
    expect(local.client_uri).toBe("http://127.0.0.1:3000");
    expect(local.redirect_uris).toEqual(["http://127.0.0.1:3000"]);
    expect(local.logo_uri).toBe("http://127.0.0.1:3000/favicon.ico");
  });
});

function run404(pathname: string, search = "", hash = "") {
  const html: string = buildPages404Html("/ScholarView");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
  const replace = vi.fn();
  const location = { pathname, search, hash, replace };
  new Function("location", "URLSearchParams", script)(location, URLSearchParams);
  return replace.mock.calls[0]?.[0] as string | undefined;
}

describe("GitHub Pages 404.html", () => {
  it("forwards canonical article paths to the static pages", () => {
    expect(run404("/ScholarView/article/did:plc:abc/3kx", "?quote=a%20b", "#s")).toBe(
      "/ScholarView/article/?did=did%3Aplc%3Aabc&rkey=3kx&quote=a+b#s",
    );
    expect(run404("/ScholarView/article/did%3Aplc%3Aabc/3kx/")).toBe(
      "/ScholarView/article/?did=did%3Aplc%3Aabc&rkey=3kx",
    );
    expect(run404("/ScholarView/article/did:plc:abc/3kx/edit")).toBe(
      "/ScholarView/article/edit/?did=did%3Aplc%3Aabc&rkey=3kx",
    );
  });

  it("ignores spoofed did/rkey query params", () => {
    expect(run404("/ScholarView/article/did:plc:abc/3kx", "?did=evil&rkey=evil&quote=q")).toBe(
      "/ScholarView/article/?did=did%3Aplc%3Aabc&rkey=3kx&quote=q",
    );
  });

  it("does not redirect other missing paths", () => {
    expect(run404("/ScholarView/nope")).toBeUndefined();
    expect(run404("/ScholarView/article/edit/x")).toBeUndefined();
    expect(run404("/ScholarView/article/a/b/c")).toBeUndefined();
    expect(run404("/ScholarView/")).toBeUndefined();
    expect(run404("/other/article/a/b")).toBeUndefined();
  });

  it("links back to the app root", () => {
    expect(buildPages404Html("/ScholarView")).toContain('href="/ScholarView/"');
  });

  it("points the link at the docs root for missing docs pages", () => {
    const html: string = buildPages404Html("/Wadachi");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    const docsScript = scripts[1];
    const run = (pathname: string) => {
      const link = { href: "/Wadachi/", text: "Back to ScholarView" };
      const doc = {
        getElementById: () => ({
          setAttribute: (_: string, v: string) => (link.href = v),
          set textContent(v: string) {
            link.text = v;
          },
        }),
      };
      new Function("location", "document", docsScript)({ pathname }, doc);
      return link;
    };
    expect(run("/Wadachi/docs/nope/").href).toBe("/Wadachi/docs/");
    expect(run("/Wadachi/nope").href).toBe("/Wadachi/");
  });
});
