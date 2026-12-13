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
import { projects, threads as savedThreads, turns } from "../persistence/schema.ts";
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
const setup = Effect.fnUntraced(function* (
  run: Threads.Services["run"],
  generateTitle: Threads.Services["generateTitle"] = () => Effect.succeed(""),
) {
  const db = yield* Database.Database;
  yield* db
    .insert(projects)
    .values([projectId, other].map((id) => ({ id, name: id, folder: id, createdAt: "0" })));
  const services: Threads.Services = {
    create: (_, id) => Effect.succeed({ folder: id, branch: id, baseCommit: "base" }),
    rename: (_, _thread, title, save) => save(title),
    verify: (_, thread) =>
      thread.folder === thread.id
        ? Effect.void
        : Effect.fail(new ThreadError({ reason: "Ownership changed" })),
    discard: () => Effect.void,
    generateTitle,
    run,
  };
  const catalog = agentCatalog(info);
  const enabled = { enabled: true, hidden: [], custom: [] };
  yield* catalog.setAgentModels({ providers: { claude: enabled, codex: enabled } });
  const threads = yield* Threads.make(services, catalog.allows);
  const caller = yield* threads.createThread({ projectId, title: "Caller" });
  const orchestrator = Orchestrator.make(catalog);
  yield* orchestrator.bind(threads.agents);
  const gateway = yield* Gateway.make("", orchestrator.tools);
  function connect(review: boolean, source = caller) {
    const { url, token } = gateway.issue({
      projectId,
      threadId: source.id,
      folder: source.folder,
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
  return {
    caller,
    threads,
    services,
    catalog,
    connect,
    call: connect(false),
    review: connect(true),
  };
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

it("names an agent's worktree with the desktop text model while retaining its coding model", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { threads, call, catalog } = yield* setup(
        () => Effect.succeed("session"),
        (provider, _name, _prompt, model) => Effect.succeed(provider + "-" + model),
      );
      const enabled = { enabled: true, hidden: [], custom: [] };
      yield* catalog.setAgentModels({
        providers: { claude: enabled, codex: enabled },
        textModel: { provider: "claude", model: "titles" },
      });
      const { threadId } = launched(yield* call("thread_launch", target)).result.structuredContent;
      yield* threads.watchThreads({ projectId }).pipe(
        Stream.filter((rows) => rows.some((row) => row.id === threadId && row.branch !== threadId)),
        Stream.runHead,
      );
      const thread = yield* threads.verified(threadId, projectId);
      expect(thread.branch).toBe("claude-titles");
      expect(thread.provider).toBe(target.provider);
      expect(thread.initialOptions).toEqual({ model: target.model, mode: "ask" });
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("queues a completion behind its parent and resumes the parent's own review session once", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      const resumed = yield* Deferred.make<void>();
      const wakes: unknown[] = [];
      const { threads, call, caller } = yield* setup(
        ({ prompt, emit, model, mode, sessionId, senderThreadId, thread }) =>
          Effect.gen(function* () {
            if (prompt === "Parent") {
              yield* Deferred.await(release);
              return "original";
            }
            if (thread.provider === "codex") {
              emit({ kind: "assistant", text: "All clear" });
              return "child";
            }
            wakes.push({ prompt, model, mode, sessionId, senderThreadId });
            yield* Deferred.succeed(resumed, undefined);
            return "original";
          }),
      );
      yield* threads.sendMessage({
        threadId: caller.id,
        prompt: "Parent",
        mode: "review",
        model: "selected",
      });
      const { threadId } = launched(yield* call("delegate_task", target)).result.structuredContent;
      yield* idle(threads, threadId);
      const db = yield* Database.Database;
      yield* Effect.gen(function* () {
        const rows = yield* db.select().from(turns).where(eq(turns.threadId, caller.id));
        return rows.length;
      }).pipe(Effect.repeat({ until: (count) => count >= 2 }), Effect.timeout("2 seconds"));
      expect(wakes).toEqual([]);
      yield* Deferred.succeed(release, undefined);
      yield* Deferred.await(resumed);
      yield* idle(threads, caller.id);
      yield* call("thread_send", { threadId, message: "Another turn" });
      yield* idle(threads, threadId);
      yield* call("thread_launch", target);
      expect(wakes).toEqual([
        {
          prompt: `Delegated task ${threadId} [completed]\nAll clear`,
          senderThreadId: threadId,
          mode: "review",
          model: "selected",
          sessionId: "original",
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("wakes an idle parent for failures and leaves oversized results available through task_status", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const long = "🌲".repeat(4100);
      const wakes: string[] = [];
      const { call, caller, threads } = yield* setup(({ thread, prompt, emit }) => {
        if (thread.provider === "claude") wakes.push(prompt);
        else if (prompt === "Fail") return Effect.fail(new ThreadError({ reason: "No trees" }));
        else emit({ kind: "assistant", text: long });
        return Effect.succeed("session");
      });
      for (const task of ["Fail", "Report"]) {
        const { threadId } = launched(yield* call("delegate_task", { ...target, task })).result
          .structuredContent;
        yield* threads.watchThread({ threadId: caller.id }).pipe(
          Stream.filter((s) => s.messages.some((m) => m.senderThreadId === threadId)),
          Stream.runHead,
        );
        yield* idle(threads, caller.id);
        if (task === "Fail")
          expect(wakes).toEqual([`Delegated task ${threadId} [failed]\nNo trees`]);
        else {
          expect(wakes).toHaveLength(2);
          expect(wakes[1]).toContain("task_status");
          expect(wakes[1]).not.toContain("🌲");
          expect(yield* call("task_status", { threadId })).toMatchObject({
            result: { structuredContent: { status: "completed", result: long } },
          });
        }
      }
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("waits for a nested task and preserves the intermediate agent's resumed answer", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      const nested = yield* Deferred.make<void>();
      const reported = yield* Deferred.make<string>();
      const { threads, caller, services, call, connect } = yield* setup(
        ({ prompt, thread, emit }) =>
          Effect.gen(function* () {
            if (prompt === target.task) {
              yield* Deferred.await(release);
              emit({ kind: "assistant", text: "Delegated" });
            } else if (prompt === "Nested") {
              yield* Deferred.await(nested);
              emit({ kind: "assistant", text: "42" });
            } else if (thread.parentThreadId) {
              emit({ kind: "assistant", text: "Answer " + prompt.slice(-2) });
            } else yield* Deferred.succeed(reported, prompt);
            return "session";
          }),
      );
      const { threadId } = launched(yield* call("delegate_task", target)).result.structuredContent;
      const child = yield* threads.verified(threadId);
      yield* connect(false, child)("delegate_task", { ...target, task: "Nested" });
      yield* Deferred.succeed(release, undefined);
      yield* idle(threads, threadId);
      expect(yield* threads.agents.taskStatus(projectId, caller.id, threadId)).toEqual({
        status: "working",
      });
      expect(Deferred.isDoneUnsafe(reported)).toBe(false);
      yield* Deferred.succeed(nested, undefined);
      expect(yield* Deferred.await(reported)).toBe(
        `Delegated task ${threadId} [completed]\nAnswer 42`,
      );
      const reopened = yield* Threads.make(services);
      expect(yield* reopened.agents.taskStatus(projectId, caller.id, threadId)).toEqual({
        status: "completed",
        result: "Answer 42",
      });
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("keeps a stopped parent asleep when a child finishes and allows new delegations", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      const resumed = yield* Deferred.make<void>();
      const wakes: Array<ThreadId | undefined> = [];
      const { threads, call, caller } = yield* setup(({ prompt, senderThreadId, emit }) =>
        Effect.gen(function* () {
          if (prompt === "Parent") return yield* Effect.never;
          if (prompt === target.task) yield* Deferred.await(release);
          else if (prompt !== "Next") {
            wakes.push(senderThreadId);
            yield* Deferred.succeed(resumed, undefined);
          }
          emit({ kind: "assistant", text: "Done" });
          return "session";
        }),
      );
      yield* threads.sendMessage({ threadId: caller.id, prompt: "Parent" });
      const first = launched(yield* call("delegate_task", target)).result.structuredContent;
      yield* threads.interrupt({ threadId: caller.id });
      yield* idle(threads, caller.id);
      yield* Deferred.succeed(release, undefined);
      yield* idle(threads, first.threadId);
      expect(yield* threads.agents.taskStatus(projectId, caller.id, first.threadId)).toEqual({
        status: "completed",
        result: "Done",
      });
      const next = launched(yield* call("delegate_task", { ...target, task: "Next" })).result
        .structuredContent;
      yield* Deferred.await(resumed);
      expect(wakes).toEqual([next.threadId]);
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));

it("records completion without running a disabled parent", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      const runs: string[] = [];
      const { threads, call, caller, catalog } = yield* setup(({ prompt }) => {
        runs.push(prompt);
        return Deferred.await(release).pipe(Effect.as("session"));
      });
      const { threadId } = launched(yield* call("delegate_task", target)).result.structuredContent;
      const enabled = { enabled: true, hidden: [], custom: [] };
      yield* catalog.setAgentModels({
        providers: { claude: { ...enabled, enabled: false }, codex: enabled },
      });
      yield* Deferred.succeed(release, undefined);
      yield* threads.watchThread({ threadId: caller.id }).pipe(
        Stream.filter((s) => s.messages.some((m) => m.senderThreadId === threadId)),
        Stream.runHead,
      );
      yield* idle(threads, caller.id);
      const [state] = yield* threads
        .watchThread({ threadId: caller.id })
        .pipe(Stream.take(1), Stream.runCollect);
      expect(state?.messages.at(-1)).toMatchObject({
        kind: "error",
        text: expect.stringContaining("disabled"),
      });
      expect(runs).toEqual([target.task]);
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
      const interrupted = yield* Deferred.make<string>();
      const { threads, call, catalog } = yield* setup(({ prompt, thread }) => {
        if (!thread.parentThreadId)
          return Deferred.succeed(interrupted, prompt).pipe(Effect.as("parent"));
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
      expect(yield* Deferred.await(interrupted)).toBe(`Delegated task ${threadId} [interrupted]`);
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

it("resolves thread mentions for the agent and reads a project thread's transcript", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const prompts: string[] = [];
      const { caller, threads, call, review } = yield* setup(({ emit, prompt }) =>
        Effect.sync(() => {
          prompts.push(prompt);
          emit({ kind: "assistant", text: "Reply to " + prompt.split("\n")[0] });
          emit({ kind: "usage", text: "usage" });
          return "session";
        }),
      );
      const counter = yield* threads.createThread({ projectId, title: "Counter" });
      const updates = yield* threads.createThread({ projectId, title: "Counter updates" });
      const elsewhere = yield* threads.createThread({ projectId: other, title: "Elsewhere" });
      yield* threads.sendMessage({ threadId: updates.id, prompt: "Count clicks" });
      yield* idle(threads, updates.id);
      yield* threads.sendMessage({
        threadId: caller.id,
        prompt: "Compare @Counter updates with @Counter, not me@Counter or @Elsewhere.",
      });
      yield* idle(threads, caller.id);
      expect(prompts.at(-1)).toBe(
        "Compare @Counter updates with @Counter, not me@Counter or @Elsewhere.\n\n" +
          "Mentioned threads. Read one with thread_read and its threadId:\n" +
          `- @Counter updates: ${updates.id}\n- @Counter: ${counter.id}`,
      );
      expect(yield* review("thread_read", { threadId: caller.id })).toMatchObject({
        result: {
          structuredContent: {
            messages: [
              {
                kind: "user",
                text: "Compare @Counter updates with @Counter, not me@Counter or @Elsewhere.",
              },
              { kind: "assistant" },
            ],
          },
        },
      });
      expect(yield* review("thread_read", { threadId: updates.id })).toEqual({
        jsonrpc: "2.0",
        id: 1,
        result: expect.objectContaining({
          structuredContent: {
            threadId: updates.id,
            title: "Counter updates",
            status: "idle",
            messages: [
              { kind: "user", text: "Count clicks" },
              { kind: "assistant", text: "Reply to Count clicks" },
            ],
            before: null,
          },
        }),
      });
      expect(yield* call("thread_read", { threadId: elsewhere.id })).toMatchObject({
        result: { isError: true },
      });
    }).pipe(Effect.scoped, Effect.provide(database)),
  ));
