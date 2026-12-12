import { createHash } from "node:crypto";
import * as Path from "node:path";
import * as Effect from "effect/Effect";
import * as Gateway from "../mcp/Gateway.ts";
import type { Provider } from "@hephaistos/contracts";
import type { AgentRunner } from "../agents/Agent.ts";
import * as Codex from "../agents/Codex.ts";
import * as Claude from "../agents/Claude.ts";
import * as Worktrees from "../worktrees/Worktrees.ts";
import { prepare } from "../toolchain/Toolchain.ts";
import type { Services } from "./Threads.ts";

const runners: Record<Provider, AgentRunner> = { claude: Claude.run, codex: Codex.run };

export const makeServices = Effect.fn("Threads.services")(function* (
  dataDirectory: string,
  tools: readonly Gateway.Tool[],
) {
  const gateway = yield* Gateway.make(dataDirectory, tools);
  return {
    create: (project, threadId) =>
      Worktrees.create({
        dataDirectory,
        project,
        threadId,
        prepare: (folder) => prepare(dataDirectory, folder),
      }),
    verify: (project, thread) =>
      Worktrees.verify({ dataDirectory, project, threadId: thread.id, worktree: thread }),
    discard: (project, threadId, worktree) =>
      Worktrees.cleanup({ dataDirectory, project, threadId, worktree }),
    run: ({ thread, prompt, sessionId, emit, ask, ...options }) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const mcp = yield* Effect.acquireRelease(
          Effect.sync(() =>
            gateway.issue({ threadId: thread.id, folder: thread.folder }, (name, result) => {
              if (result.isError) {
                emit({
                  kind: "error",
                  text:
                    name + " failed: " + JSON.stringify(result.structuredContent).slice(0, 2000),
                });
                return;
              }
              if (name === "build") emit({ kind: "notice", text: "Build passed." });
              if (name === "studio_query") {
                const fields = result.structuredContent.properties;
                if (
                  fields &&
                  typeof fields === "object" &&
                  "Source" in fields &&
                  typeof fields.Source === "string"
                ) {
                  const hash = createHash("sha256")
                    .update(fields.Source.replaceAll("\r\n", "\n"))
                    .digest("hex");
                  emit({ kind: "notice", text: "Studio source SHA-256 " + hash });
                }
              }
            }),
          ),
          (grant) => Effect.sync(grant.revoke),
        );
        let session = sessionId;
        yield* runners[thread.provider]({
          folder: thread.folder,
          prompt,
          ...options,
          signal,
          mcp,
          ask,
          ...(sessionId ? { sessionId } : {}),
          onEvent: (event) => {
            switch (event.type) {
              case "session":
                session = event.sessionId;
                break;
              case "text":
                emit({ kind: "assistant", text: event.text });
                break;
              case "tool":
                emit({
                  kind: "tool",
                  text: event.tool,
                  ...(event.detail ? { detail: event.detail } : {}),
                });
                break;
              case "file":
                emit({
                  kind: "file",
                  text: Path.isAbsolute(event.path)
                    ? Path.relative(thread.folder, event.path)
                    : event.path,
                });
                break;
              case "cost":
                emit({ kind: "cost", text: "$" + event.usd.toFixed(4) });
                break;
            }
          },
        });
        return session;
      }).pipe(Effect.scoped),
  } satisfies Services;
});
