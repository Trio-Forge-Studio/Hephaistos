import * as Memory from "../projects/Memory.ts";
import { createHash } from "node:crypto";
import * as Path from "node:path";
import * as Effect from "effect/Effect";
import * as Gateway from "../mcp/Gateway.ts";
import type { Provider } from "@hephaistos/contracts";
import type { AgentAdapter } from "../agents/Agent.ts";
import * as Codex from "../agents/Codex.ts";
import * as TitleCodex from "../agents/TitleCodex.ts";
import * as Claude from "../agents/Claude.ts";
import * as Worktrees from "../worktrees/Worktrees.ts";
import { prepare } from "../toolchain/Toolchain.ts";
import type { Services } from "./Threads.ts";

const providers: Record<Provider, AgentAdapter> = {
  claude: Claude,
  codex: { run: Codex.run, generateTitle: TitleCodex.generateTitle },
};

export const makeServices = Effect.fn("Threads.services")(function* (
  dataDirectory: string,
  tools: readonly Gateway.Tool[],
  memory: ReturnType<typeof Memory.make> = Memory.make(dataDirectory),
) {
  const worktrees: Pick<Services, "create" | "verify" | "discard"> = {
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
  };
  const smoke = process.env.HEPHAISTOS_SMOKE_CREATE;
  if ((smoke === "1" || smoke === "reopen") && process.env.HEPHAISTOS_SMOKE_DIR) {
    return {
      ...worktrees,
      generateTitle: (provider) =>
        Effect.succeed(provider === "claude" ? "Project default" : "Counter updates"),
      run: ({ emit }) =>
        Effect.sync(() => {
          emit({ kind: "assistant", text: "Counter ready" });
          return undefined;
        }),
    } satisfies Services;
  }
  const gateway = yield* Gateway.make(dataDirectory, [...tools, ...memory.tools]);
  return {
    ...worktrees,
    generateTitle: (provider, project, prompt) =>
      providers[provider].generateTitle(dataDirectory, project, prompt),
    run: ({ thread, prompt, sessionId, rememberSession, emit, ask, ...options }) =>
      Effect.gen(function* () {
        const review = options.mode === "review";
        const index = yield* memory.instructions(thread.projectId);
        const context = review
          ? [
              "Review only. Inspect files and project memory. Do not edit, build, publish or request elevated access.",
              index,
            ]
              .filter(Boolean)
              .join("\n")
          : index;
        const signal = yield* Effect.abortSignal;
        const mcp = yield* Effect.acquireRelease(
          Effect.sync(() =>
            gateway.issue(
              { projectId: thread.projectId, review, threadId: thread.id, folder: thread.folder },
              (name, result) => {
                if (result.isError) {
                  emit({
                    kind: "error",
                    text:
                      name + " failed: " + JSON.stringify(result.structuredContent).slice(0, 2000),
                  });
                  return;
                }
                if (name === "memory_write") {
                  const fact = result.structuredContent.fact;
                  if (
                    fact &&
                    typeof fact === "object" &&
                    "title" in fact &&
                    typeof fact.title === "string"
                  )
                    emit({
                      kind: "notice",
                      text: "Project memory updated · " + fact.title,
                    });
                }
                if (name === "build") emit({ kind: "notice", text: "Build passed." });
                if (name === "playtest") {
                  const { scenario, device, players, film, verdict } = result.structuredContent;
                  if (typeof scenario === "string" && typeof verdict === "string")
                    emit({
                      kind: "notice",
                      text:
                        "Playtest " +
                        scenario +
                        (typeof device === "string" ? " · " + device : "") +
                        (players === 2 ? " · 2 players" : "") +
                        (film ? " · MP4 saved" : "") +
                        " · " +
                        verdict,
                    });
                }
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
              },
            ),
          ),
          (grant) => Effect.sync(grant.revoke),
        );
        let session = sessionId;
        yield* providers[thread.provider].run({
          folder: thread.folder,
          prompt: context ? context + "\n\nUser request:\n" + prompt : prompt,
          ...options,
          signal,
          mcp,
          ask: (request, cancel) =>
            review && !Gateway.reviewTool(request.tool.replace(/^mcp__hephaistos__/, ""))
              ? Promise.resolve(false)
              : ask(request, cancel),
          ...(sessionId ? { sessionId } : {}),
          onEvent: (event) => {
            switch (event.type) {
              case "session":
                session = event.sessionId;
                rememberSession?.(session);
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
              case "usage":
                emit({ kind: "usage", text: "Turn usage", usage: event.usage });
                break;
            }
          },
        });
        return session;
      }).pipe(Effect.scoped),
  } satisfies Services;
});
