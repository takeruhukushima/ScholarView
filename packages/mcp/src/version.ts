import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// Works from both src/ (tsx, tests) and dist/ (published build).
const pkg = require("../package.json") as { name: string; version: string };

export const PACKAGE_NAME = pkg.name;
export const PACKAGE_VERSION = pkg.version;
export const SERVER_NAME = "wadachi";
