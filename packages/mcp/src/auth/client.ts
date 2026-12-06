/**
 * AT Protocol OAuth for the local MCP server, using @atproto/oauth-client-node.
 * PAR, PKCE, DPoP, the authorization-code exchange and token refresh are all
 * performed by the SDK. This module only picks the client configuration,
 * runs the local redirect listener, and persists sessions via session-store.
 *
 * Two client modes:
 *  - hosted   (production candidate): WADACHI_MCP_CLIENT_ID points at a
 *             public client metadata JSON (application_type "native"),
 *             WADACHI_MCP_REDIRECT_URI is one of its redirect_uris.
 *  - loopback (development): SDK loopback client ("http://localhost?..."),
 *             no hosted metadata. Some PDSes may not accept it.
 */
import { createServer, type Server } from "node:http";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Client } from "@atproto/lex";
import {
  NodeOAuthClient,
  buildAtprotoLoopbackClientMetadata,
  atprotoLoopbackClientMetadata,
  type OAuthClientMetadataInput,
  type OAuthSession,
} from "@atproto/oauth-client-node";
import { LexRepoApi, OutcomeUnknownError, PdsClient, ReauthRequiredError, mapPdsError } from "../pds/client.js";
import type { Logger } from "../util/log.js";
import {
  AccountStore,
  MemoryStateStore,
  SecretSessionStore,
  createFileLock,
  type AccountMeta,
  type AuthMode,
  type SecretStore,
} from "./session-store.js";

export const BASE_SCOPES = ["atproto", "blob:image/*", "repo:sci.peer.article?action=create&action=update"] as const;
export const ANNOUNCE_SCOPE = "repo:app.bsky.feed.post?action=create";
export const LOGIN_COMMAND = "npx -y @wadachi/mcp login";

export function requestedScope(withAnnounce: boolean): string {
  return [...BASE_SCOPES, ...(withAnnounce ? [ANNOUNCE_SCOPE] : [])].join(" ");
}

// ---------------------------------------------------------------------------
// Scope matching (subset of the atproto permission syntax we rely on)

type ParsedScope =
  | { kind: "repo"; collection: string; actions: Set<string> | "all" }
  | { kind: "blob"; accept: string }
  | { kind: "other"; raw: string };

function parseScope(token: string): ParsedScope {
  if (token.startsWith("repo:") || token.startsWith("repo?")) {
    const [head, query = ""] = token.slice(4).replace(/^:/, "").split("?");
    const params = new URLSearchParams(query);
    const collection = head || params.get("collection") || "*";
    const actions = params.getAll("action");
    return { kind: "repo", collection, actions: actions.length ? new Set(actions) : "all" };
  }
  if (token.startsWith("blob:") || token.startsWith("blob?")) {
    const [head, query = ""] = token.slice(4).replace(/^:/, "").split("?");
    return { kind: "blob", accept: head || new URLSearchParams(query).get("accept") || "*/*" };
  }
  return { kind: "other", raw: token };
}

function mimeCovers(granted: string, needed: string): boolean {
  if (granted === "*/*" || granted === needed) return true;
  const [gType, gSub] = granted.split("/");
  const [nType, nSub] = needed.split("/");
  return gType === nType && (gSub === "*" || gSub === nSub);
}

/** True if `granted` (space separated) covers the `needed` scope token. */
export function scopeCovers(granted: string, needed: string): boolean {
  const tokens = granted.split(/\s+/).filter(Boolean);
  if (tokens.includes(needed)) return true;
  const want = parseScope(needed);
  return tokens.some((token) => {
    const have = parseScope(token);
    if (want.kind === "repo" && have.kind === "repo") {
      if (have.collection !== "*" && have.collection !== want.collection) return false;
      if (have.actions === "all") return true;
      if (want.actions === "all") return false;
      return [...want.actions].every((a) => (have.actions as Set<string>).has(a));
    }
    if (want.kind === "blob" && have.kind === "blob") return mimeCovers(have.accept, want.accept);
    return false;
  });
}

// ---------------------------------------------------------------------------
// Configuration

export type OAuthConfig =
  | { mode: "hosted"; clientId: string; redirectUri: string }
  | { mode: "loopback"; redirectUri?: undefined; clientId?: undefined };

export function resolveOAuthConfig(env: NodeJS.ProcessEnv = process.env): OAuthConfig {
  const clientId = env.WADACHI_MCP_CLIENT_ID?.trim();
  if (clientId) {
    const redirectUri = env.WADACHI_MCP_REDIRECT_URI?.trim();
    if (!redirectUri) {
      throw new Error("WADACHI_MCP_CLIENT_ID is set but WADACHI_MCP_REDIRECT_URI is not.");
    }
    if (!clientId.startsWith("https://")) {
      throw new Error("WADACHI_MCP_CLIENT_ID must be an https:// URL to the MCP client metadata JSON.");
    }
    return { mode: "hosted", clientId, redirectUri };
  }
  return { mode: "loopback" };
}

