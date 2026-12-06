/**
 * CLI subcommands: login / logout / status / doctor.
 * Human-readable results go to stdout (these are not MCP sessions);
 * prompts and diagnostics go to stderr.
 */
import { createInterface } from "node:readline";
import { requestedScope, resolveOAuthConfig } from "./auth/client.js";
import { KeyringSecretStore, checkDataDir } from "./auth/session-store.js";
import type { AppContext } from "./context.js";
import { PACKAGE_NAME, PACKAGE_VERSION } from "./version.js";

export const HELP = `wadachi-mcp ${PACKAGE_VERSION} — official local MCP server for Wadachi

Usage:
  wadachi-mcp                      Start the MCP server on stdio (for MCP clients)
  wadachi-mcp login [handle|DID]   Sign in with AT Protocol OAuth
        --with-announce            Also allow Bluesky announcement posts
        --no-browser               Print the authorization URL without opening a browser
  wadachi-mcp logout               Revoke the session and delete local credentials
  wadachi-mcp status [--json]      Show DID, handle, PDS, scopes and auth mode
  wadachi-mcp doctor               Diagnose Node, storage, keychain, session and PDS
  wadachi-mcp --version | --help
`;

type Out = { stdout: (s: string) => void; stderr: (s: string) => void };
const defaultOut: Out = {
  stdout: (s) => process.stdout.write(`${s}\n`),
  stderr: (s) => process.stderr.write(`${s}\n`),
};

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await new Promise<string>((res) => rl.question(question, res));
  } finally {
    rl.close();
  }
}

export async function runCli(argv: string[], ctx: AppContext, out: Out = defaultOut): Promise<number> {
  const [command, ...rest] = argv;
  const flags = new Set(rest.filter((a) => a.startsWith("--")));
  const positional = rest.filter((a) => !a.startsWith("--"));

  switch (command) {
    case "--help":
    case "-h":
    case "help":
      out.stdout(HELP);
      return 0;
    case "--version":
    case "-v":
      out.stdout(`${PACKAGE_NAME} ${PACKAGE_VERSION}`);
      return 0;
    case "login": {
      const identifier = positional[0] ?? (await ask("Handle or DID (e.g. alice.bsky.social): ")).trim();
      if (!identifier) {
        out.stderr("A handle or DID is required.");
        return 1;
      }
      try {
        const meta = await ctx.auth.login({
          identifier,
          withAnnounce: flags.has("--with-announce"),
          openBrowser: !flags.has("--no-browser"),
        });
        out.stdout(`Signed in as ${meta.handle ?? meta.did} (${meta.did}) using ${meta.mode} mode.`);
        if (meta.mode === "loopback") {
          out.stdout("Note: loopback mode is for development; it is not the production authentication setup.");
        }
        return 0;
      } catch (error) {
        out.stderr(`Login failed: ${(error as Error).message}`);
        return 1;
      }
    }
    case "logout": {
      const did = rest.find((a) => a.startsWith("--did="))?.slice(6);
      try {
        const result = await ctx.auth.logout(did);
        if (!result) {
          out.stdout("Not signed in.");
          return 0;
        }
        out.stdout(`Removed local credentials for ${result.did}.`);
        if (!result.revoked) {
          out.stderr(`Warning: server-side revocation could not be confirmed (${result.detail ?? "unknown"}).`);
        }
        return 0;
      } catch (error) {
        out.stderr(`Logout failed: ${(error as Error).message}`);
        return 1;
      }
    }
    case "status": {
      const status = await ctx.auth.status().catch((error: Error) => ({
        authenticated: false,
        notes: [error.message],
      }));
      if (flags.has("--json")) {
        out.stdout(JSON.stringify(status, null, 2));
        return 0;
      }
      const s = status as Awaited<ReturnType<typeof ctx.auth.status>>;
      out.stdout(`Authenticated: ${s.authenticated ? "yes" : "no"}`);
      if (s.did) out.stdout(`DID:     ${s.did}`);
      if (s.handle) out.stdout(`Handle:  ${s.handle}`);
      if (s.pds) out.stdout(`PDS:     ${s.pds}`);
      if (s.scope) out.stdout(`Scope:   ${s.scope.join(" ")}`);
      out.stdout(`Auth:    ${s.mode ?? s.configuredMode ?? "loopback"}${s.developmentOnly ? " (development only)" : ""}`);
      if (s.clientId) out.stdout(`Client:  ${s.clientId}`);
      for (const note of s.notes ?? []) out.stdout(`Note:    ${note}`);
      if (!s.authenticated && s.login) out.stdout(s.login);
      return 0;
    }
    case "doctor":
      return runDoctor(ctx, out);
    default:
      out.stderr(`Unknown command: ${command}\n\n${HELP}`);
      return 2;
  }
}

async function runDoctor(ctx: AppContext, out: Out): Promise<number> {
  let failures = 0;
  const line = (ok: boolean | "warn", label: string, detail: string) => {
    if (ok === false) failures += 1;
    out.stdout(`${ok === true ? "ok  " : ok === "warn" ? "warn" : "FAIL"}  ${label}: ${detail}`);
  };

  const major = Number(process.versions.node.split(".")[0]);
  line(major >= 20, "Node.js", `${process.versions.node} (requires >= 20)`);

  const dir = await checkDataDir(ctx.dataDir);
  line(dir.ok, "Data directory", `${ctx.dataDir} — ${dir.detail}`);
  line(true, "Drafts", ctx.drafts.location);

  if (ctx.secrets instanceof KeyringSecretStore) {
    try {
      await ctx.secrets.probe();
      const probeAccount = `doctor-probe-${process.pid}`;
      await ctx.secrets.set(probeAccount, "ok");
      const read = await ctx.secrets.get(probeAccount);
      await ctx.secrets.delete(probeAccount);
      line(read === "ok", "OS credential store", read === "ok" ? "read/write ok" : "round-trip failed");
    } catch (error) {
      line(false, "OS credential store", (error as Error).message);
    }
  } else {
    line("warn", "Credential store", `${ctx.secrets.kind} (not persistent)`);
  }

  try {
    const config = resolveOAuthConfig();
    if (config.mode === "hosted") line(true, "OAuth client", `hosted: ${config.clientId} → ${config.redirectUri}`);
    else line("warn", "OAuth client", "loopback (development only; set WADACHI_MCP_CLIENT_ID and WADACHI_MCP_REDIRECT_URI for hosted mode)");
  } catch (error) {
    line(false, "OAuth client", (error as Error).message);
  }
  line(true, "Default scope", requestedScope(false));

  const status = await ctx.auth.status();
  if (!status.did) {
    line("warn", "Session", "not signed in");
  } else if (!status.authenticated) {
    line(false, "Session", `${status.did}: ${status.notes.at(-1) ?? "cannot restore"}`);
  } else {
    line(true, "Session", `${status.handle ?? ""} ${status.did}`.trim());
    try {
      const res = await fetch(new URL("/xrpc/_health", status.pds), { signal: AbortSignal.timeout(10_000) });
      line(res.ok, "PDS reachability", `${status.pds} → HTTP ${res.status}`);
    } catch (error) {
      line(false, "PDS reachability", `${status.pds}: ${(error as Error).message}`);
    }
  }
  return failures ? 1 : 0;
}
