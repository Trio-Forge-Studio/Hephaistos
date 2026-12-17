import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadError, ThreadId } from "@rofoundry/contracts";
import { sql } from "drizzle-orm";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as Database from "../persistence/Database.ts";
import { projects, threads, turns } from "../persistence/schema.ts";
import { launchGuard, make, type Services } from "./Threads.ts";

const database = Database.layer({
  filename: ":memory:",
  migrationsFolder: resolve(import.meta.dirname, "../../drizzle"),
});
const projectId = ProjectId.make("game");
const game = Effect.gen(function* () {
  const db = yield* Database.Database;
  yield* db
    .insert(projects)
    .values({ id: projectId, name: "Game", folder: "game", createdAt: "0" });
  return db;
});

const services: Services = {
  create: (_, id, title) => Effect.succeed({ folder: id, branch: title, baseCommit: "base" }),
  rename: (_, _thread, title, save) => save(title),
  verify: () => Effect.void,
  discard: () => Effect.void,
  generateTitle: () => Effect.die("Unexpected title request"),
  run: () => Effect.die("Unexpected turn"),
};
const snapshot = <A, E>(stream: Stream.Stream<A, E>) =>
  stream.pipe(Stream.runHead, Effect.map(Option.getOrThrow));

it.effect(
  "pause drains a turn and preserves its provider session across restart without replay",
  () =>
    Effect.gen(function* () {
      yield* game;
      const calls: string[] = [];
      const stopped: string[] = [];
      const canLaunch = yield* launchGuard;
      const agent: Services = {
        ...services,
        run: ({ sessionId, prompt, emit, ask, onSession }) =>
          Effect.gen(function* () {
            calls.push(prompt);
            if (prompt === "build") {
              onSession?.("saved");
              emit({ kind: "assistant", text: "started" });
              yield* Effect.promise((signal) => ask({ tool: "Edit", description: "HUD" }, signal));
              return yield* Effect.never;
            }
            emit({ kind: "assistant", text: sessionId ?? "different thread" });
            return sessionId;
          }),
      };
      const hub = yield* make(agent, undefined, undefined, (id) =>
        Effect.sync(() => {
          stopped.push(id);
        }),
      );
      const { id: threadId } = yield* hub.createThread({
        projectId,
        title: "Changes",
        provider: "codex",
      });
      const other = yield* hub.createThread({ projectId, title: "Untouched" });
      const ref = { threadId };
      yield* hub.sendMessage({ ...ref, prompt: "build" });
      const permission = yield* snapshot(
        hub.watchThread(ref).pipe(Stream.filter((s) => !!s.permission)),
      );
      assert.isOk(permission.permission);
      yield* hub.pauseThread(ref);
      assert.deepEqual(stopped, [threadId]);
      yield* Effect.flip(hub.respond({ ...ref, requestId: permission.permission.id, allow: true }));
      assert.include((yield* Effect.flip(canLaunch(threadId))).message, "paused");
      assert.equal(
        (yield* hub.agents.listAgents(projectId)).find((item) => item.threadId === threadId)
          ?.status,
        "paused",
      );
      assert.include(
        (yield* Effect.flip(hub.agents.sendFromThread(projectId, other.id, threadId, "wake")))
          .message,
        "paused",
      );
      yield* canLaunch(other.id);
      const next = yield* make(agent);
      const rows = yield* snapshot(next.watchThreads({ projectId }));
      assert.isTrue(rows.find((t) => t.id === threadId)?.paused);
      assert.isFalse(rows.find((t) => t.id === other.id)?.paused);
      const saved = yield* snapshot(next.watchThread(ref));
      assert.isNull(saved.permission);
      assert.isFalse(saved.running);
      assert.deepEqual(
        saved.messages.map((m) => m.text),
        ["build", "started", "Turn stopped."],
      );
      assert.include(
        (yield* Effect.flip(next.sendMessage({ ...ref, prompt: "blocked" }))).message,
        "paused",
      );
      yield* next.resumeThread(ref);
      yield* next.resumeThread(ref);
      yield* canLaunch(threadId);
      assert.deepEqual(calls, ["build"]);
      yield* next.sendMessage({ ...ref, prompt: "continue" });
      const done = yield* snapshot(next.watchThread(ref).pipe(Stream.filter((s) => !s.running)));
      assert.equal(done.messages.at(-1)?.text, "saved");
      assert.deepEqual(calls, ["build", "continue"]);
    }).pipe(Effect.provide(database)),
);

type LiveTurn = Parameters<Services["run"]>[0];

