import { randomUUID } from "node:crypto";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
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

it.live("the parent sends staging approval only to its child and correlates the reply", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    const serverPath = Path.join(home, "child.cjs");
    const paths = { ...AppPaths.make({ dataDirectory: home, bundleDirectory: home }), serverPath };
    yield* fs.writeFileString(
      serverPath,
      `
    process.on("message",({type,nonce,input})=>{
      if(input.placeId==="99"){process.disconnect();return;}
      process.send({type:"result",nonce:"wrong",result:{ok:true,version:9}});
      if(type==="publish"&&input.apiKey==="fixture"&&!Object.values(process.env).includes("fixture"))
        process.send({type:"result",nonce,result:{ok:true,version:42}});
    });
    process.send({port:1,token:require("node:crypto").randomBytes(32).toString("hex")});
  `,
    );
    const input = {
      projectId: ProjectId.make(randomUUID()),
      threadId: ThreadId.make(randomUUID()),
      commit: "1".repeat(40),
      placeId: "1",
      universeId: "2",
      requestId: randomUUID(),
      apiKey: "fixture",
    };
    const result = yield* Backend.supervise((_connection, _pid, publish) =>
      Effect.gen(function* () {
        const reply = yield* publish(input);
        const lost = yield* publish({ ...input, placeId: "99" });
        assert.isFalse(lost.ok);
        return reply;
      }),
    ).pipe(Effect.provide(AppPaths.layer(paths)));
    assert.deepStrictEqual(result, { ok: true, version: 42 });
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
