import { readFileSync, writeFileSync } from "node:fs";

// A canary's version exists only in the build checkout. The prepare job chose it on Linux.
const version = process.argv[2];
if (!version) throw new Error("Usage: stamp-release.ts <version>");
const path = "apps/desktop/package.json";
const desktop = JSON.parse(readFileSync(path, "utf8"));
writeFileSync(path, JSON.stringify({ ...desktop, version }, null, 2) + "\n");
console.log(`Building ${path} as ${version}.`);