export class NotLoggedInError extends ReauthRequiredError {
  constructor() {
    super(`Not signed in. Run "${LOGIN_COMMAND}" in a terminal, then retry.`);
    this.name = "NotLoggedInError";
  }
}

// ---------------------------------------------------------------------------
// Status / session types used by the tools

export type AuthStatus = {
  authenticated: boolean;
  configuredMode: AuthMode;
  mode?: AuthMode;
  developmentOnly: boolean;
  did?: string;
  handle?: string;
  pds?: string;
  scope?: string[];
  canAnnounce: boolean;
  clientId?: string;
  notes: string[];
  login: string;
};

export type ActiveSession = {
  did: string;
  handle?: string;
  pdsUrl: string;
  scope: string;
  mode: AuthMode;
  pds: PdsClient;
};

export interface AuthProvider {
  status(): Promise<AuthStatus>;
  session(): Promise<ActiveSession>;
}

const LOOPBACK_NOTE =
  "loopback mode is for development only: it uses the SDK's http://localhost client_id, and some PDSes do not accept the localhost exception.";

// ---------------------------------------------------------------------------

export type AuthManagerOptions = {
  dataDir: string;
  secrets: SecretStore;
  logger: Logger;
  env?: NodeJS.ProcessEnv;
};

export class AuthManager implements AuthProvider {
  readonly accounts: AccountStore;
  private readonly sessionStore: SecretSessionStore;
  private readonly env: NodeJS.ProcessEnv;
  private readonly lock: ReturnType<typeof createFileLock>;

  constructor(private readonly options: AuthManagerOptions) {
    this.accounts = new AccountStore(options.dataDir);
    this.sessionStore = new SecretSessionStore(options.secrets);
    this.env = options.env ?? process.env;
    this.lock = createFileLock(options.dataDir);
  }

  private async clientMetadataFor(
    mode: AuthMode,
    clientId: string | undefined,
    redirectUri: string | undefined,
    scope: string,
  ): Promise<OAuthClientMetadataInput> {
    if (mode === "loopback") {
      if (clientId) return atprotoLoopbackClientMetadata(clientId);
      return buildAtprotoLoopbackClientMetadata({ scope, redirect_uris: redirectUri ? [redirectUri] : undefined });
    }
    if (!clientId) throw new Error("hosted mode requires a client_id");
    const metadata = await NodeOAuthClient.fetchMetadata({ clientId: clientId as `https://${string}/${string}` });
    if (metadata.application_type !== "native") {
      throw new Error(`${clientId} must declare application_type "native" (got "${metadata.application_type}").`);
    }
    if (metadata.dpop_bound_access_tokens !== true) {
      throw new Error(`${clientId} must set dpop_bound_access_tokens: true.`);
    }
    if (redirectUri && !metadata.redirect_uris.includes(redirectUri as never)) {
      throw new Error(`WADACHI_MCP_REDIRECT_URI (${redirectUri}) is not listed in ${clientId} redirect_uris.`);
    }
    for (const token of scope.split(" ")) {
      if (!scopeCovers(metadata.scope ?? "", token)) {
        throw new Error(`${clientId} does not declare the scope "${token}".`);
      }
    }
    return { ...metadata, client_id: clientId };
  }

  private createClient(clientMetadata: OAuthClientMetadataInput, stateStore = new MemoryStateStore()) {
    return new NodeOAuthClient({
      clientMetadata,
      stateStore,
      sessionStore: this.sessionStore,
      requestLock: this.lock,
    });
  }

  /** Restore the client for a stored account using the client_id its tokens are bound to. */
  private async clientForAccount(meta: AccountMeta) {
    if (meta.mode === "hosted") {
      const config = resolveOAuthConfig(this.env);
      if (config.mode !== "hosted" || config.clientId !== meta.clientId) {
        throw new ReauthRequiredError(
          `This session was created with client_id ${meta.clientId}, which no longer matches the current configuration. Run "${LOGIN_COMMAND}" again.`,
        );
      }
    }
    const metadata = await this.clientMetadataFor(meta.mode, meta.clientId, undefined, meta.requestedScope);
    return this.createClient(metadata);
  }

  // -------------------------------------------------------------------------
  // Login / logout (CLI only; never invoked from MCP tools)

