import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as AppPaths from "./AppPaths.ts";
import * as Backend from "./Backend.ts";

it.live("replaces a failed server once and releases the replacement on shutdown", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    const serverPath = Path.join(home, "child.cjs");
    const paths = { ...AppPaths.make({ dataDirectory: home, bundleDirectory: home }), serverPath };
    yield* fs.writeFileString(
      serverPath,
      `
      const fs = require("node:fs");
      const path = require("node:path");
      process.on("disconnect", () => fs.writeFileSync(path.join(process.env.HEPHAISTOS_HOME, "stopped"), String(process.pid)));
      process.send({ port: 1, token: require("node:crypto").randomBytes(32).toString("hex") });
    `,
    );
    const starts: Array<string> = [];
    const secondPid = yield* Backend.supervise((connection, pid) =>
      Effect.gen(function* () {
        starts.push(connection.token);
        if (starts.length === 1) {
          process.kill(pid);
          return yield* Effect.never;
        }
        return pid;
      }),
    ).pipe(Effect.provide(AppPaths.layer(paths)));
    assert.strictEqual(starts.length, 2);
    assert.notStrictEqual(starts[0], starts[1]);
    assert.strictEqual(yield* fs.readFileString(Path.join(home, "stopped")), String(secondPid));
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
