import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadError, ThreadId } from "@hephaistos/contracts";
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
  create: (_, id) => Effect.succeed({ folder: id, branch: id, baseCommit: "base" }),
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
        run: ({ sessionId, prompt, emit, ask, rememberSession }) =>
          Effect.gen(function* () {
            calls.push(prompt);
            if (prompt === "build") {
              rememberSession?.("saved");
              emit({ kind: "assistant", text: "started" });
              yield* Effect.promise((signal) => ask({ tool: "Edit", description: "HUD" }, signal));
              return yield* Effect.never;
            }
            emit({ kind: "assistant", text: sessionId ?? "different thread" });
            return sessionId;
          }),
      };
      const hub = yield* make(agent, (id) =>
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

it.effect(
  "a pause can retry failed cleanup and serialize resume without blocking other threads",
  () =>
    Effect.gen(function* () {
      yield* game;
      const entered = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      let attempts = 0;
      const hub = yield* make(services, () =>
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
    const renamed = [{ ...first, title: "Counter updates" }];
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
    yield* game;
    const settings = { mode: "review", effort: "high", model: "selected" } as const;
    const service = yield* make({
      ...services,
      generateTitle: () => Effect.succeed("Review score"),
      run: ({ emit, mode }) =>
        Effect.sync(() => {
          emit({ kind: "assistant", text: mode ?? "unset" });
          return undefined;
        }),
    });
    const thread = yield* service.startThread({
      projectId,
      prompt: "Check the HUD.",
      provider: "codex",
      ...settings,
    });
    const [saved] = yield* service.listThreads({ projectId });
    assert.deepStrictEqual(saved?.initialOptions, settings);
    const watch = service.watchThread({ threadId: thread.id });
    yield* snapshot(watch.pipe(Stream.filter((state) => !state.running)));
    const chat = yield* snapshot(watch);
    assert.deepStrictEqual(
      chat.messages.map(({ text }) => text),
      ["Check the HUD.", "review"],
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
    const old = {
      name: "Inspect",
      provider: "claude",
      mode: "review",
      skills: ["score"],
      prompt: "Old prompt",
    };
    yield* db.run(sql`UPDATE threads SET preset = ${JSON.stringify(old)} WHERE id = ${thread.id}`);
    const [restored] = yield* service.listThreads({ projectId });
    assert.deepStrictEqual(restored?.initialOptions, { mode: "review" });
    yield* service.sendMessage({ threadId: thread.id, prompt: "Inspect HUD" });
    const watch = service.watchThread({ threadId: thread.id });
    yield* snapshot(watch.pipe(Stream.filter((state) => !state.running)));
    const chat = yield* snapshot(watch);
    assert.deepStrictEqual(
      chat.messages.map(({ text }) => text),
      ["Inspect HUD", "review"],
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
    const prompt = "Make " + "🧱".repeat(100);
    const first = yield* service.startThread({ projectId, provider: "codex", prompt });
    yield* Deferred.await(failed);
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
      create: (project, id) => {
        created.push(id);
        return services.create(project, id);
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