it.effect("counts thread activity and alerts only for approvals and settled top-level turns", () =>
  Effect.gen(function* () {
    const db = yield* game;
    const other = ProjectId.make("other");
    yield* db
      .insert(projects)
      .values({ id: other, name: "Other", folder: "other", createdAt: "0" });
    const hub = yield* make({
      ...services,
      generateTitle: () => Effect.succeed("Child"),
      run: ({ prompt, ask }) => {
        if (prompt === "fail") return Effect.fail(new ThreadError({ reason: "Failed" }));
        if (prompt === "approve") void ask({ tool: "Edit", description: "pending" });
        return prompt === "work" || prompt === "approve" ? Effect.never : Effect.succeed("session");
      },
    });
    const parent = yield* hub.createThread({ projectId, title: "Parent" });
    const peer = yield* hub.createThread({ projectId: other, title: "Peer" });
    const alerts = yield* Stream.toQueue(hub.watchThreadAlerts(), { capacity: 8 });
    const activity = snapshot(hub.watchThreadActivity());
    const idle = snapshot(
      hub.watchThread({ threadId: parent.id }).pipe(Stream.filter((state) => !state.running)),
    );
    assert.deepStrictEqual((yield* activity).projects, {});
    yield* hub.sendMessage({ threadId: parent.id, prompt: "finish" });
    yield* idle;
    const alert = { threadId: parent.id, projectId, title: parent.title };
    assert.deepStrictEqual(yield* Queue.take(alerts), { ...alert, kind: "done" });
    assert.strictEqual((yield* hub.agents.listAgents(projectId))[0]?.status, "idle");
    yield* hub.agents.launch(
      { projectId, prompt: "work", provider: "codex" },
      { senderThreadId: parent.id, parentThreadId: parent.id },
    );
    yield* hub.sendMessage({ threadId: peer.id, prompt: "approve" });
    yield* snapshot(
      hub.watchThread({ threadId: peer.id }).pipe(Stream.filter((state) => !!state.permission)),
    );
    assert.deepStrictEqual(yield* Queue.take(alerts), {
      threadId: peer.id,
      projectId: other,
      title: peer.title,
      kind: "waiting",
    });
    assert.deepStrictEqual((yield* activity).projects, {
      [projectId]: { working: 1, waiting: 0, done: 1, failed: 0 },
      [other]: { working: 0, waiting: 1, done: 0, failed: 0 },
    });
    yield* hub.sendMessage({ threadId: parent.id, prompt: "work" });
    assert.deepStrictEqual((yield* activity).projects[projectId], {
      working: 2,
      waiting: 0,
      done: 0,
      failed: 0,
    });
    yield* hub.interrupt({ threadId: parent.id });
    yield* idle;
    assert.deepStrictEqual((yield* activity).projects[projectId], {
      working: 1,
      waiting: 0,
      done: 0,
      failed: 0,
    });
    yield* hub.sendMessage({ threadId: parent.id, prompt: "fail" });
    assert.deepStrictEqual(yield* Queue.take(alerts), { ...alert, kind: "failed" });
    yield* idle;
    assert.deepStrictEqual((yield* activity).projects[projectId], {
      working: 1,
      waiting: 0,
      done: 0,
      failed: 1,
    });
    yield* hub.agents.launch(
      { projectId, prompt: "finish", provider: "codex" },
      { senderThreadId: parent.id, parentThreadId: parent.id },
    );
    assert.deepStrictEqual(yield* Queue.take(alerts), { ...alert, kind: "done" });
  }).pipe(Effect.provide(database)),
);

const interruptedThread = (
  beforeShutdown?: (
    input: LiveTurn,
    hub: Effect.Success<ReturnType<typeof make>>,
  ) => Effect.Effect<unknown, Error>,
  accepted = true,
) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<LiveTurn>();
    const hub = yield* make({
      ...services,
      generateTitle: () => Effect.succeed("Restart"),
      run: (input) => Deferred.succeed(started, input).pipe(Effect.andThen(Effect.never)),
    });
    const thread = yield* hub.startThread({
      projectId,
      provider: "codex",
      prompt: "Original request",
      mode: "acceptEdits",
      model: "selected",
      effort: "high",
      fast: true,
    });
    const input = yield* Deferred.await(started);
    if (accepted) input.onSession?.("native");
    input.emit({ kind: "assistant", text: "partial" });
    if (beforeShutdown) yield* beforeShutdown(input, hub);
    return thread.id;
  }).pipe(Effect.scoped);

