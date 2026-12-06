import type { NextConfig } from "next";

import { normalizeBasePath } from "./src/lib/base-path";

// GitHub Pages builds are a static export served from a project-site subpath
// (https://takeruhukushima.github.io/ScholarView/). Every other build (local
// dev, Vercel) keeps the default server build at the domain root.
const isGithubPages = process.env.DEPLOY_TARGET === "github-pages";
const basePath = isGithubPages ? normalizeBasePath(process.env.NEXT_PUBLIC_BASE_PATH) : "";

// Dynamic article routes live in `page.dynamic.tsx` files. They are only
// registered for server builds; the static export serves query-string article
// pages instead (src/app/article/page.tsx, src/app/article/edit/page.tsx), and
// the generated 404.html forwards legacy /article/<did>/<rkey> paths to them.
const defaultPageExtensions = ["tsx", "ts", "jsx", "js"];

const nextConfig: NextConfig = {
  pageExtensions: isGithubPages
    ? defaultPageExtensions
    : ["dynamic.tsx", ...defaultPageExtensions],
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
    NEXT_PUBLIC_STATIC_EXPORT: isGithubPages ? "1" : "",
  },
  ...(isGithubPages
    ? {
        output: "export" as const,
        basePath,
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
