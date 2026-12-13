import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { AppPaths } from "./AppPaths.ts";

const distroName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export function parseDistributions(output: string) {
  const names: string[] = [];
  for (const line of output.replaceAll("\0", "").split(/\r?\n/)) {
    const match = /^\s*\*?\s*(\S+)\s+.+?\s+2\s*$/.exec(line);
    const name = match?.[1];
    if (name && distroName.test(name) && !name.endsWith(".") && !name.startsWith("docker-desktop"))
      names.push(name);
  }
  return [...new Set(names)];
}
const execute = promisify(execFile);
export const distributions = Effect.tryPromise({
  try: (signal) =>
    execute(
      join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe"),
      ["--list", "--verbose"],
      { env: { ...process.env, WSL_UTF8: "1" }, windowsHide: true, timeout: 12000, signal },
    ),
  catch: () => "WSL is unavailable. Install WSL2 and set up a Linux distribution first.",
}).pipe(Effect.map(({ stdout }) => parseDistributions(stdout)));

export const preferences = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* AppPaths;
  const file = join(paths.dataDirectory, "wsl-distro");
  const saved = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
  const write = (distro: string | null) => fs.writeFileString(file, distro ?? "");
  return { saved: distroName.test(saved) && !saved.endsWith(".") ? saved : null, write };
});