it.effect(
  "continues an accepted first turn once with its partial output, session and options",
  () =>
    Effect.gen(function* () {
      const db = yield* game;
      const threadId = yield* interruptedThread();
      const calls: LiveTurn[] = [];
      const started = yield* Deferred.make<void>();
      let verified = 0;
      const reopen = () =>
        make({
          ...services,
          verify: () =>
            Effect.sync(() => {
              verified++;
            }),
          run: (input) =>
            Effect.sync(() => {
              calls.push(input);
              Deferred.doneUnsafe(started, Effect.void);
              input.onSession?.("native");
            }).pipe(Effect.andThen(Effect.never)),
        });
      yield* Effect.gen(function* () {
        const hub = yield* reopen();
        assert.lengthOf(calls, 0);
        yield* hub.syncRestarts(true);
        yield* hub.syncRestarts(true);
        yield* Deferred.await(started);
        assert.lengthOf(calls, 1);
        const input = calls[0]!;
        assert.strictEqual(input.sessionId, "native");
        assert.strictEqual(input.mode, "acceptEdits");
        assert.strictEqual(input.model, "selected");
        assert.strictEqual(input.effort, "high");
        assert.isTrue(input.fast);
        assert.include(input.prompt, "already took effect");
        assert.notInclude(input.prompt, "Original request");
        assert.strictEqual(verified, 1);
        const chat = yield* snapshot(hub.watchThread({ threadId }));
        assert.deepStrictEqual(
          chat.messages.map((m) => m.text),
          [
            "Original request",
            "partial",
            "Turn stopped.",
            "Continuing after the server restarted.",
          ],
        );
        yield* hub.interrupt({ threadId });
      }).pipe(Effect.scoped);
      const again = yield* reopen();
      yield* again.syncRestarts(true);
      assert.lengthOf(calls, 1);
      const rows = yield* db.select().from(turns);
      assert.lengthOf(rows, 2);
      assert.strictEqual(rows[1]?.restartOf, rows[0]?.id);
    }).pipe(Effect.provide(database)),
);

it.effect("allows another clean restart but limits a chain to three in five minutes", () =>
  Effect.gen(function* () {
    yield* game;
    const threadId = yield* interruptedThread();
    const calls: LiveTurn[] = [];
    for (let attempt = 1; attempt <= 4; attempt++) {
      yield* Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const hub = yield* make({
          ...services,
          run: (input) => {
            calls.push(input);
            input.onSession?.("native");
            return Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
          },
        });
        yield* hub.syncRestarts(true);
        assert.strictEqual((yield* snapshot(hub.watchThread({ threadId }))).running, attempt <= 3);
        if (attempt <= 3) yield* Deferred.await(started);
        assert.lengthOf(calls, Math.min(attempt, 3));
      }).pipe(Effect.scoped);
    }
    assert.isTrue(calls.every((input) => input.sessionId === "native"));
  }).pipe(Effect.provide(database)),
);

it.effect("a parent's Stop keeps its delegated child from restarting", () =>
  Effect.gen(function* () {
    yield* game;
    const child = yield* Effect.gen(function* () {
      const started = yield* Deferred.make<LiveTurn>();
      const hub = yield* make({
        ...services,
        generateTitle: () => Effect.succeed("Child"),
        run: (input) => Deferred.succeed(started, input).pipe(Effect.andThen(Effect.never)),
      });
      const parent = yield* hub.createThread({ projectId, title: "Parent" });
      const task = yield* hub.agents.launch(
        { projectId, prompt: "Task", provider: "claude" },
        { senderThreadId: parent.id, parentThreadId: parent.id },
      );
      (yield* Deferred.await(started)).onSession?.("child");
      yield* hub.interrupt({ threadId: parent.id });
      return task;
    }).pipe(Effect.scoped);
    const hub = yield* make(services);
    yield* hub.syncRestarts(true);
    const chat = yield* snapshot(hub.watchThread({ threadId: child.id }));
    assert.isFalse(chat.running);
    assert.deepStrictEqual(
      chat.messages.map((m) => m.text),
      ["Task", "Turn stopped."],
    );
  }).pipe(Effect.provide(database)),
);