  async login(params: {
    identifier: string;
    withAnnounce: boolean;
    openBrowser: boolean;
    timeoutMs?: number;
  }): Promise<AccountMeta> {
    const log = this.options.logger;
    const config = resolveOAuthConfig(this.env);
    const scope = requestedScope(params.withAnnounce);
    let listener: { server: Server; redirectUri: string; result: Promise<URLSearchParams> } | null = null;

    try {
      let redirectUri: string;
      if (config.mode === "loopback") {
        listener = await startRedirectListener("http://127.0.0.1:0/callback", params.timeoutMs);
        redirectUri = listener.redirectUri;
      } else if (isLoopbackRedirect(config.redirectUri)) {
        listener = await startRedirectListener(config.redirectUri, params.timeoutMs);
        redirectUri = config.redirectUri;
      } else {
        redirectUri = config.redirectUri;
      }

      const metadata = await this.clientMetadataFor(config.mode, config.clientId, redirectUri, scope);
      const client = this.createClient(metadata);
      const url = await client.authorize(params.identifier, { scope, redirect_uri: redirectUri as never });

      log.info(`Open this URL in your browser to authorize Wadachi MCP:\n\n  ${url.href}\n`);
      if (config.mode === "loopback") log.warn(LOOPBACK_NOTE);
      if (params.openBrowser) openInBrowser(url.href);

      const callbackParams = listener
        ? await listener.result
        : await promptForRedirect(`After approving, paste the full URL you were redirected to (${redirectUri}...):`);

      const { session } = await client.callback(callbackParams, { redirect_uri: redirectUri as never });
      const info = await session.getTokenInfo(false);
      const identity = await client.identityResolver.resolve(session.did).catch(() => null);
      const meta: AccountMeta = {
        did: session.did,
        handle: identity && identity.handle !== "handle.invalid" ? identity.handle : undefined,
        mode: config.mode,
        clientId: String(metadata.client_id),
        requestedScope: scope,
        withAnnounce: params.withAnnounce,
        loggedInAt: new Date().toISOString(),
      };
      await this.accounts.upsert(meta);
      const missing = scope.split(" ").filter((t) => !scopeCovers(info.scope, t));
      if (missing.length) log.warn(`The server granted fewer scopes than requested; missing: ${missing.join(", ")}`);
      return meta;
    } finally {
      listener?.server.close();
    }
  }

  async logout(did?: string): Promise<{ did: string; revoked: boolean; detail?: string } | null> {
    const meta = did ? ((await this.accounts.read()).accounts[did] ?? null) : await this.accounts.active();
    if (!meta) return null;
    let revoked = false;
    let detail: string | undefined;
    try {
      const client = await this.clientForAccount(meta);
      await client.revoke(meta.did);
      revoked = true;
    } catch (error) {
      detail = (error as Error).message;
    }
    // Always remove local credentials, even if server-side revocation failed.
    await this.sessionStore.del(meta.did);
    await this.accounts.remove(meta.did);
    return { did: meta.did, revoked, detail };
  }

  // -------------------------------------------------------------------------
  // Session for tools

  private async restore(meta: AccountMeta, refresh: boolean | "auto" = "auto"): Promise<OAuthSession> {
    const client = await this.clientForAccount(meta);
    try {
      return await client.restore(meta.did, refresh);
    } catch (error) {
      const mapped = mapPdsError(error, "restore session");
      throw mapped instanceof ReauthRequiredError || mapped instanceof OutcomeUnknownError
        ? mapped
        : new ReauthRequiredError(
            `Could not restore the saved session for ${meta.did}: ${(error as Error).message}. Run "${LOGIN_COMMAND}" again.`,
            { cause: error },
          );
    }
  }

  /** Resolve the DID document's current PDS (never trust the stored endpoint blindly). */
  private async resolvePds(meta: AccountMeta): Promise<string | null> {
    try {
      const client = await this.clientForAccount(meta);
      const identity = await client.identityResolver.resolve(meta.did, { noCache: true });
      const services = (identity.didDoc as { service?: Array<{ id: string; type: string; serviceEndpoint: unknown }> })
        .service;
      const pds = services?.find((s) => s.id.endsWith("#atproto_pds") && s.type === "AtprotoPersonalDataServer");
      return typeof pds?.serviceEndpoint === "string" ? pds.serviceEndpoint : null;
    } catch {
      return null;
    }
  }

