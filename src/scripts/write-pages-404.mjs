// GitHub Pages fallback page. Runs after `next build`; no-op unless
// DEPLOY_TARGET=github-pages.
//
// GitHub Pages serves 404.html for any missing path. The static export has no
// dynamic article routes, so canonical article URLs
//   <base>/article/<did>/<rkey>[/edit][/]
// are forwarded (location.replace, query + hash kept) to the static pages
//   <base>/article/?did=<did>&rkey=<rkey>
//   <base>/article/edit/?did=<did>&rkey=<rkey>
// Every other missing path renders a plain 404 with a link to the app root, or
// to the docs root for paths under <base>/docs/ (the Astro docs site is
// deployed into the same Pages artifact).
// The forward targets are real files, so this can never redirect in a loop,
// and the OAuth callback (<base>/) is an existing page that never reaches here.

import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Same normalization as src/lib/base-path.ts (kept dependency-free here).
function normalizeBasePath(raw) {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === "/") return "";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, "");
}

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function buildPages404Html(basePath) {
  const homeHref = escapeHtml(`${basePath}/`);
  const script = `(function () {
  var base = ${JSON.stringify(basePath).replace(/</g, "\\u003c")};
  var path = location.pathname;
  if (path.indexOf(base + "/") !== 0) return;
  var match = /^\\/article\\/([^\\/]+)\\/([^\\/]+)(\\/edit)?\\/?$/.exec(path.slice(base.length));
  if (!match || match[1] === "edit") return;
  function decode(value) {
    try { return decodeURIComponent(value); } catch (e) { return value; }
  }
  var query = new URLSearchParams();
  query.set("did", decode(match[1]));
  query.set("rkey", decode(match[2]));
  new URLSearchParams(location.search).forEach(function (value, key) {
    if (key !== "did" && key !== "rkey") query.append(key, value);
  });
  var target = base + (match[3] ? "/article/edit/" : "/article/");
  location.replace(target + "?" + query.toString() + location.hash);
})();`;

  const docsLinkScript = `(function () {
  var base = ${JSON.stringify(basePath).replace(/</g, "\\u003c")};
  var docs = base + "/docs/";
  if (location.pathname.indexOf(docs) !== 0) return;
  var link = document.getElementById("home");
  link.setAttribute("href", docs);
  link.textContent = "Back to the docs";
})();`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Page not found · ScholarView</title>
<script>${script}</script>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #334155; }
  main { text-align: center; padding: 16px; }
  h1 { font-size: 1.25rem; margin: 0 0 8px; }
  a { color: #4f46e5; }
</style>
</head>
<body>
<main>
  <h1>Page not found</h1>
  <p><a id="home" href="${homeHref}">Back to ScholarView</a></p>
</main>
<script>${docsLinkScript}</script>
</body>
</html>
`;
}

async function main() {
  if (process.env.DEPLOY_TARGET !== "github-pages") return;
  const basePath = normalizeBasePath(process.env.NEXT_PUBLIC_BASE_PATH);
  const outFile = resolve(process.cwd(), "out", "404.html");
  await writeFile(outFile, buildPages404Html(basePath), "utf8");
  console.log(`Wrote GitHub Pages 404 fallback: ${outFile}`);
}

const isEntry = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main().catch((error) => {
    console.error("Failed to write GitHub Pages 404.html:", error);
    process.exit(1);
  });
}