it.effect("never resumes stopped, blocked, failed, settled, disabled or unaccepted work", () =>
  Effect.gen(function* () {
    const db = yield* game;
    yield* interruptedThread((_, hub) => hub.syncRestarts(false));
    yield* interruptedThread(undefined, false);
    yield* interruptedThread((input, hub) => hub.interrupt({ threadId: input.thread.id }));
    yield* interruptedThread((input) =>
      Effect.sync(() => {
        void input.ask({ tool: "Edit", description: "pending" });
      }),
    );
    yield* interruptedThread((input) =>
      Effect.sync(() => input.emit({ kind: "error", text: "failed" })),
    );
    yield* interruptedThread((input) => Effect.sync(() => input.onSettled?.()));
    const threadId = yield* interruptedThread();
    yield* db
      .insert(turns)
      .values({ id: randomUUID(), threadId, prompt: "crash", sessionId: "old", createdAt: "0" });
    let attempts = 0;
    const hub = yield* make(services, () => {
      attempts++;
      return false;
    });
    yield* hub.syncRestarts(true);
    assert.strictEqual(attempts, 1);
    const again = yield* make(services);
    yield* again.syncRestarts(true);
    assert.lengthOf(yield* db.select().from(turns), 8);
  }).pipe(Effect.provide(database)),
);

it.effect(
  "continues the active child, drops queued messages and wakes its parent exactly once",
  () =>
    Effect.gen(function* () {
      yield* game;
      const { parent: owner, child: delegate } = yield* Effect.gen(function* () {
        const started = yield* Deferred.make<LiveTurn>();
        const hub = yield* make({
          ...services,
          generateTitle: () => Effect.succeed("Child"),
          run: (input) => Deferred.succeed(started, input).pipe(Effect.andThen(Effect.never)),
        });
        const parent = yield* hub.createThread({ projectId, title: "Parent" });
        const child = yield* hub.agents.launch(
          { projectId, prompt: "Task", provider: "claude" },
          { senderThreadId: parent.id, parentThreadId: parent.id },
        );
        const turn = yield* Deferred.await(started);
        turn.onSession?.("child");
        turn.emit({ kind: "assistant", text: "Partial result" });
        assert.strictEqual(
          yield* hub.agents.sendFromThread(projectId, parent.id, child.id, "Do not replay"),
          "queued",
        );
        return { parent, child };
      }).pipe(Effect.scoped);
      const calls: LiveTurn[] = [];
      const finish = yield* Deferred.make<void>();
      const notified = yield* Deferred.make<void>();
      const hub = yield* make({
        ...services,
        run: (input) =>
          Effect.gen(function* () {
            yield* Deferred.await(finish);
            calls.push(input);
            input.emit({ kind: "assistant", text: "Child result" });
            if (input.thread.id === owner.id) Deferred.doneUnsafe(notified, Effect.void);
            return "session";
          }),
      });
      yield* hub.syncRestarts(true);
      assert.deepStrictEqual(yield* hub.agents.taskStatus(projectId, owner.id, delegate.id), {
        status: "working",
      });
      yield* Deferred.succeed(finish, undefined);
      yield* Deferred.await(notified);
      assert.deepStrictEqual(
        calls.map((c) => c.thread.id),
        [delegate.id, owner.id],
      );
      assert.strictEqual(calls[0]?.sessionId, "child");
      assert.include(calls[1]!.prompt, "Child result");
      assert.deepStrictEqual(yield* hub.agents.taskStatus(projectId, owner.id, delegate.id), {
        status: "completed",
        result: "Child result",
      });
    }).pipe(Effect.provide(database)),
);

it.effect(
  "a pause can retry failed cleanup and serialize resume without blocking other threads",
  () =>
    Effect.gen(function* () {
      yield* game;
      const entered = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      let attempts = 0;
      const hub = yield* make(services, undefined, undefined, () =>
        Effect.gen(function* () {
          if (++attempts === 1) return yield* new ThreadError({ reason: "close failed" });
          yield* Deferred.succeed(entered, undefined);
          return yield* Deferred.await(proceed);
        }),
      );
      const { id: threadId } = yield* hub.createThread({ projectId, title: "Paused" });
      const other = yield* hub.createThread({ projectId, title: "Other" });
      const ref = { threadId };
      const guard = yield* launchGuard;
      assert.equal((yield* Effect.flip(hub.pauseThread(ref))).message, "close failed");
      yield* Effect.flip(guard(threadId));
      yield* Effect.forkScoped(hub.pauseThread(ref));
      yield* Deferred.await(entered);
      const resume = yield* Effect.forkScoped(hub.resumeThread(ref));
      yield* hub.resumeThread({ threadId: other.id });
      yield* Effect.flip(guard(threadId));
      yield* Deferred.succeed(proceed, undefined);
      yield* Fiber.join(resume);
      yield* guard(threadId);
      assert.equal(attempts, 2);
    }).pipe(Effect.provide(database)),
);

