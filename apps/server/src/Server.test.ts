import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProjectArtwork,
  ProjectIcon,
  ProjectSettings,
  rpcUrl,
} from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import { Diagnostics } from "@hephaistos/contracts/diagnostics";
import * as Schema from "effect/Schema";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";

import * as Server from "./Server.ts";

const startAt = (directory?: string, verify: Effect.Effect<void> = Effect.void) =>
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
                rename: (_, _thread, title, save) => save(title),
                verify: () => verify,
                discard: () => Effect.void,
                generateTitle: (provider, name, prompt, model) =>
                  Effect.succeed([provider, model, name, prompt].filter(Boolean).join(" ")),
                run: ({ emit, ask, sessionId, thread, model, effort, fast, onSession, prompt }) =>
                  Effect.promise(async () => {
                    if (prompt === "Interrupt this") {
                      onSession?.("accepted-session");
                      emit({ kind: "tool", text: "Started" });
                      return new Promise<never>(() => {});
                    }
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

it.live(
  "a clean server restart waits for model sync and resumes Claude with a fresh approval",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const enabled = { enabled: true, hidden: [], custom: [] };
      const settings = { providers: { claude: enabled, codex: enabled } };
      const threadId = yield* Effect.gen(function* () {
        const client = yield* connect(yield* startAt(home));
        yield* client.setAgentModels(settings);
        const project = yield* client.createProject({ name: "Restart", parentFolder: home });
        const { id } = yield* client.startThread({
          projectId: project.id,
          provider: "claude",
          model: "fixture",
          prompt: "Interrupt this",
        });
        yield* client.watchThread({ threadId: id }).pipe(
          Stream.filter((s) => s.messages.some((m) => m.text === "Started")),
          Stream.runHead,
        );
        return id;
      }).pipe(Effect.scoped);
      const verified = yield* Deferred.make<void>();
      const client = yield* connect(yield* startAt(home, Deferred.await(verified)));
      const read = client.watchThread({ threadId }).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.map((rows) => rows[0]!),
      );
      assert.isFalse((yield* read).running);
      yield* client.setAgentModels(settings);
      yield* client.setAgentModels(settings);
      yield* Deferred.succeed(verified, undefined);
      const [pending] = yield* client.watchThread({ threadId }).pipe(
        Stream.filter((s) => !!s.permission),
        Stream.take(1),
        Stream.runCollect,
      );
      assert.isDefined(pending);
      assert.deepStrictEqual(
        pending.messages.map((m) => m.text),
        [
          "Interrupt this",
          "Started",
          "Turn stopped.",
          "Continuing after the server restarted.",
          "Edit",
          "accepted-session",
        ],
      );
      yield* client.respond({ threadId, requestId: pending.permission!.id, allow: true });
      const done = yield* read.pipe(Effect.repeat({ until: (s) => !s.running }));
      assert.isTrue(done.messages.some((m) => m.text === "accepted-session turn"));
    }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("records startup and correlates WebSocket RPC calls with service spans", () =>
  Effect.gen(function* () {
    const server = yield* Layer.build(Layer.fresh(Diagnostics.layer));
    const connection = yield* start.pipe(Effect.provide(server));
    const client = yield* connect(connection);
    yield* client.listProjects();
    const { snapshot } = yield* Diagnostics;
    const renderer = yield* snapshot;
    const { spans, logs } = yield* Diagnostics.use((service) => service.snapshot).pipe(
      Effect.provide(server),
    );
    assert.notInclude(JSON.stringify({ spans, logs, renderer }), connection.token);
    assert.isTrue(spans.some((span) => span.name === "migrate"));
    const rpc = renderer.spans.find(
      (span) => span.name === "listProjects" && span.kind === "client",
    );
    const handler = spans.find((span) => span.name === "listProjects" && span.kind === "server");
    assert.isDefined(rpc);
    assert.isDefined(handler);
    assert.strictEqual(handler.parentSpanId, rpc.spanId);
    assert.strictEqual(handler.traceId, rpc.traceId);
    assert.isTrue(
      spans.some(
        (span) => span.name === "ProjectStore.list" && span.parentSpanId === handler.spanId,
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, Diagnostics.layer))),
);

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
    const threads = yield* Stream.toQueue(client.watchThreads({ projectId: project.id }), {
      capacity: 1,
    });
    assert.deepStrictEqual(yield* Queue.take(threads), []);
    const { id: threadId } = yield* client.startThread({
      projectId: project.id,
      prompt: "Change config",
      provider: "claude",
    });
    const renamed = yield* Queue.take(threads).pipe(
      Effect.repeat({ until: (items) => items[0]?.title === "claude Conversation Change config" }),
    );
    assert.strictEqual(renamed[0]?.id, threadId);
    const other = yield* client.startThread({
      projectId: project.id,
      provider: "codex",
      prompt: "Update Codex",
      textModel: { provider: "claude", model: "title-model" },
      model: "local-test",
      effort: "high",
      fast: true,
    });
    const both = yield* Queue.take(threads).pipe(
      Effect.repeat({
        until: (items) => items[1]?.title === "claude title-model Conversation Update Codex",
      }),
    );
    assert.strictEqual(both[1]?.branch, "claude title-model Conversation Update Codex");
    assert.deepStrictEqual(both[1]?.initialOptions, {
      model: "local-test",
      effort: "high",
      fast: true,
    });
    assert.deepStrictEqual(
      both.map((item) => item.id),
      [threadId, other.id],
    );
    assert.deepEqual(
      both.map((t) => t.provider),
      ["claude", "codex"],
    );
    const wait = (running: boolean) =>
      client.watchThread({ threadId: other.id }).pipe(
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
    for (const [index, text] of ["First turn", "Resumed turn"].entries()) {
      if (index > 0) yield* client.sendMessage({ threadId, prompt: "Update config" });
      const { permission, messages } = yield* pending;
      assert.deepStrictEqual(
        messages.filter((message) => message.kind === "user").map((message) => message.text),
        ["Change config", "Update config"].slice(0, index + 1),
      );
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
    const second = yield* wait(true);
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
      (yield* wait(false)).messages.at(-2)?.text,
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
        const [activity] = yield* client
          .watchThreadActivity()
          .pipe(Stream.take(1), Stream.runCollect);
        assert.deepEqual(
          activity!.threads,
          Object.fromEntries(pair.map((thread) => [thread.id, "waiting"])),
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
        const [done] = yield* client.watchThreadActivity().pipe(Stream.take(1), Stream.runCollect);
        assert.deepEqual(done, {
          threads: {},
          projects: { [project.id]: { working: 0, done: 2, waiting: 0 } },
        });
        const { snapshot } = yield* Diagnostics;
        const { spans } = yield* snapshot;
        for (const thread of pair) {
          const turn = spans.find(
            (span) => span.threadId === thread.id && span.name === `Agent.turn.${thread.provider}`,
          );
          assert.strictEqual(turn?.outcome, "success");
        }
        return pair;
      }).pipe(Effect.scoped);
      const reopened = yield* connect(yield* startAt(home));
      const [fresh] = yield* reopened.watchThreadActivity().pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(fresh, { threads: {}, projects: {} });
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
    }).pipe(Effect.scoped, Effect.provide([NodeFileSystem.layer, Diagnostics.layer])),
);

