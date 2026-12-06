#!/usr/bin/env node
import { runCli } from "./cli.js";
import { createAppContext } from "./context.js";
import { startStdioServer } from "./server.js";
import { stderrLogger } from "./util/log.js";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const ctx = createAppContext();
  if (argv.length === 0 || argv[0] === "serve") {
    await startStdioServer(ctx.service);
    stderrLogger.info(`stdio server started (data: ${ctx.dataDir})`);
    return;
  }
  process.exitCode = await runCli(argv, ctx);
}

main().catch((error) => {
  stderrLogger.error((error as Error)?.stack ?? String(error));
  process.exit(1);
});
