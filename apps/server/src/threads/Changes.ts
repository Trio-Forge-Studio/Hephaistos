import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as Effect from "effect/Effect";
import type { Thread } from "@hephaistos/contracts";
import { problem } from "./Conversation.ts";

const execute = promisify(execFile);
export function changes({ folder, baseCommit }: Pick<Thread, "folder" | "baseCommit">) {
  return Effect.tryPromise({
    try: async (signal) => {
      const git = (...args: string[]) =>
        execute("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=", ...args], {
          cwd: folder,
          timeout: 10000,
          maxBuffer: 512 * 1024,
          windowsHide: true,
          signal,
        });
      const [tracked, untracked] = await Promise.all([
        git("diff", "--no-color", "--no-ext-diff", "--no-textconv", baseCommit, "--"),
        git("ls-files", "--others", "--exclude-standard", "--"),
      ]);
      return [tracked.stdout, untracked.stdout ? "Untracked files\n" + untracked.stdout : ""]
        .filter(Boolean)
        .join("\n");
    },
    catch: (cause) =>
      problem(
        cause instanceof Error &&
          "code" in cause &&
          cause.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
          ? "This diff is too large to preview. Open the worktree in your editor."
          : "Could not read the changes in this worktree.",
      ),
  });
}
