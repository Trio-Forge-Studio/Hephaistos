import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import { rpcUrl } from "@hephaistos/contracts";
import { connect } from "@hephaistos/contracts/client";
import * as Effect from "effect/Effect";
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
        Server.layer(home, Path.resolve(import.meta.dirname, "../drizzle"), {
          template,
          prepare: () => Effect.void,
        }),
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
