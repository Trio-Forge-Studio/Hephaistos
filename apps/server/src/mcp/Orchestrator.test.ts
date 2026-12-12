import { resolve } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  ProjectId,
  ThreadId,
  ThreadError,
  type Provider,
  type ProviderInfo,
} from "@hephaistos/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { expect, it, onTestFinished } from "vitest";
import * as Database from "../persistence/Database.ts";
import { agentCatalog } from "../providers/Providers.ts";
import { eq } from "drizzle-orm";
import { projects, threads as savedThreads } from "../persistence/schema.ts";
import * as Threads from "../threads/Threads.ts";
import * as Gateway from "./Gateway.ts";
import * as Orchestrator from "./Orchestrator.ts";

const database = Database.layer({
  filename: ":memory:",
  migrationsFolder: resolve(import.meta.dirname, "../../drizzle"),
});
const projectId = ProjectId.make("game");
const other = ProjectId.make("other");
const info = (provider: Provider): Effect.Effect<ProviderInfo> =>
  Effect.succeed({
    status: "connected",
    version: "",
    runtimePath: "private",
    account: "private",
    plan: "",
    limits: [],
    models: [{ id: provider + "-model", name: provider }],
  });
const setup = Effect.fnUntraced(function* (run: Threads.Services["run"]) {
  const db = yield* Database.Database;
  yield* db
    .insert(projects)
    .values([projectId, other].map((id) => ({ id, name: id, folder: id, createdAt: "0" })));
  const services: Threads.Services = {
    create: (_, id) => Effect.succeed({ folder: id, branch: id, baseCommit: "base" }),
    verify: (_, thread) =>
      thread.folder === thread.id
        ? Effect.void
        : Effect.fail(new ThreadError({ reason: "Ownership changed" })),
    discard: () => Effect.void,
    generateTitle: () => Effect.succeed(""),
    run,
  };
  const catalog = agentCatalog(info);
  const enabled = { enabled: true, hidden: [], custom: [] };
  yield* catalog.setAgentModels({ providers: { claude: enabled, codex: enabled } });
  const threads = yield* Threads.make(services, catalog.allows);
  const caller = yield* threads.createThread({ projectId, title: "Caller" });
  const orchestrator = Orchestrator.make(catalog.models);
  yield* orchestrator.bind(threads.agents);
  const gateway = yield* Gateway.make("", orchestrator.tools);
  function connect(review: boolean) {
    const { url, token } = gateway.issue({
      projectId,
      threadId: caller.id,
      folder: caller.folder,
      review,
    });
    return (name: string, args = {}) =>
      Effect.promise(async () => {
        const response = await fetch(url, {
          method: "POST",
          headers: { authorization: "Bearer " + token, "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        });
        return (await response.json()) as unknown;
      });
  }
  return { caller, threads, services, catalog, call: connect(false), review: connect(true) };
});
const target = { provider: "codex", model: "codex-model", task: "Check trees" };
const launched = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      structuredContent: Schema.Struct({
        threadId: ThreadId,
        parentThreadId: Schema.NullOr(ThreadId),
      }),
    }),
  }),
);
const idle = (threads: Effect.Success<ReturnType<typeof Threads.make>>, threadId: ThreadId) =>
  threads.watchThread({ threadId }).pipe(
    Stream.filter((state) => !state.running),
    Stream.runHead,
  );