it.effect(
  "continues an accepted parent notification without sending the child's report twice",
  () =>
    Effect.gen(function* () {
      yield* game;
      const parent = yield* Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const hub = yield* make({
          ...services,
          generateTitle: () => Effect.succeed("Child"),
          run: (input) => {
            if (input.thread.parentThreadId) {
              input.emit({ kind: "assistant", text: "Child result" });
              return Effect.succeed("child");
            }
            input.onSession?.("reading-report");
            return Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
          },
        });
        const owner = yield* hub.createThread({ projectId, title: "Parent" });
        yield* hub.agents.launch(
          { projectId, prompt: "Task", provider: "claude" },
          { senderThreadId: owner.id, parentThreadId: owner.id },
        );
        yield* Deferred.await(started);
        return owner;
      }).pipe(Effect.scoped);
      const hub = yield* make({
        ...services,
        run: ({ emit, sessionId }) => {
          emit({ kind: "assistant", text: "Resumed " + sessionId });
          return Effect.succeed(sessionId);
        },
      });
      yield* hub.syncRestarts(true);
      const watch = hub.watchThread({ threadId: parent.id });
      yield* snapshot(watch.pipe(Stream.filter((s) => !s.running)));
      const chat = yield* snapshot(watch);
      assert.lengthOf(
        chat.messages.filter((m) => m.text.includes("Child result")),
        1,
      );
      assert.strictEqual(chat.messages.at(-1)?.text, "Resumed reading-report");
    }).pipe(Effect.provide(database)),
);

it.effect("a resumed parent sees its active child before it can send more work", () =>
  Effect.gen(function* () {
    yield* game;
    const { parentId, childId } = yield* Effect.gen(function* () {
      const started = yield* Queue.unbounded<string>();
      const hub = yield* make({
        ...services,
        generateTitle: () => Effect.succeed("Child"),
        run: ({ onSession, thread }) => {
          onSession?.(thread.id);
          return Queue.offer(started, thread.id).pipe(Effect.andThen(Effect.never));
        },
      });
      const parent = yield* hub.createThread({ projectId, title: "Parent" });
      yield* hub.sendMessage({ threadId: parent.id, prompt: "Coordinate" });
      assert.strictEqual(yield* Queue.take(started), parent.id);
      const child = yield* hub.agents.launch(
        { projectId, prompt: "Task", provider: "codex" },
        { senderThreadId: parent.id, parentThreadId: parent.id },
      );
      assert.strictEqual(yield* Queue.take(started), child.id);
      return { parentId: parent.id, childId: child.id };
    }).pipe(Effect.scoped);
    const delivery = yield* Deferred.make<string>();
    const hub: Effect.Success<ReturnType<typeof make>> = yield* make({
      ...services,
      run: ({ thread }) =>
        thread.id === parentId
          ? hub.agents.sendFromThread(projectId, parentId, childId, "Next step").pipe(
              Effect.flatMap((status) => Deferred.succeed(delivery, status)),
              Effect.andThen(Effect.never),
            )
          : Effect.never,
    });
    yield* hub.syncRestarts(true);
    assert.strictEqual(yield* Deferred.await(delivery), "queued");
  }).pipe(Effect.provide(database)),
);

it.effect("an opt-out, failed verification or disabled model consumes the pending restart", () =>
  Effect.gen(function* () {
    const db = yield* game;
    yield* interruptedThread();
    const disabled = yield* make(services);
    yield* disabled.syncRestarts(false);
    yield* disabled.syncRestarts(true);
    yield* interruptedThread();
    const unverified = yield* make({
      ...services,
      verify: () => Effect.fail(new ThreadError({ reason: "Worktree changed" })),
    });
    yield* unverified.syncRestarts(true);
    yield* interruptedThread();
    const hidden = yield* make(services, () => false);
    yield* hidden.syncRestarts(true);
    const next = yield* make(services);
    yield* next.syncRestarts(true);
    assert.lengthOf(yield* db.select().from(turns), 3);
  }).pipe(Effect.provide(database)),
);

