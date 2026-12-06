import { access, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const DEFAULT_PUBLIC_URL = "http://127.0.0.1:3000";
const OAUTH_SCOPE =
  "atproto " +
  "blob:*/* " +
  "repo:sci.peer.article?action=create&action=update&action=delete " +
  "repo:sci.peer.encVault?action=create&action=update&action=delete " +
  "repo:sci.peer.encNote?action=create&action=update&action=delete " +
  "repo:pub.paper.collection?action=create&action=update&action=delete " +
  "repo:pub.paper.reference?action=create&action=update&action=delete " +
  "repo:pub.paper.collectionItem?action=create&action=update&action=delete " +
  "repo:sci.peer.workspaceProject?action=create&action=update&action=delete " +
  "repo:app.bsky.feed.post?action=create&action=delete " +
  "repo:app.bsky.feed.like?action=create " +
  "repo:app.bsky.feed.repost?action=create";

function isLoopbackHost(hostname) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}

function toUrlString(raw) {
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
}

// Returns the public app URL without a trailing slash. The pathname is kept so
// project-site deployments (https://user.github.io/ScholarView) get a client_id
// and redirect_uri under their base path.
function normalizeBaseUrl(raw) {
  const url = new URL(toUrlString(raw));
  url.search = "";
  url.hash = "";
  if (!isLoopbackHost(url.hostname)) {
    url.protocol = "https:";
  }
  const pathname = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${pathname}`;
}

function hasPathComponent(baseUrl) {
  return new URL(baseUrl).pathname.replace(/\/+$/, "") !== "";
}

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const isVercel = process.env.VERCEL === "1";
  // On preview/branch deployments, point the OAuth client metadata at the
  // branch's OWN url — otherwise the authorization server reads the PRODUCTION
  // client-metadata.json (whose scope may lag behind this branch) and rejects
  // newly-added scopes with "invalid_scope".
  const isProdDeployment = process.env.VERCEL_ENV === "production";
  const vercelHost = isProdDeployment
    ? process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || ""
    : process.env.VERCEL_BRANCH_URL ||
      process.env.VERCEL_URL ||
      process.env.VERCEL_PROJECT_PRODUCTION_URL ||
      "";

  if (isVercel && !process.env.NEXT_PUBLIC_SITE_URL && !vercelHost) {
    throw new Error(
      "Vercel host is unavailable. Set NEXT_PUBLIC_SITE_URL to your deployment URL.",
    );
  }

  const rawPublicUrl =
    process.env.NEXT_PUBLIC_SITE_URL ||
    (isVercel ? vercelHost : "") ||
    process.env.PUBLIC_URL ||
    process.env.NEXT_PUBLIC_PUBLIC_URL ||
    DEFAULT_PUBLIC_URL;
  const baseUrl = normalizeBaseUrl(rawPublicUrl);

  // Root deployments keep the historical redirect_uri (bare origin). Subpath
  // deployments need the trailing slash: oauth-client-browser matches the
  // callback by exact pathname, and with trailingSlash the app root is served
  // at "/ScholarView/".
  const redirectUri = hasPathComponent(baseUrl) ? `${baseUrl}/` : baseUrl;

  const outputDir = resolve(process.cwd(), "public");
  const logoFile = (await fileExists(resolve(outputDir, "favicon.svg")))
    ? "favicon.svg"
    : "favicon.ico";

  const metadata = {
    client_id: `${baseUrl}/client-metadata.json`,
    client_name: "ScholarView",
    client_uri: baseUrl,
    logo_uri: `${baseUrl}/${logoFile}`,
    redirect_uris: [redirectUri],
    scope: OAUTH_SCOPE,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "web",
    dpop_bound_access_tokens: true,
  };

  await mkdir(outputDir, { recursive: true });
  await writeFile(
    resolve(outputDir, "client-metadata.json"),
    `${JSON.stringify(metadata, null, 2)}\n`,
    "utf8",
  );

  await writeMcpClientMetadata(baseUrl, outputDir, logoFile);
}

// Local MCP server (packages/mcp) hosted OAuth client. Separate from the web
// client above: native application, minimal scopes, no delete permission.
// Generated only when WADACHI_MCP_REDIRECT_URI is set; no redirect URI or
// URI scheme is hard-coded here.
const MCP_OAUTH_SCOPE =
  "atproto " +
  "blob:image/* " +
  "repo:sci.peer.article?action=create&action=update " +
  "repo:app.bsky.feed.post?action=create";

function isNativeRedirectUri(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === "http:") {
      return url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    }
    // Private-use URI scheme (reverse-domain, e.g. "com.example.app:/callback").
    return /^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+:$/i.test(url.protocol);
  } catch {
    return false;
  }
}

async function writeMcpClientMetadata(baseUrl, outputDir, logoFile) {
  const redirectUris = (process.env.WADACHI_MCP_REDIRECT_URI || "")
    .split(/[\s,]+/)
    .filter(Boolean);
  if (redirectUris.length === 0) {
    console.log("Skipping mcp-client-metadata.json (WADACHI_MCP_REDIRECT_URI is not set).");
    return;
  }
  if (!baseUrl.startsWith("https://")) {
    console.warn(
      `Skipping mcp-client-metadata.json: client_id must be https (base URL is ${baseUrl}).`,
    );
    return;
  }
  const invalid = redirectUris.filter((uri) => !isNativeRedirectUri(uri));
  if (invalid.length > 0) {
    throw new Error(
      `WADACHI_MCP_REDIRECT_URI must be loopback (http://127.0.0.1:<port>/...) or a private-use scheme: ${invalid.join(", ")}`,
    );
  }

  const mcpMetadata = {
    client_id: `${baseUrl}/mcp-client-metadata.json`,
    client_name: "Wadachi MCP",
    client_uri: baseUrl,
    logo_uri: `${baseUrl}/${logoFile}`,
    redirect_uris: redirectUris,
    scope: MCP_OAUTH_SCOPE,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "native",
    dpop_bound_access_tokens: true,
  };
  await writeFile(
    resolve(outputDir, "mcp-client-metadata.json"),
    `${JSON.stringify(mcpMetadata, null, 2)}\n`,
    "utf8",
  );
}

main().catch((error) => {
  console.error("Failed to generate OAuth client metadata:", error);
  process.exit(1);
});