it("launches separate worktrees and restores the delegated result with its parent", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { caller, threads, services, call, review } = yield* setup(
        ({ emit, thread, model, mode, prompt }) =>
          Effect.sync(() => {
            emit({ kind: "assistant", text: [thread.provider, model, mode, prompt].join(" ") });
            emit({ kind: "usage", text: "usage" });
            return "session";
          }),
      );
      const capabilities = yield* review("orchestrator_capabilities");
      expect(capabilities).toMatchObject({
        result: {
          structuredContent: {
            threadId: caller.id,
            providers: [
              { provider: "codex", models: ["codex-model"] },
              { provider: "claude", models: ["claude-model"] },
            ],
          },
        },
      });
      expect(JSON.stringify(capabilities)).not.toContain("private");
      const child = launched(yield* call("delegate_task", target)).result.structuredContent;
      const peer = launched(
        yield* call("thread_launch", {
          provider: "claude",
          model: "claude-model",
          task: "Inspect",
        }),
      ).result.structuredContent;
      expect(child.parentThreadId).toBe(caller.id);
      expect(peer.parentThreadId).toBeNull();
      yield* idle(threads, child.threadId);
      yield* idle(threads, peer.threadId);
      const reopened = yield* Threads.make(services);
      expect(new Set((yield* reopened.listThreads({ projectId })).map((t) => t.folder)).size).toBe(
        3,
      );
      const task = { status: "completed", result: "codex codex-model ask Check trees" };
      expect(yield* reopened.agents.taskStatus(projectId, caller.id, child.threadId)).toEqual(task);
      expect(yield* review("task_status", { threadId: child.threadId })).toMatchObject({
        result: { structuredContent: task },
      });
      expect(yield* call("task_status", { threadId: peer.threadId })).toMatchObject({
        result: { isError: true },
      });
      const list = yield* review("thread_list");
      expect(JSON.stringify(list)).not.toContain(task.result);
      expect(list).toMatchObject({
        result: {
          structuredContent: {
            threads: expect.arrayContaining([
              expect.objectContaining(child),
              expect.objectContaining(peer),
            ]),
          },
        },
      });
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("starts attributed turns in order after a busy review turn and resumes its session", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const finished = yield* Deferred.make<void>();
      const received: unknown[] = [];
      const { caller, threads, call } = yield* setup(
        ({ prompt, senderThreadId, mode, model, sessionId, emit }) =>
          Effect.gen(function* () {
            received.push({ prompt, senderThreadId, mode, model, sessionId });
            if (prompt === "Wait") yield* Deferred.await(gate);
            emit({ kind: "assistant", text: "Done" });
            if (prompt.endsWith("second")) yield* Deferred.succeed(finished, undefined);
            return "resumed";
          }),
      );
      const { id: threadId } = yield* threads.createThread({ projectId, title: "Recipient" });
      yield* threads.sendMessage({ threadId, prompt: "Wait", mode: "review", model: "selected" });
      for (const message of ["first", "second"]) {
        expect(yield* call("thread_send", { threadId, message })).toMatchObject({
          result: { structuredContent: { status: "queued" } },
        });
      }
      expect(received).toHaveLength(1);
      yield* Effect.flip(threads.sendMessage({ threadId, prompt: "Busy" }));
      expect(yield* call("thread_list")).toMatchObject({
        result: {
          structuredContent: {
            threads: expect.arrayContaining([
              expect.objectContaining({ threadId, status: "working" }),
            ]),
          },
        },
      });
      yield* Deferred.succeed(gate, undefined);
      yield* Deferred.await(finished);
      yield* idle(threads, threadId);
      const expected = (message: string) => ({
        mode: "review",
        model: "selected",
        sessionId: "resumed",
        prompt: message,
        senderThreadId: caller.id,
      });
      expect(received.slice(1)).toEqual([expected("first"), expected("second")]);
      expect(yield* call("thread_send", { threadId, message: "third" })).toMatchObject({
        result: { structuredContent: { status: "started" } },
      });
      yield* idle(threads, threadId);
      expect(received.at(-1)).toEqual(expected("third"));
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("keeps an accepted message visible after shutdown without replaying it", async () => {
  const home = await mkdtemp(resolve(tmpdir(), "hephaistos-relay-"));
  onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const storage = () =>
    Database.layer({
      filename: resolve(home, "relay.sqlite"),
      migrationsFolder: resolve(import.meta.dirname, "../../drizzle"),
    });
  const received: string[] = [];
  const {
    threadId: childId,
    caller,
    services,
  } = await Effect.runPromise(
    Effect.gen(function* () {
      const fixture = yield* setup(({ prompt }) => {
        received.push(prompt);
        return Effect.never;
      });
      const { threadId } = launched(yield* fixture.call("delegate_task", target)).result
        .structuredContent;
      expect(yield* fixture.call("thread_send", { threadId, message: "Later" })).toMatchObject({
        result: { structuredContent: { status: "queued" } },
      });
      return { ...fixture, threadId };
    }).pipe(Effect.scoped, Effect.provide(storage())),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      const reopened = yield* Threads.make(services);
      expect(yield* reopened.agents.taskStatus(projectId, caller.id, childId)).toEqual({
        status: "interrupted",
      });
      const [state] = yield* reopened
        .watchThread({ threadId: childId })
        .pipe(Stream.take(1), Stream.runCollect);
      expect(state?.running).toBe(false);
      expect(state?.messages.slice(-2)).toMatchObject([
        { senderThreadId: caller.id, text: "Later" },
        { kind: "notice", text: expect.stringContaining("stopped") },
      ]);
      expect(received).toEqual([target.task]);
    }).pipe(Effect.scoped, Effect.provide(storage())),
  );
});