it.effect("the first prompt starts immediately and the title updates once during the turn", () =>
  Effect.gen(function* () {
    yield* game;
    const prompt =
      "  Change\n the  counter to show how many shells each player has collected underwater. ";
    const context: string[][] = [];
    const title = yield* Deferred.make<string>();
    const service = yield* make({
      ...services,
      run: ({ emit, model }) =>
        Effect.sync(() => {
          emit({ kind: "assistant", text: model ?? "default" });
        }).pipe(Effect.andThen(Deferred.await(title)), Effect.as("session")),
      generateTitle: (provider, name, message) => {
        context.push([provider, name, message]);
        return Deferred.await(title);
      },
    });
    const snapshots = yield* Stream.toQueue(service.watchThreads({ projectId }), { capacity: 1 });
    assert.deepStrictEqual(yield* Queue.take(snapshots), []);
    const first = yield* service.startThread({
      projectId,
      provider: "codex",
      prompt,
      model: "selected",
    });
    const threadId = first.id;
    assert.strictEqual(first.branch, "thread");
    assert.strictEqual(
      first.title,
      "Change the counter to show how many shells each player has collected…",
    );
    assert.deepStrictEqual(yield* Queue.take(snapshots), [first]);
    const watch = service.watchThread({ threadId });
    yield* watch.pipe(
      Stream.filter((change) => change.messages.some((message) => message.kind === "assistant")),
      Stream.runHead,
    );
    const active = yield* snapshot(watch);
    assert.isTrue(active.running);
    assert.deepStrictEqual(
      active.messages.map((message) => message.text),
      [prompt, "selected"],
    );
    yield* Deferred.succeed(title, "  Counter\nupdates ");
    const renamed = [{ ...first, title: "Counter updates", branch: "Counter updates" }];
    assert.deepStrictEqual(yield* Queue.take(snapshots), renamed);
    const idle = watch.pipe(
      Stream.filter((state) => !state.running),
      Stream.runHead,
    );
    yield* idle;
    yield* service.sendMessage({ threadId, prompt: "Next" });
    const accepted = yield* snapshot(watch);
    assert.deepStrictEqual(
      accepted.messages.filter(({ kind }) => kind === "user").map(({ text }) => text),
      [prompt, "Next"],
    );
    yield* idle;
    const reopened = yield* make(services);
    const restored = yield* snapshot(reopened.watchThread({ threadId }));
    assert.deepStrictEqual(
      restored.messages.map((message) => message.text),
      [prompt, "selected", "Next", "default"],
    );
    assert.deepStrictEqual(yield* snapshot(reopened.watchThreads({ projectId })), renamed);
    assert.deepStrictEqual(context, [["codex", "Game", prompt]]);
  }).pipe(Effect.provide(database)),
);

it.effect("the first turn saves only the chosen settings alongside the thread", () =>
  Effect.gen(function* () {
    const db = yield* game;
    const settings = { mode: "acceptEdits", effort: "high", model: "selected" } as const;
    const service = yield* make({
      ...services,
      generateTitle: () => Effect.succeed("Review score"),
      run: ({ emit, mode, suggestion }) =>
        Effect.sync(() => {
          emit({ kind: "assistant", text: mode ?? "unset" });
          suggestion?.publish("Check the score");
          return undefined;
        }),
    });
    const thread = yield* service.startThread({
      projectId,
      prompt: "Check the HUD.",
      provider: "codex",
      ...settings,
      suggestNextPrompt: true,
    });
    const [saved] = yield* service.listThreads({ projectId });
    assert.deepStrictEqual(saved?.initialOptions, settings);
    const watch = service.watchThread({ threadId: thread.id });
    const idle = yield* snapshot(watch.pipe(Stream.filter((state) => !state.running)));
    const [turn] = yield* db.select().from(turns);
    assert.deepStrictEqual(turn?.options, settings);
    assert.deepStrictEqual(idle.suggestion, { turnId: turn?.id, text: "Check the score" });
    const reopened = yield* make(services);
    const chat = yield* snapshot(reopened.watchThread({ threadId: thread.id }));
    assert.isUndefined(chat.suggestion);
    assert.deepStrictEqual(
      chat.messages.map(({ text }) => text),
      ["Check the HUD.", "acceptEdits"],
    );
  }).pipe(Effect.provide(database)),
);

it.effect("old review threads keep their permissions without restoring prompts or skills", () =>
  Effect.gen(function* () {
    const db = yield* game;
    const service = yield* make({
      ...services,
      run: ({ emit, mode }) =>
        Effect.sync(() => {
          emit({ kind: "assistant", text: mode ?? "unset" });
          return undefined;
        }),
    });
    const thread = yield* service.createThread({ projectId, title: "Inspect" });
    assert.strictEqual(thread.branch, "Inspect");
    const old = {
      name: "Inspect",
      provider: "claude",
      mode: "acceptEdits",
      skills: ["score"],
      prompt: "Old prompt",
    };
    yield* db.run(sql`UPDATE threads SET preset = ${JSON.stringify(old)} WHERE id = ${thread.id}`);
    const [restored] = yield* service.listThreads({ projectId });
    assert.deepStrictEqual(restored?.initialOptions, { mode: "acceptEdits" });
    yield* service.sendMessage({ threadId: thread.id, prompt: "Inspect HUD" });
    const watch = service.watchThread({ threadId: thread.id });
    yield* snapshot(watch.pipe(Stream.filter((state) => !state.running)));
    const chat = yield* snapshot(watch);
    assert.deepStrictEqual(
      chat.messages.map(({ text }) => text),
      ["Inspect HUD", "acceptEdits"],
    );
  }).pipe(Effect.provide(database)),
);

