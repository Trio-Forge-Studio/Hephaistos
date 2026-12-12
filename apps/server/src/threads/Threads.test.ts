import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as Database from "../persistence/Database.ts";
import { projects, threads, turns } from "../persistence/schema.ts";
import { make } from "./Threads.ts";

const database = Database.layer({
  filename: ":memory:",
  migrationsFolder: resolve(import.meta.dirname, "../../drizzle"),
});
const setup = Effect.gen(function* () {
  const db = yield* Database.Database;
  const projectId = ProjectId.make("game");
  const threadId = ThreadId.make(randomUUID());
  yield* db
    .insert(projects)
    .values({ id: projectId, name: "Game", folder: "game", createdAt: "0" });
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
    create: () => Effect.die("Unexpected checkout"),
    verify: () => Effect.void,
    discard: () => Effect.void,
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
