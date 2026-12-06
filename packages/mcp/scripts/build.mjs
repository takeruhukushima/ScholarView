// Build: compile with tsc, then make the CLI entry executable.
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
rmSync(resolve(root, "dist"), { recursive: true, force: true });

const require = createRequire(import.meta.url);
const tsc = require.resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tsc, "-p", resolve(root, "tsconfig.json")], {
  stdio: "inherit",
});

const entry = resolve(root, "dist/index.js");
const firstLine = readFileSync(entry, "utf8").split("\n", 1)[0];
if (firstLine !== "#!/usr/bin/env node") {
  throw new Error("dist/index.js is missing the node shebang");
}
chmodSync(entry, 0o755);
