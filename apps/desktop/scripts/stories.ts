import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { desktopDirectory } from "./electron.ts";

export function unpackStories() {
  if (process.platform !== "win32") return;
  const target = join(desktopDirectory, "dist-electron/rur");
  mkdirSync(target, { recursive: true });
  execFileSync(
    "tar",
    ["-xzf", join(desktopDirectory, "resources/rur-0.20.0.tar.gz"), "-C", target],
    { stdio: "inherit" },
  );
}

if (import.meta.main) unpackStories();
