import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import { rpcUrl } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";

import * as Server from "./Server.ts";

const startAt = (directory?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = directory ?? (yield* fs.makeTempDirectoryScoped());
    const template = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(Path.join(template, "starter.txt"), "game");
    return yield* Server.listen.pipe(
      Effect.provide(
        yield* Layer.build(
          Server.layer(
            home,
            Path.resolve(import.meta.dirname, "../drizzle"),
            {
              template,
              prepare: () => Effect.void,
            },
            {
              threads: {
                create: (project, id) =>
                  Effect.succeed({
                    folder: Path.join(project.folder, id),
                    branch: id,
                    baseCommit: "test",
                  }),
                verify: () => Effect.void,
                discard: () => Effect.void,
                run: ({ emit, ask, sessionId, thread, model, effort, fast }) =>
                  Effect.promise(async () => {
                    emit({ kind: "tool", text: "Edit" });
                    emit({
                      kind: "assistant",
                      text:
                        thread.provider === "codex"
                          ? [thread.provider, model, effort, fast].join(" ")
                          : (sessionId ?? "First"),
                    });
                    if (await ask({ tool: "Edit", description: "config.ts" })) {
                      emit({ kind: "assistant", text: " turn" });
                      emit({
                        kind: "usage",
                        text: "Turn usage",
                        usage:
                          thread.provider === "claude"
                            ? { input: 11, cached: 5, written: 2, output: 4, usd: 0.01 }
                            : { input: 21, cached: 7, written: 0, output: 3 },
                      });
                    }
                    return "Resumed";
                  }),
              },
            },
          ),
        ),
      ),
    );
  });

const start = startAt();