it.effect("a failed title request keeps a short fallback and the complete first prompt", () =>
  Effect.gen(function* () {
    yield* game;
    const failed = yield* Deferred.make<void>();
    const service = yield* make({
      ...services,
      generateTitle: () =>
        Effect.fail(new ThreadError({ reason: "offline" })).pipe(
          Effect.ensuring(Deferred.succeed(failed, undefined)),
        ),
      run: () => Effect.undefined,
    });
    const prompt = "Make " + "🧱".repeat(100) + " more".repeat(100);
    const first = yield* service.startThread({ projectId, provider: "codex", prompt });
    yield* Deferred.await(failed);
    assert.strictEqual(first.branch, "thread");
    assert.strictEqual(first.title, "Make " + "🧱".repeat(66) + "…");
    assert.deepStrictEqual(yield* snapshot(service.watchThreads({ projectId })), [first]);
    const watch = service.watchThread({ threadId: first.id });
    yield* watch.pipe(
      Stream.filter((state) => !state.running),
      Stream.runHead,
    );
    assert.deepStrictEqual(
      (yield* snapshot(watch)).messages.map((message) => message.text),
      [prompt],
    );
  }).pipe(Effect.provide(database)),
);

it.effect("blank prompts, failed ownership checks and failed first inserts leave no thread", () =>
  Effect.gen(function* () {
    const db = yield* game;
    const created: ThreadId[] = [];
    const discarded: ThreadId[] = [];
    const service = yield* make({
      ...services,
      create: (project, id, title) => {
        created.push(id);
        return services.create(project, id, title);
      },
      verify: () =>
        created.length === 1
          ? Effect.fail(new ThreadError({ reason: "wrong owner" }))
          : Effect.void,
      discard: (_, id) => Effect.sync(() => discarded.push(id)),
    });
    const fail = (prompt: string) =>
      Effect.flip(service.startThread({ projectId, provider: "codex", prompt }));
    assert.instanceOf(yield* fail(" \n "), ThreadError);
    assert.isEmpty(created);
    assert.strictEqual((yield* fail("First")).reason, "wrong owner");
    yield* db.run(sql`CREATE TRIGGER reject_turn BEFORE INSERT ON turns
      BEGIN SELECT RAISE(ABORT, 'rejected'); END`);
    assert.instanceOf(yield* fail("Second"), ThreadError);
    assert.lengthOf(created, 2);
    assert.deepStrictEqual(discarded, created);
    assert.deepStrictEqual(yield* snapshot(service.watchThreads({ projectId })), []);
  }).pipe(Effect.provide(database)),
);

const setup = Effect.gen(function* () {
  const db = yield* game;
  const threadId = ThreadId.make(randomUUID());
  yield* db.insert(threads).values({
    id: threadId,
    projectId,
    title: "Test",
    folder: "tree",
    branch: "test",
    baseCommit: "base",
    createdAt: "0",
  });
  const service = yield* make({
    ...services,
    run: ({ emit, sessionId, ask }) =>
      Effect.promise(async () => {
        if (await ask({ tool: "Edit", description: "config" }))
          emit({ kind: "assistant", text: sessionId ?? "first" });
        return "resumed";
      }),
  });
  const watch = service.watchThread({ threadId });
  const read = watch.pipe(Stream.runHead, Effect.map(Option.getOrThrow));
  return { db, threadId, service, watch, read };
});

it.effect("a turn outlives its viewers and reopens with the same IDs and provider session", () =>
  Effect.gen(function* () {
    const { service, threadId, watch, read } = yield* setup;
    for (const text of ["first", "resumed"]) {
      yield* service.sendMessage({ threadId, prompt: "Edit" });
      yield* watch.pipe(
        Stream.filter((state) => !!state.permission),
        Stream.runHead,
      );
      const pending = yield* read;
      assert.isDefined(pending.permission?.id);
      yield* Effect.flip(service.sendMessage({ threadId, prompt: "race" }));
      yield* service.respond({ threadId, requestId: pending.permission.id, allow: true });
      yield* watch.pipe(
        Stream.filter((state) => !state.running),
        Stream.runHead,
      );
      const restored = yield* read;
      assert.equal(restored.messages.at(-1)?.text, text);
      assert.equal(restored.messages.at(-2)?.id, pending.messages.at(-1)?.id);
      assert.deepStrictEqual(restored.messages.slice(0, -1), pending.messages);
    }
  }).pipe(Effect.provide(database)),
);

