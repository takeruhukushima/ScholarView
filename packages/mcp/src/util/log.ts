/**
 * stderr-only logger. stdout is reserved for the MCP stdio protocol, so
 * nothing in this package may write to it except the transport itself.
 */
export type Logger = {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  debug(message: string): void;
};

function write(level: string, message: string): void {
  process.stderr.write(`[wadachi-mcp] ${level}: ${message}\n`);
}

export const stderrLogger: Logger = {
  info: (m) => write("info", m),
  warn: (m) => write("warn", m),
  error: (m) => write("error", m),
  debug: (m) => {
    if (process.env.WADACHI_MCP_DEBUG) write("debug", m);
  },
};

export const silentLogger: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};