it.live("persists a thread and isolates project memory through restart", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    const { thread, other, fact } = yield* Effect.gen(function* () {
      const client = yield* connect(yield* startAt(home));
      const { id: projectId } = yield* client.createProject({ name: "First", parentFolder: home });
      const second = yield* client.createProject({ name: "Second", parentFolder: home });
      const created = yield* client.createThread({
        projectId,
        provider: "codex",
        title: "Review",
      });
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

it.live("keeps the game folder and snapshots settings only for new threads", () =>
  Effect.gen(function* () {
    const client = yield* connect(yield* start);
    const { dataDirectory } = yield* client.serverInfo();
    const project = yield* client.createProject({ name: "Original", parentFolder: dataDirectory });
    const projectId = project.id;
    assert.deepStrictEqual(project.icon, { kind: "automatic" });
    const first = yield* client.createThread({ projectId, title: "First" });
    assert.strictEqual(first.defaultModel, null);
    const settings = {
      name: "Renamed",
      icon: { kind: "lucide", name: "FerrisWheel", color: "#8b5cf6" },
      defaultModel: "sonnet",
    } as const;
    yield* client.updateProject({ projectId, settings: { name: settings.name } });
    yield* client.updateProject({ projectId, settings: { icon: settings.icon } });
    yield* client.updateProject({ projectId, settings: { defaultModel: settings.defaultModel } });
    assert.deepStrictEqual(yield* client.listProjects(), [{ ...project, ...settings }]);
    const next = yield* client.createThread({ projectId, title: "Next" });
    assert.strictEqual(next.defaultModel, "sonnet");
    const codex = yield* client.createThread({ projectId, title: "Codex", provider: "codex" });
    assert.strictEqual(codex.defaultModel, null);
    const emoji = { kind: "emoji", value: "👩🏽‍💻" } as const;
    yield* client.updateProject({ projectId, settings: { icon: emoji } });
    assert.deepStrictEqual((yield* client.listProjects())[0]?.icon, emoji);
    const logo = {
      kind: "logo",
      src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAnSURBVHhe7cEBDQAAAMKg909tDjegAAAAAAAAAAAAAAAAAAAAgHcDQEAAAVkKewwAAAAASUVORK5CYII=",
    } as const;
    yield* client.updateProject({ projectId, settings: { icon: logo } });
    assert.deepStrictEqual((yield* client.listProjects())[0]?.icon, logo);
    yield* client.updateProject({
      projectId,
      settings: {
        name: project.name,
        icon: project.icon,
        defaultModel: null,
      },
    });
    assert.deepStrictEqual(yield* client.listProjects(), [project]);
    const threads = yield* client.listThreads({ projectId });
    assert.deepStrictEqual(
      threads.find((t) => t.id === first.id),
      first,
    );
    assert.deepStrictEqual(
      threads.find((t) => t.id === next.id),
      next,
    );
    yield* Effect.flip(client.updateProject({ projectId, settings: {} }));
    yield* Effect.flip(client.updateProject({ settings, projectId: ProjectId.make("missing") }));
    assert.deepStrictEqual(yield* client.listProjects(), [project]);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it("accepts a single emoji including flags, skin tones and joined sequences", () => {
  const valid = Schema.is(ProjectIcon);
  for (const value of ["🚀", "🇧🇴", "☁️", "⚙", "👍🏾", "🧑‍🚀", "1️⃣", "👨‍👩‍👧‍👦"])
    assert.isTrue(valid({ kind: "emoji", value }));
  for (const value of ["", "A", "1", "🇧", "🚀✨", "hello 👋", "🐱‍🐶"])
    assert.isFalse(valid({ kind: "emoji", value }));
});

it.live("keeps artwork per project across restarts without changing project listings", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    const image =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAeAAAAFwAQAAAABIyZV7AAAAKklEQVR4nO3BAQEAAACAkP6v7ggKAAAAAAAAAAAAAAAAAAAAAAAAAAAAGFewAAFHY2PmAAAAAElFTkSuQmCC";
    const [first, second] = yield* Effect.gen(function* () {
      const client = yield* connect(yield* startAt(home));
      const castle = yield* client.createProject({ name: "Castle", parentFolder: home });
      const lake = yield* client.createProject({ name: "Lake", parentFolder: home });
      const projectId = castle.id;
      assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId }), {
        kind: "none",
        image: null,
        hidden: false,
      });
      yield* client.updateProjectArtwork({
        projectId,
        artwork: { kind: "sky", image: null, hidden: false },
      });
      assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId }), {
        kind: "sky",
        image: null,
        hidden: false,
      });
      yield* client.updateProjectArtwork({
        projectId,
        artwork: { kind: "image", image, hidden: true },
      });
      yield* client.updateProjectArtwork({
        projectId: lake.id,
        artwork: { kind: "peaks", image: null, hidden: false },
      });
      return [castle, lake] as const;
    }).pipe(Effect.scoped);
    const client = yield* connect(yield* startAt(home));
    const projectId = first.id;
    assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId }), {
      kind: "image",
      image,
      hidden: true,
    });
    assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId: second.id }), {
      kind: "peaks",
      image: null,
      hidden: false,
    });
    yield* client.updateProjectArtwork({
      projectId,
      artwork: { kind: "none", image, hidden: false },
    });
    assert.deepStrictEqual(yield* client.getProjectArtwork({ projectId }), {
      kind: "none",
      image,
      hidden: false,
    });
    assert.sameDeepMembers([...(yield* client.listProjects())], [first, second]);
    const missing = ProjectId.make("missing");
    yield* Effect.flip(client.getProjectArtwork({ projectId: missing }));
    yield* Effect.flip(
      client.updateProjectArtwork({
        projectId: missing,
        artwork: { kind: "sky", image: null, hidden: false },
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it("rejects unknown artwork, missing images, external sources and oversized or unscaled images", () => {
  const valid = Schema.is(ProjectArtwork);
  assert.isFalse(valid({ kind: "other", image: null, hidden: false }));
  for (const image of [
    null,
    "https://example.com/image.png",
    "data:image/svg+xml;base64,AAAA",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABA",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAeAAAAFw" + "A".repeat(1024 * 1024),
  ])
    assert.isFalse(valid({ kind: "image", image, hidden: false }));
});

it("rejects invalid names, model IDs, icon data, external logos and oversized images", () => {
  for (const settings of [
    { name: "" },
    { name: "   " },
    { name: " Sky" },
    { name: "x".repeat(256) },
    { defaultModel: "bad model" },
  ])
    assert.isFalse(Schema.is(ProjectSettings)(settings));
  const valid = Schema.is(ProjectIcon);
  assert.isTrue(valid({ kind: "lucide", name: "Rocket" }));
  assert.isFalse(valid({ kind: "lucide", name: "../unknown" }));
  assert.isFalse(valid({ kind: "lucide", name: "Box", color: "url(https://example.com)" }));
  for (const src of [
    "https://example.com/image.png",
    "data:image/svg+xml;base64,AAAA",
    "data:image/png;base64,broken",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABA" + "A".repeat(32768),
  ])
    assert.isFalse(valid({ kind: "logo", src }));
});
