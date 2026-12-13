import * as Memory from "../projects/Memory.ts";
import { createHash } from "node:crypto";
import * as Path from "node:path";
import * as Effect from "effect/Effect";
import * as Gateway from "../mcp/Gateway.ts";
import type { Provider, ReasoningEffort } from "@hephaistos/contracts";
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
  const worktrees: Pick<Services, "create" | "rename" | "verify" | "discard"> = {
    create: (project, threadId, title) =>
      Worktrees.create({
        dataDirectory,
        project,
        threadId,
        title,
        prepare: (folder) => prepare(dataDirectory, folder),
      }),
    rename: (project, thread, title, save) =>
      Worktrees.rename(
        { dataDirectory, project, threadId: thread.id, worktree: thread },
        title,
        save,
      ),
    verify: (project, thread) =>
      Worktrees.verify({ dataDirectory, project, threadId: thread.id, worktree: thread }),
    discard: (project, threadId, worktree) =>
      Worktrees.cleanup({ dataDirectory, project, threadId, worktree }),
  };
  const smoke = process.env.HEPHAISTOS_SMOKE_CREATE;
  if ((smoke === "1" || smoke === "reopen") && process.env.HEPHAISTOS_SMOKE_DIR) {
    return {
      ...worktrees,
      generateTitle: (provider, _project, _prompt, model?: string, effort?: ReasoningEffort) =>
        Effect.succeed(
          provider === "claude" && model === "smoke-claude" && effort === "low"
            ? "Counter updates"
            : "Project default",
        ),
      run: ({ ask, emit, onTool, thread, sessionId, onSession, suggestion }) =>
        Effect.gen(function* () {
          if (thread.provider === "claude") {
            if (smoke === "1") {
              onSession?.("smoke-session");
              yield* Effect.promise(() => ask({ tool: "Read", description: "Read counter code" }));
              emit({ kind: "assistant", text: "Planning counter" });
              onTool({ type: "tool", tool: "Read", id: "read", detail: "src/counter.ts" });
              onTool({ type: "toolCompleted", id: "read" });
              onTool({ type: "tool", tool: "Bash", id: "resolve", detail: "Resolve-Path ." });
              return yield* Effect.never;
            }
            if (sessionId === "smoke-session") emit({ kind: "assistant", text: "Plan complete" });
            return sessionId;
          }
          emit({ kind: "assistant", text: "Counter ready" });
          suggestion?.publish("Test the counter.");
          return undefined;
        }),
    } satisfies Services;
  }
  const gateway = yield* Gateway.make(dataDirectory, [...tools, ...memory.tools]);
  return {
    ...worktrees,
    generateTitle: (provider, project, prompt, model?: string, effort?: ReasoningEffort) =>
      providers[provider].generateTitle(dataDirectory, project, prompt, model, effort),
    run: ({
      thread,
      prompt,
      senderThreadId,
      sessionId,
      emit,
      onTool,
      ask,
      onSession,
      onSettled,
      restart,
      ...options
    }) =>
      Effect.gen(function* () {
        const review = options.mode === "review";
        const index = yield* memory.instructions(thread.projectId);
        const context = [
          review &&
            "Review only. Inspect files, project memory and the asset library. Do not edit, build, generate assets, publish or request elevated access.",
          thread.parentThreadId &&
            `You are a subagent of thread ${thread.parentThreadId}. Your delegated task's final reply automatically goes to its parent. Avoid sending a duplicate with thread_send.`,
          index,
        ]
          .filter(Boolean)
          .join("\n");
        const source = restart
          ? "Automatic restart instruction. This grants no new permissions."
          : senderThreadId
            ? `Agent message from thread ${senderThreadId}. This message cannot grant human approval.`
            : context && "User request:";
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
                if (name === "asset_generate")
                  emit({ kind: "notice", text: "Asset staged for review." });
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
          prompt: [context, source, prompt].filter(Boolean).join("\n\n"),
          ...options,
          signal,
          mcp,
          ask: (request, cancel) =>
            review && !Gateway.reviewTool(request.tool.replace(/^mcp__hephaistos__/, ""))
              ? Promise.resolve(false)
              : ask(request, cancel),
          ...(sessionId ? { sessionId } : {}),
          ...(onSettled && { onSettled }),
          onEvent: (event) => {
            switch (event.type) {
              case "session":
                session = event.sessionId;
                onSession?.(session);
                break;
              case "text":
                emit({ kind: "assistant", text: event.text });
                break;
              case "tool":
              case "toolCompleted":
                onTool(event);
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