it.effect("closed threads reload from storage, but idle controls never need the transcript", () =>
  Effect.gen(function* () {
    const { db, threadId, service, read } = yield* setup;
    assert.deepStrictEqual((yield* read).messages, []);
    yield* db
      .insert(turns)
      .values({ id: randomUUID(), threadId, prompt: "old", createdAt: "1", result: "invalid" });
    yield* service.interrupt({ threadId });
    const expired = yield* Effect.flip(
      service.respond({ threadId, requestId: "old", allow: false }),
    );
    assert.match(expired.reason, /expired/);
    assert.match((yield* Effect.flip(read)).reason, /read or save/);
    yield* db.update(turns).set({ result: "[]" });
    assert.equal((yield* read).messages[0]?.text, "old");
    const missing = yield* Effect.flip(
      service.interrupt({ threadId: ThreadId.make(randomUUID()) }),
    );
    assert.match(missing.reason, /no longer exists/);
  }).pipe(Effect.provide(database)),
);

it.effect("earlier usage includes legacy costs and excludes the visible page", () =>
  Effect.gen(function* () {
    const { db, threadId, read } = yield* setup;
    const usage = { input: 10, cached: 2, written: 3, output: 4 };
    const results = [
      [{ id: "legacy", kind: "cost", text: "$0.25" }],
      [{ id: "legacy-2", kind: "cost", text: "$1.00" }],
      [{ id: "priced", kind: "usage", text: "Turn usage", usage: { ...usage, usd: 0.5 } }],
      [{ id: "unpriced", kind: "usage", text: "Turn usage", usage }],
      [{ id: "visible", kind: "usage", text: "Turn usage", usage: { ...usage, usd: 1 } }],
      ...Array.from({ length: 19 }, () => []),
    ];
    yield* db.insert(turns).values(
      results.map((messages, i) => ({
        id: randomUUID(),
        threadId,
        prompt: String(i),
        createdAt: "1",
        result: JSON.stringify(messages),
      })),
    );
    const latest = yield* read;
    assert.isTrue(latest.messages.some((message) => message.id === "visible"));
    assert.deepEqual(latest.earlierUsage, {
      input: 20,
      cached: 4,
      written: 6,
      output: 8,
      usd: 1.75,
      tokenTurns: 2,
      costTurns: 3,
    });
  }).pipe(Effect.provide(database)),
);

it.effect(
  "earlier pages stay ordered across timestamp ties, new turns and session resumption",
  () =>
    Effect.gen(function* () {
      const { db, threadId, service, read, watch } = yield* setup;
      const rows = Array.from({ length: 47 }, (_, i) => ({
        id: randomUUID(),
        threadId,
        prompt: String(i),
        createdAt: "1",
        result: "[]",
        sessionId: i === 0 ? "previous session" : null,
      }));
      yield* db.insert(turns).values(rows);
      const latest = yield* read;
      assert.isNotNull(latest.before);
      assert.equal(latest.messages.at(-1)?.text, "46");
      yield* service.sendMessage({ threadId, prompt: "Next" });
      const [request] = yield* watch.pipe(
        Stream.filter((state) => !!state.permission),
        Stream.take(1),
        Stream.runCollect,
      );
      yield* service.respond({ threadId, requestId: request!.permission!.id, allow: true });
      yield* watch.pipe(
        Stream.filter((state) => !state.running),
        Stream.runHead,
      );
      assert.equal((yield* read).messages.at(-1)?.text, "previous session");
      const page = (before: string, all = false) => service.readHistory({ threadId, before, all });
      const earlier = yield* page(latest.before);
      assert.isNotNull(earlier.before);
      const first = yield* page(earlier.before);
      assert.isNull(first.before);
      const all = yield* page(latest.before, true);
      assert.deepStrictEqual(all.messages, [...first.messages, ...earlier.messages]);
      assert.deepStrictEqual(
        [...all.messages, ...latest.messages].map((m) => m.id),
        rows.map((row) => row.id),
      );
      const other = yield* service.readHistory({
        threadId: ThreadId.make(randomUUID()),
        before: latest.before,
        all: true,
      });
      assert.deepStrictEqual(other.messages, []);
    }).pipe(Effect.provide(database)),
);
