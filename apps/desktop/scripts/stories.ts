import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { desktopDirectory } from "./electron.ts";

export function unpackStories() {
  if (process.platform !== "win32") return;
  const archive = join(desktopDirectory, "resources/rur-0.20.0.tar.gz");
  const target = join(desktopDirectory, "dist-electron/rur");
  mkdirSync(target, { recursive: true });
  execFileSync("tar", ["-xzf", archive, "-C", target], { stdio: "inherit" });
  // The Linux engine stages its copy of the renderer once for each archive.
  writeFileSync(
    join(target, "archive.sha256"),
    createHash("sha256").update(readFileSync(archive)).digest("hex"),
  );
}

if (import.meta.main) unpackStories();