it("rejects foreign, self, spoofed, unlisted and review mutations before a turn starts", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { caller, threads, call, review } = yield* setup(() => Effect.die("Unexpected turn"));
      const foreign = yield* threads.createThread({ projectId: other, title: "Foreign" });
      for (const threadId of [caller.id, foreign.id]) {
        expect(yield* call("thread_send", { threadId, message: "Hi" })).toMatchObject({
          result: { isError: true },
        });
      }
      expect(JSON.stringify(yield* call("thread_list"))).not.toContain(foreign.id);
      expect(yield* call("delegate_task", { ...target, model: "claude-model" })).toMatchObject({
        result: { isError: true },
      });
      for (const extra of [
        { projectId: other },
        { mode: "ask" },
        { task: " " },
        { provider: "other" },
      ]) {
        expect(yield* call("thread_launch", { ...target, ...extra })).toMatchObject({
          error: { code: -32602 },
        });
      }
      for (const name of ["thread_launch", "delegate_task", "thread_send"]) {
        expect(
          yield* review(
            name,
            name === "thread_send" ? { threadId: caller.id, message: "Hi" } : target,
          ),
        ).toMatchObject({ error: { code: -32602 } });
      }
      expect(yield* threads.listThreads({ projectId })).toEqual([caller]);
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("rechecks ownership just before delivering queued work", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const { threads, call } = yield* setup(({ prompt }) =>
        prompt === "Wait"
          ? Deferred.await(gate).pipe(Effect.as("session"))
          : Effect.succeed("unexpected"),
      );
      const { id: threadId } = yield* threads.startThread({
        projectId,
        provider: "claude",
        prompt: "Wait",
      });
      expect(yield* call("thread_send", { threadId, message: "Later" })).toMatchObject({
        result: { structuredContent: { status: "queued" } },
      });
      const db = yield* Database.Database;
      yield* db
        .update(savedThreads)
        .set({ folder: "foreign" })
        .where(eq(savedThreads.id, threadId));
      yield* Deferred.succeed(gate, undefined);
      yield* idle(threads, threadId);
      const [state] = yield* threads
        .watchThread({ threadId })
        .pipe(Stream.take(1), Stream.runCollect);
      expect(state?.messages).toContainEqual(
        expect.objectContaining({ kind: "error", text: "Ownership changed" }),
      );
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("stops queued deliveries too and keeps the original task outcome after later messages", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const received: string[] = [];
      const { threads, call, catalog } = yield* setup(({ prompt }) => {
        received.push(prompt);
        return prompt === target.task ? Effect.never : Effect.succeed("session");
      });
      const { threadId } = launched(yield* call("delegate_task", target)).result.structuredContent;
      const status = () => call("task_status", { threadId });
      expect(yield* status()).toMatchObject({
        result: { structuredContent: { status: "working" } },
      });
      for (const message of ["One", "Two"])
        expect(yield* call("thread_send", { threadId, message })).toMatchObject({
          result: { structuredContent: { status: "queued" } },
        });
      yield* threads.interrupt({ threadId });
      yield* idle(threads, threadId);
      expect(received).toEqual([target.task]);
      expect(yield* call("thread_send", { threadId, message: "Resume" })).toMatchObject({
        result: { structuredContent: { status: "started" } },
      });
      yield* idle(threads, threadId);
      expect(yield* status()).toMatchObject({
        result: { structuredContent: { status: "interrupted" } },
      });
      const disabled = { enabled: false, hidden: [], custom: [] };
      yield* catalog.setAgentModels({ providers: { codex: disabled, claude: disabled } });
      expect(yield* call("thread_send", { threadId, message: "Disabled" })).toMatchObject({
        result: { isError: true },
      });
      expect(received).toEqual([target.task, "Resume"]);
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));
