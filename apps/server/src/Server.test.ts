import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import { ProjectId, ProjectIcon, ProjectSettings, rpcUrl } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";

import * as Server from "./Server.ts";

const start = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs.makeTempDirectoryScoped();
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
            create: (project, id) =>
              Effect.succeed({
                folder: Path.join(project.folder, id),
                branch: id,
                baseCommit: "test",
              }),
            verify: () => Effect.void,
            discard: () => Effect.void,
            run: ({ emit, ask, sessionId }) =>
              Effect.promise(async () => {
                emit({ kind: "tool", text: "Edit" });
                emit({ kind: "assistant", text: sessionId ?? "First" });
                if (await ask({ tool: "Edit", description: "config.ts" })) {
                  emit({ kind: "assistant", text: " turn" });
                }
                return "Resumed";
              }),
          },
        ),
      ),
    ),
  );
});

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
    const other = yield* client.createThread({ projectId: project.id, title: "Another task" });
    assert.strictEqual((yield* client.listThreads({ projectId: project.id })).length, 2);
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
      assert.strictEqual(done.messages.at(-1)?.text, text);
      assert.strictEqual(done.messages.at(-1)?.id, messages.at(-1)?.id);
      assert.strictEqual(done.messages.at(-2), messages.at(-2));
      assert.isNull(done.permission);
    }
    yield* client.sendMessage({ threadId, prompt: "Deny this" });
    const waiting = yield* pending;
    yield* client.respond({ threadId, requestId: waiting.permission!.id, allow: false });
    assert.strictEqual((yield* idle).messages, waiting.messages);
    yield* client.sendMessage({ threadId, prompt: "Stop this" });
    yield* pending;
    yield* client.interrupt({ threadId });
    const stopped = yield* idle;
    assert.strictEqual(stopped.messages.at(-1)?.text, "Turn stopped.");
    const reconnected = yield* connect(connection);
    const [restored] = yield* reconnected
      .watchThread({ threadId })
      .pipe(Stream.take(1), Stream.runCollect);
    assert.deepStrictEqual(restored, stopped);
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
