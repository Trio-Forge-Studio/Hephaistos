import * as Path from "node:path";
import * as Effect from "effect/Effect";
import * as Gateway from "../mcp/Gateway.ts";
import * as Claude from "../agents/Claude.ts";
import * as Worktrees from "../worktrees/Worktrees.ts";
import { prepare } from "../toolchain/Toolchain.ts";
import type { Services } from "./Threads.ts";

export const makeServices = Effect.fn("Threads.services")(function* (dataDirectory: string) {
  const gateway = yield* Gateway.make(dataDirectory, []);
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
    run: ({ thread, prompt, sessionId, emit, ask }) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const mcp = yield* Effect.acquireRelease(
          Effect.sync(() => gateway.issue({ threadId: thread.id, folder: thread.folder })),
          (grant) => Effect.sync(grant.revoke),
        );
        let session = sessionId;
        yield* Claude.run({
          folder: thread.folder,
          prompt,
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
                emit({ kind: "tool", text: event.tool });
                break;
              case "file":
                emit({ kind: "file", text: Path.relative(thread.folder, event.path) });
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