it.live("only the launcher credential can read the migrated database over WebSocket", () =>
  Effect.gen(function* () {
    const connection = yield* start;
    for (const token of [undefined, "invalid", "0".repeat(64)]) {
      const rejected = yield* Effect.callback<boolean>((resume) => {
        const socket = new WebSocket(rpcUrl(connection), token);
        socket.addEventListener("open", () => resume(Effect.succeed(false)));
        socket.addEventListener("error", () => resume(Effect.succeed(true)));
        return Effect.sync(() => socket.close());
      });
      assert.isTrue(rejected);
    }
    const client = yield* connect(connection);
    assert.deepStrictEqual(yield* client.listProjects(), []);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("one client can disconnect while another continues to query the same store", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const connection = yield* start;
    const client = yield* connect(connection);
    const info = yield* client.serverInfo();
    const project = yield* Effect.gen(function* () {
      const other = yield* connect(connection);
      assert.deepStrictEqual(yield* other.serverInfo(), info);
      return yield* other.createProject({ name: "Test game", parentFolder: info.dataDirectory });
    }).pipe(Effect.scoped);
    assert.isTrue(yield* fs.exists(info.databasePath));
    assert.deepStrictEqual(yield* client.listProjects(), [project]);
    const duplicate = yield* Effect.flip(
      client.createProject({ name: project.name, parentFolder: info.dataDirectory }),
    );
    assert.match(duplicate.message, /already exists/);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("routes permissions and interruptions only to the requesting turn", () =>
  Effect.gen(function* () {
    const connection = yield* start;
    const client = yield* connect(connection);
    const info = yield* client.serverInfo();
    const project = yield* client.createProject({
      name: "Conversation",
      parentFolder: info.dataDirectory,
    });
    const { id: threadId } = yield* client.createThread({
      projectId: project.id,
      title: "Change config",
    });
    const other = yield* client.createThread({
      projectId: project.id,
      title: "Another task",
      provider: "codex",
    });
    assert.deepEqual(
      (yield* client.listThreads({ projectId: project.id })).map((t) => t.provider),
      ["claude", "codex"],
    );
    const wait = (running: boolean, id = threadId) =>
      client.watchThread({ threadId: id }).pipe(
        Stream.filter((state) => (running ? !!state.permission : !state.running)),
        Stream.take(1),
        Stream.runCollect,
        Effect.map((rows) => rows[0]!),
      );
    const updates = yield* Stream.toQueue(client.watchThread({ threadId }), { capacity: 1 });
    const pending = Queue.take(updates).pipe(
      Effect.repeat({ until: (state) => !!state.permission }),
    );
    const idle = Queue.take(updates).pipe(Effect.repeat({ until: (state) => !state.running }));
    assert.deepStrictEqual((yield* idle).messages, []);
    for (const text of ["First turn", "Resumed turn"]) {
      yield* client.sendMessage({ threadId, prompt: "Update config" });
      const { permission, messages } = yield* pending;
      const requestId = permission!.id;
      yield* Effect.flip(client.sendMessage({ threadId, prompt: "race" }));
      yield* Effect.flip(client.respond({ threadId: other.id, requestId, allow: true }));
      yield* client.respond({ threadId, requestId, allow: true });
      yield* Effect.flip(client.respond({ threadId, requestId, allow: true }));
      const done = yield* idle;
      assert.strictEqual(done.messages.at(-2)?.text, text);
      assert.strictEqual(done.messages.at(-2)?.id, messages.at(-1)?.id);
      assert.strictEqual(done.messages.at(-3), messages.at(-2));
      assert.isNull(done.permission);
    }
    yield* client.sendMessage({ threadId, prompt: "Deny this" });
    const waiting = yield* pending;
    yield* client.respond({ threadId, requestId: waiting.permission!.id, allow: false });
    assert.strictEqual((yield* idle).messages, waiting.messages);
    yield* client.sendMessage({ threadId, prompt: "Stop this" });
    yield* pending;
    yield* client.sendMessage({
      threadId: other.id,
      prompt: "Update Codex",
      model: "local-test",
      effort: "high",
      fast: true,
    });
    const second = yield* wait(true, other.id);
    yield* client.interrupt({ threadId });
    const stopped = yield* idle;
    assert.strictEqual(stopped.messages.at(-1)?.text, "Turn stopped.");
    const reconnected = yield* connect(connection);
    const [restored] = yield* reconnected
      .watchThread({ threadId })
      .pipe(Stream.take(1), Stream.runCollect);
    assert.deepStrictEqual(restored, stopped);
    yield* client.respond({ threadId: other.id, requestId: second.permission!.id, allow: true });
    assert.strictEqual(
      (yield* wait(false, other.id)).messages.at(-2)?.text,
      "codex local-test high true turn",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live(
  "concurrent Claude and Codex approvals and usage stay separate across a server restart",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const threads = yield* Effect.gen(function* () {
        const client = yield* connect(yield* startAt(home));
        const project = yield* client.createProject({ name: "Bramble Bay", parentFolder: home });
        const pair = yield* Effect.all(
          (["claude", "codex"] as const).map((provider) =>
            client.createThread({ projectId: project.id, title: provider, provider }),
          ),
        );
        const pending = yield* Effect.forEach(
          pair,
          ({ id: threadId, provider }) =>
            Effect.gen(function* () {
              yield* client.sendMessage({ threadId, prompt: "Edit " + provider });
              const [request] = yield* client.watchThread({ threadId }).pipe(
                Stream.filter((state) => state.permission !== null),
                Stream.take(1),
                Stream.runCollect,
              );
              return { threadId, requestId: request!.permission!.id, allow: true };
            }),
          { concurrency: "unbounded" },
        );
        for (const request of pending) {
          const other = pending.find((p) => p.threadId !== request.threadId)!;
          const denied = yield* Effect.flip(
            client.respond({ ...request, threadId: other.threadId }),
          );
          assert.match(denied.message, /expired/);
        }
        yield* Effect.forEach(pending, (request) => client.respond(request), {
          concurrency: "unbounded",
        });
        for (const { threadId } of pending)
          yield* client.watchThread({ threadId }).pipe(
            Stream.filter((state) => !state.running),
            Stream.take(1),
            Stream.runDrain,
          );
        return pair;
      }).pipe(Effect.scoped);
      const reopened = yield* connect(yield* startAt(home));
      for (const thread of threads) {
        const [state] = yield* reopened
          .watchThread({ threadId: thread.id })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.equal(state!.messages[0]?.text, "Edit " + thread.provider);
        assert.deepEqual(
          state!.messages.filter((m) => m.kind === "usage").map((m) => m.usage),
          thread.provider === "claude"
            ? [{ input: 11, cached: 5, written: 2, output: 4, usd: 0.01 }]
            : [{ input: 21, cached: 7, written: 0, output: 3 }],
        );
        assert.isNull(state!.permission);
        assert.isFalse(state!.running);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("snapshots project presets and persists only that project's memory through restart", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    const preset = {
      name: "Inspect",
      mode: "review",
      skills: [],
      model: "test-model",
      effort: "high",
      provider: "codex",
      prompt: "Inspect the score.",
    } as const;
    const { thread, other, fact } = yield* Effect.gen(function* () {
      const client = yield* connect(yield* startAt(home));
      const { id: projectId } = yield* client.createProject({ name: "First", parentFolder: home });
      const second = yield* client.createProject({ name: "Second", parentFolder: home });
      yield* client.savePreset({ projectId, preset });
      yield* Effect.flip(
        client.savePreset({ projectId, preset: { ...preset, skills: ["missing"] } }),
      );
      yield* Effect.flip(
        client.createThread({
          projectId: second.id,
          provider: "codex",
          presetName: preset.name,
          title: "Other",
        }),
      );
      yield* Effect.flip(
        client.createThread({
          projectId,
          provider: "claude",
          presetName: preset.name,
          title: "Wrong provider",
        }),
      );
      const created = yield* client.createThread({
        projectId,
        provider: "codex",
        presetName: preset.name,
        title: "Review",
      });
      assert.deepEqual(created.preset, preset);
      yield* client.savePreset({ projectId, preset: { ...preset, prompt: "Inspect the HUD." } });
      const saved = yield* client.saveFact({
        projectId,
        fact: { title: "HUD", kind: "convention", body: "Keep the score visible." },
      });
      yield* Effect.flip(
        client.deleteFact({
          projectId: second.id,
          previous: { id: saved.id, revision: saved.revision },
        }),
      );
      return { thread: created, other: second.id, fact: saved };
    }).pipe(Effect.scoped);
    const reopened = yield* connect(yield* startAt(home));
    const projectId = thread.projectId;
    assert.deepEqual((yield* reopened.agentPresets({ projectId: other })).presets, []);
    assert.equal(
      (yield* reopened.agentPresets({ projectId })).presets[0]?.prompt,
      "Inspect the HUD.",
    );
    yield* reopened.deletePreset({ projectId, name: preset.name });
    assert.deepEqual((yield* reopened.listThreads({ projectId }))[0], thread);
    const facts = (id: typeof projectId) =>
      reopened.watchMemory({ projectId: id }).pipe(Stream.take(1), Stream.runCollect);
    assert.deepEqual(yield* facts(other), [[]]);
    assert.deepEqual(yield* facts(projectId), [[fact]]);
    const previous = { id: fact.id, revision: fact.revision };
    const next = yield* reopened.saveFact({
      projectId,
      previous,
      fact: { title: fact.title, kind: fact.kind, body: "Keep the score on the left." },
    });
    yield* Effect.flip(reopened.deleteFact({ projectId, previous }));
    yield* reopened.deleteFact({ projectId, previous: { id: next.id, revision: next.revision } });
    assert.deepEqual(yield* facts(projectId), [[]]);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
