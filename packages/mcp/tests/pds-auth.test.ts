import { describe, expect, it } from "vitest";
import {
  ANNOUNCE_SCOPE,
  AuthManager,
  requestedScope,
  resolveOAuthConfig,
  scopeCovers,
} from "../src/auth/client.js";
import { MemorySecretStore, SecretSessionStore, AccountStore } from "../src/auth/session-store.js";
import {
  ConflictError,
  ForbiddenRepoError,
  OutcomeUnknownError,
  PdsClient,
  ReauthRequiredError,
  mapPdsError,
} from "../src/pds/client.js";
import { silentLogger } from "../src/util/log.js";
import { ME, MockRepo, OTHER, tempDir } from "./helpers.js";
import { NodeOAuthClient, buildAtprotoLoopbackClientMetadata } from "@atproto/oauth-client-node";

describe("PdsClient", () => {
  it("refuses to read or write any repo other than the session DID", async () => {
    const repo = new MockRepo();
    const pds = new PdsClient(ME, repo);
    await expect(pds.createRecord("sci.peer.article", "x", {}, OTHER)).rejects.toBeInstanceOf(ForbiddenRepoError);
    await expect(pds.putRecord("sci.peer.article", "x", {}, "cid", OTHER)).rejects.toBeInstanceOf(ForbiddenRepoError);
    await expect(pds.getRecord("sci.peer.article", "x", OTHER)).rejects.toBeInstanceOf(ForbiddenRepoError);
    expect(repo.calls).toEqual([]);
    await pds.createRecord("sci.peer.article", "x", { title: "t" });
    expect(repo.records.has(`${ME}/sci.peer.article/x`)).toBe(true);
  });

  it("maps XRPC errors to re-login / conflict / unknown-outcome errors", () => {
    const xrpc = (error: string, status: number, name = "XrpcResponseError") =>
      Object.assign(new Error(error), { error, status, name });
    expect(mapPdsError(xrpc("InvalidSwap", 400), "put")).toBeInstanceOf(ConflictError);
    expect(mapPdsError(xrpc("AuthenticationRequired", 401), "put")).toBeInstanceOf(ReauthRequiredError);
    expect(mapPdsError(xrpc("InsufficientScope", 403), "put")).toBeInstanceOf(ReauthRequiredError);
    expect(mapPdsError(Object.assign(new Error("x"), { name: "TokenRefreshError" }), "put")).toBeInstanceOf(
      ReauthRequiredError,
    );
    expect(mapPdsError(xrpc("UpstreamTimeout", 504), "put")).toBeInstanceOf(OutcomeUnknownError);
    expect(mapPdsError(new TypeError("fetch failed"), "put")).toBeInstanceOf(OutcomeUnknownError);
  });
});

describe("OAuth configuration", () => {
  it("requests minimal scopes, no delete and no transition:generic", () => {
    const scope = requestedScope(false);
    expect(scope).toBe("atproto blob:image/* repo:sci.peer.article?action=create&action=update");
    expect(scope).not.toMatch(/delete|transition:generic|app\.bsky/);
    expect(requestedScope(true)).toContain(ANNOUNCE_SCOPE);
  });

  it("matches granted scopes, including broader grants", () => {
    const granted = requestedScope(false);
    expect(scopeCovers(granted, "repo:sci.peer.article?action=create")).toBe(true);
    expect(scopeCovers(granted, ANNOUNCE_SCOPE)).toBe(false);
    expect(scopeCovers("atproto blob:*/*", "blob:image/*")).toBe(true);
    expect(scopeCovers("atproto repo:*", ANNOUNCE_SCOPE)).toBe(true);
    expect(scopeCovers("repo:sci.peer.article?action=create", "repo:sci.peer.article?action=update")).toBe(false);
  });

  it("chooses hosted only when the client id env var is set", () => {
    expect(resolveOAuthConfig({}).mode).toBe("loopback");
    expect(
      resolveOAuthConfig({
        WADACHI_MCP_CLIENT_ID: "https://example.test/mcp-client-metadata.json",
        WADACHI_MCP_REDIRECT_URI: "http://127.0.0.1:8789/callback",
      }),
    ).toEqual({
      mode: "hosted",
      clientId: "https://example.test/mcp-client-metadata.json",
      redirectUri: "http://127.0.0.1:8789/callback",
    });
    expect(() => resolveOAuthConfig({ WADACHI_MCP_CLIENT_ID: "https://example.test/m.json" })).toThrow(/REDIRECT_URI/);
  });

  it("builds a valid native loopback client with the SDK (no network)", () => {
    const metadata = buildAtprotoLoopbackClientMetadata({
      scope: requestedScope(false),
      redirect_uris: ["http://127.0.0.1:54321/callback"],
    });
    expect(metadata.application_type).toBe("native");
    expect(metadata.dpop_bound_access_tokens).toBe(true);
    const sessionStore = new SecretSessionStore(new MemorySecretStore());
    const client = new NodeOAuthClient({
      clientMetadata: metadata,
      sessionStore,
      stateStore: { get: async () => undefined, set: async () => {}, del: async () => {} },
      requestLock: async (_n, fn) => fn(),
    });
    expect(client.clientMetadata.client_id).toContain("http://localhost");
  });
});

describe("session storage", () => {
  it("stores sessions per DID in the secret store and never in the data dir", async () => {
    const secrets = new MemorySecretStore();
    const store = new SecretSessionStore(secrets);
    const fake = { tokenSet: { sub: ME, access_token: "secret-token" } } as never;
    await store.set(ME, fake);
    await store.set(OTHER, { tokenSet: { sub: OTHER } } as never);
    expect((await store.get(ME))?.tokenSet.sub).toBe(ME);
    expect((await store.get(OTHER))?.tokenSet.sub).toBe(OTHER);
    await store.del(ME);
    expect(await store.get(ME)).toBeUndefined();
    expect(await store.get(OTHER)).toBeDefined();
    await expect(store.get("not-a-did")).rejects.toThrow();

    const dir = await tempDir();
    const accounts = new AccountStore(dir);
    await accounts.upsert({
      did: ME,
      mode: "loopback",
      clientId: "http://localhost?x",
      requestedScope: requestedScope(false),
      withAnnounce: false,
      loggedInAt: "2026-12-06T00:00:00Z",
    });
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(accounts.file, "utf8")).not.toContain("secret-token");
  });

  it("status works without a session and does not throw", async () => {
    const dir = await tempDir();
    const auth = new AuthManager({ dataDir: dir, secrets: new MemorySecretStore(), logger: silentLogger, env: {} });
    const status = await auth.status();
    expect(status.authenticated).toBe(false);
    expect(status.developmentOnly).toBe(true);
    expect(status.login).toMatch(/login/);
    await expect(auth.session()).rejects.toBeInstanceOf(ReauthRequiredError);
  });
});
