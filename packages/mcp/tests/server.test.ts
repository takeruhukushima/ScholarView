import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { createAppContext } from "../src/context.js";
import { MemorySecretStore } from "../src/auth/session-store.js";
import { createMcpServer } from "../src/server.js";
import { silentLogger } from "../src/util/log.js";
import { setup, tempDir } from "./helpers.js";

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("MCP server", () => {
  it("registers all tools and answers auth_status while signed out", async () => {
    const { service } = await setup({ did: null });
    const server = createMcpServer(service);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0" });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);

    expect(client.getServerVersion()).toMatchObject({ name: "wadachi", version: "0.1.0" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["announce_article", "auth_status", "prepare_article", "prepare_update", "publish_article", "publish_update"].sort(),
    );
    expect(tools.map((t) => t.name)).not.toContain("delete_article");
    const publish = tools.find((t) => t.name === "publish_article")!;
    expect(Object.keys(publish.inputSchema.properties ?? {})).toEqual(["draftId"]);

    const status = await client.callTool({ name: "auth_status", arguments: {} });
    expect(status.isError).toBeFalsy();
    expect(status.structuredContent).toMatchObject({ ok: true, authenticated: false });

    const prep = await client.callTool({
      name: "prepare_article",
      arguments: { format: "markdown", source: "# A\nb", authors: [{ name: "X" }] },
    });
    expect(prep.isError).toBe(true);
    await client.close();
  });
});

describe("CLI", () => {
  it("status exits 0 when not signed in", async () => {
    const dir = await tempDir();
    const ctx = createAppContext({
      env: { WADACHI_MCP_DATA_DIR: dir },
      secrets: new MemorySecretStore(),
      logger: silentLogger,
    });
    const lines: string[] = [];
    const code = await runCli(["status"], ctx, { stdout: (s) => lines.push(s), stderr: (s) => lines.push(s) });
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/Authenticated: no/);
    expect(lines.join("\n")).toMatch(/development only/);
  });

  it("stdio mode writes only JSON-RPC to stdout (logs go to stderr)", async () => {
    const dir = await tempDir();
    const child = spawn(process.execPath, ["--import", "tsx", resolve(pkgRoot, "src/index.ts")], {
      cwd: pkgRoot,
      env: { ...process.env, WADACHI_MCP_DATA_DIR: dir, WADACHI_MCP_DEBUG: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const send = (m: object) => child.stdin.write(`${JSON.stringify(m)}\n`);
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "auth_status", arguments: {} } });

    const deadline = Date.now() + 15_000;
    while (stdout.trim().split("\n").filter(Boolean).length < 3 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    child.kill();
    const lines = stdout.trim().split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) expect(JSON.parse(line)).toHaveProperty("jsonrpc", "2.0");
    expect(stderr).toMatch(/\[wadachi-mcp\]/);
  }, 20_000);
});
