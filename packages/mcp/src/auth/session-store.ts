/**
 * Session persistence.
 *
 * - OAuth sessions (access/refresh tokens + DPoP private key) are stored ONLY
 *   in the OS credential store (macOS Keychain, Windows Credential Manager,
 *   Linux Secret Service) via @napi-rs/keyring, one entry per DID.
 * - Non-secret account metadata (active DID, handle, auth mode, client_id)
 *   lives in accounts.json in the data directory.
 * - In-flight OAuth state (PKCE verifier, DPoP key during login) is kept in
 *   memory only; login completes inside a single process.
 */
import { chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { NodeSavedSession, NodeSavedSessionStore, NodeSavedState, NodeSavedStateStore } from "@atproto/oauth-client-node";

export const KEYCHAIN_SERVICE = "wadachi-mcp";

/** Minimal secret store. Values are opaque strings. */
export interface SecretStore {
  readonly kind: string;
  get(account: string): Promise<string | null>;
  set(account: string, value: string): Promise<void>;
  delete(account: string): Promise<boolean>;
}

export class MemorySecretStore implements SecretStore {
  readonly kind = "memory";
  readonly values = new Map<string, string>();
  async get(account: string) {
    return this.values.get(account) ?? null;
  }
  async set(account: string, value: string) {
    this.values.set(account, value);
  }
  async delete(account: string) {
    return this.values.delete(account);
  }
}

type KeyringModule = typeof import("@napi-rs/keyring");

/** OS credential store via @napi-rs/keyring (loaded lazily so the server can start and report if it is unavailable). */
export class KeyringSecretStore implements SecretStore {
  readonly kind = "os-keychain";
  private modulePromise: Promise<KeyringModule> | null = null;

  constructor(private readonly service: string = KEYCHAIN_SERVICE) {}

  private async entry(account: string) {
    this.modulePromise ??= import("@napi-rs/keyring");
    const { AsyncEntry } = await this.modulePromise;
    return new AsyncEntry(this.service, account);
  }

  async get(account: string) {
    return (await this.entry(account)).getPassword();
  }

  async set(account: string, value: string) {
    await (await this.entry(account)).setPassword(value);
  }

  async delete(account: string) {
    return (await this.entry(account)).deleteCredential();
  }

  /** Throws if the native module cannot be loaded. */
  async probe(): Promise<void> {
    await this.entry("__probe__");
  }
}

/** NodeSavedSessionStore backed by a SecretStore, keyed by DID (`sub`). */
export class SecretSessionStore implements NodeSavedSessionStore {
  constructor(private readonly secrets: SecretStore) {}

  private account(sub: string): string {
    if (!sub.startsWith("did:")) throw new Error("session key must be a DID");
    return `session:${sub}`;
  }

  async get(sub: string): Promise<NodeSavedSession | undefined> {
    const raw = await this.secrets.get(this.account(sub));
    return raw ? (JSON.parse(raw) as NodeSavedSession) : undefined;
  }

  async set(sub: string, session: NodeSavedSession): Promise<void> {
    await this.secrets.set(this.account(sub), JSON.stringify(session));
  }

  async del(sub: string): Promise<void> {
    await this.secrets.delete(this.account(sub));
  }
}

export class MemoryStateStore implements NodeSavedStateStore {
  private readonly map = new Map<string, NodeSavedState>();
  async get(key: string) {
    return this.map.get(key);
  }
  async set(key: string, value: NodeSavedState) {
    this.map.set(key, value);
  }
  async del(key: string) {
    this.map.delete(key);
  }
}

export type AuthMode = "hosted" | "loopback";

export type AccountMeta = {
  did: string;
  handle?: string;
  mode: AuthMode;
  /** client_id used at login; refresh tokens are bound to it. */
  clientId: string;
  requestedScope: string;
  withAnnounce: boolean;
  loggedInAt: string;
};

export type AccountsFile = {
  schemaVersion: 1;
  activeDid?: string;
  accounts: Record<string, AccountMeta>;
};

/** Non-secret account metadata. Never stores tokens. */
export class AccountStore {
  readonly file: string;

  constructor(private readonly dataDir: string) {
    this.file = join(dataDir, "accounts.json");
  }

  async read(): Promise<AccountsFile> {
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf8")) as AccountsFile;
      if (parsed.schemaVersion === 1 && parsed.accounts) return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return { schemaVersion: 1, accounts: {} };
  }

  async write(data: AccountsFile): Promise<void> {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    await chmod(this.dataDir, 0o700).catch(() => {});
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, this.file);
  }

  async active(): Promise<AccountMeta | null> {
    const data = await this.read();
    return data.activeDid ? (data.accounts[data.activeDid] ?? null) : null;
  }

  async upsert(meta: AccountMeta, makeActive = true): Promise<void> {
    const data = await this.read();
    data.accounts[meta.did] = meta;
    if (makeActive) data.activeDid = meta.did;
    await this.write(data);
  }

  async remove(did: string): Promise<void> {
    const data = await this.read();
    delete data.accounts[did];
    if (data.activeDid === did) data.activeDid = Object.keys(data.accounts)[0];
    await this.write(data);
  }
}

/**
 * Cross-process lock (atomic mkdir) so the CLI and a running MCP server never
 * refresh the same session concurrently; refresh tokens are single-use.
 */
export function createFileLock(dataDir: string, staleMs = 30_000) {
  return async function requestLock<T>(name: string, fn: () => T | PromiseLike<T>): Promise<T> {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const safe = name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
    const dir = join(dataDir, `.lock-${safe}`);
    const deadline = Date.now() + staleMs * 2;
    for (;;) {
      try {
        await mkdir(dir);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const info = await stat(dir).catch(() => null);
        if (info && Date.now() - info.mtimeMs > staleMs) {
          await rm(dir, { recursive: true, force: true });
          continue;
        }
        if (Date.now() > deadline) throw new Error(`timed out waiting for lock ${name}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    try {
      return await fn();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

/** Ensure the data dir exists with private permissions (used by doctor). */
export async function checkDataDir(dataDir: string): Promise<{ ok: boolean; detail: string }> {
  try {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const probe = join(dataDir, `.probe-${process.pid}`);
    const handle = await open(probe, "w", 0o600);
    await handle.close();
    await rm(probe, { force: true });
    const info = await stat(dataDir);
    const mode = (info.mode & 0o777).toString(8);
    const privateEnough = process.platform === "win32" || (info.mode & 0o077) === 0;
    return {
      ok: privateEnough,
      detail: privateEnough ? `writable, mode ${mode}` : `writable but mode ${mode} is readable by others (expected 700)`,
    };
  } catch (error) {
    return { ok: false, detail: (error as Error).message };
  }
}