  async session(): Promise<ActiveSession> {
    const meta = await this.accounts.active();
    if (!meta) throw new NotLoggedInError();
    let oauth = await this.restore(meta);
    let info = await oauth.getTokenInfo(false);
    if (info.sub !== meta.did) {
      throw new ReauthRequiredError(`Stored session subject ${info.sub} does not match ${meta.did}. Run "${LOGIN_COMMAND}" again.`);
    }
    const resolved = await this.resolvePds(meta);
    if (resolved && !sameOrigin(resolved, info.aud)) {
      // PDS migration: a forced refresh makes the SDK re-verify the issuer for
      // the DID's current PDS and update the token audience.
      oauth = await this.restore(meta, true);
      info = await oauth.getTokenInfo(false);
      if (!sameOrigin(resolved, info.aud)) {
        throw new ReauthRequiredError(
          `Your DID now points to ${resolved}, but the saved session is for ${info.aud}. Run "${LOGIN_COMMAND}" again.`,
        );
      }
    }
    const lex = new Client(oauth);
    return {
      did: meta.did,
      handle: meta.handle,
      pdsUrl: info.aud,
      scope: info.scope,
      mode: meta.mode,
      pds: new PdsClient(meta.did, new LexRepoApi(lex)),
    };
  }

  async status(): Promise<AuthStatus> {
    let configuredMode: AuthMode = "loopback";
    const notes: string[] = [];
    try {
      configuredMode = resolveOAuthConfig(this.env).mode;
    } catch (error) {
      notes.push(`OAuth configuration error: ${(error as Error).message}`);
    }
    const base: AuthStatus = {
      authenticated: false,
      configuredMode,
      developmentOnly: configuredMode === "loopback",
      canAnnounce: false,
      notes,
      login: `Run "${LOGIN_COMMAND}" in a terminal (add --with-announce to allow Bluesky announcement posts).`,
    };
    if (configuredMode === "loopback") notes.push(LOOPBACK_NOTE);

    let meta: AccountMeta | null = null;
    try {
      meta = await this.accounts.active();
    } catch (error) {
      notes.push(`Could not read account metadata: ${(error as Error).message}`);
    }
    if (!meta) return base;

    const withMeta: AuthStatus = {
      ...base,
      did: meta.did,
      handle: meta.handle,
      mode: meta.mode,
      developmentOnly: meta.mode === "loopback",
      clientId: meta.clientId,
    };
    try {
      const session = await this.session();
      const scope = session.scope.split(/\s+/).filter(Boolean);
      return {
        ...withMeta,
        authenticated: true,
        pds: session.pdsUrl,
        scope,
        canAnnounce: scopeCovers(session.scope, ANNOUNCE_SCOPE),
      };
    } catch (error) {
      notes.push((error as Error).message);
      return withMeta;
    }
  }
}

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return a === b;
  }
}

function isLoopbackRedirect(uri: string): boolean {
  try {
    const url = new URL(uri);
    return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "[::1]");
  } catch {
    return false;
  }
}

const CALLBACK_HTML = `<!doctype html><meta charset="utf-8"><title>Wadachi MCP</title>
<body style="font-family:system-ui;margin:3rem"><h1>Wadachi MCP</h1><p>Authorization received. You can close this tab and return to the terminal.</p></body>`;

async function startRedirectListener(
  redirectUri: string,
  timeoutMs = 5 * 60_000,
): Promise<{ server: Server; redirectUri: string; result: Promise<URLSearchParams> }> {
  const target = new URL(redirectUri);
  const host = target.hostname.replace(/^\[|\]$/g, "");
  let resolveResult!: (p: URLSearchParams) => void;
  let rejectResult!: (e: Error) => void;
  const result = new Promise<URLSearchParams>((res, rej) => {
    resolveResult = res;
    rejectResult = rej;
  });
  result.catch(() => {});

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    if (url.pathname !== target.pathname) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(CALLBACK_HTML);
    resolveResult(url.searchParams);
  });

  await new Promise<void>((res, rej) => {
    server.once("error", rej);
    server.listen(Number(target.port || 80), host, () => res());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : Number(target.port);
  const actual = new URL(redirectUri);
  actual.port = String(port);

  const timer = setTimeout(() => rejectResult(new Error("Timed out waiting for the OAuth redirect.")), timeoutMs);
  timer.unref();
  server.on("close", () => clearTimeout(timer));
  return { server, redirectUri: actual.href, result };
}

async function promptForRedirect(question: string): Promise<URLSearchParams> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await new Promise<string>((res) => rl.question(`${question}\n> `, res));
    const url = new URL(answer.trim());
    return url.search ? url.searchParams : new URLSearchParams(url.hash.slice(1));
  } finally {
    rl.close();
  }
}

function openInBrowser(url: string): void {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The URL is printed to stderr; the user can open it manually.
  }
}
