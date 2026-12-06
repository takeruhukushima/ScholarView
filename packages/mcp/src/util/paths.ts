import { homedir } from "node:os";
import { join } from "node:path";

const APP_DIR = "wadachi-mcp";

/**
 * Per-user data directory (drafts, non-secret account metadata).
 * Tokens and DPoP keys are NEVER written here; they live in the OS keychain.
 */
export function defaultDataDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WADACHI_MCP_DATA_DIR) return env.WADACHI_MCP_DATA_DIR;
  const home = homedir();
  switch (process.platform) {
    case "darwin":
      return join(home, "Library", "Application Support", APP_DIR);
    case "win32":
      return join(env.APPDATA || join(home, "AppData", "Roaming"), APP_DIR);
    default:
      return join(env.XDG_DATA_HOME || join(home, ".local", "share"), APP_DIR);
  }
}
