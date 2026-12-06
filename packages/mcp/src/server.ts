import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { WadachiService } from "./service.js";
import { TOOL_SPECS } from "./tools.js";
import { SERVER_NAME, PACKAGE_VERSION } from "./version.js";

const INSTRUCTIONS =
  "Wadachi MCP prepares and publishes sci.peer.article records on the user's own AT Protocol PDS. " +
  "Always call prepare_article / prepare_update first, show the preview to the author, and only call " +
  "publish_article / publish_update after explicit approval: publishing is public. Drafts are stored locally, not on the PDS. " +
  "Never call announce_article without the author asking for it.";

/** Build an MCP server with all tools registered. Transport-agnostic. */
export function createMcpServer(service: WadachiService): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: PACKAGE_VERSION }, { instructions: INSTRUCTIONS });
  for (const spec of TOOL_SPECS) {
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: spec.inputSchema,
        annotations: spec.annotations,
      },
      async (args: Record<string, unknown>) => {
        let result: { ok: boolean } & Record<string, unknown>;
        try {
          result = await spec.run(service, args ?? {});
        } catch (error) {
          result = { ok: false, error: { code: "internal_error", message: (error as Error)?.message ?? String(error) } };
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
          isError: result.ok === false,
        };
      },
    );
  }
  return server;
}

export async function startStdioServer(service: WadachiService): Promise<McpServer> {
  const server = createMcpServer(service);
  await server.connect(new StdioServerTransport());
  return server;
}
