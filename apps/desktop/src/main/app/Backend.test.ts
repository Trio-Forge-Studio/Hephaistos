import { randomUUID } from "node:crypto";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";

import * as AppPaths from "./AppPaths.ts";
import * as Backend from "./Backend.ts";

const fixture = Effect.fnUntraced(function* (script: string) {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs.makeTempDirectoryScoped();
  const serverPath = Path.join(home, "child.cjs");
  yield* fs.writeFileString(serverPath, script);
  const paths = { ...AppPaths.make({ dataDirectory: home, bundleDirectory: home }), serverPath };
  return { fs, home, layer: AppPaths.layer(paths) };
});

it.live("starts work before the handshake and shares the connection across requests", () =>
  Effect.gen(function* () {
    const { fs, home, layer } = yield* fixture(`
      const marker = require("node:path").join(process.env.HEPHAISTOS_HOME, "loading");
      process.on("disconnect", () => clearInterval(wait));
      const wait = setInterval(() => {
        if (!require("node:fs").existsSync(marker)) return;
        clearInterval(wait);
        process.send({ port: 1, token: "a".repeat(64) });
      }, 10);
    `);
    const connections = yield* Backend.supervise((ready) =>
      Effect.gen(function* () {
        yield* fs.writeFileString(Path.join(home, "loading"), "");
        const [first, second] = yield* Effect.all([ready, ready], { concurrency: 2 });
        return [first.connection, second.connection];
      }),
    ).pipe(Effect.provide(layer));
    const expected = { port: 1, token: "a".repeat(64) };
    assert.deepStrictEqual(connections, [expected, expected]);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("retries an invalid handshake once even without a bootstrap request", () =>
  Effect.gen(function* () {
    const { fs, home, layer } = yield* fixture(`
      const attempts = require("node:path").join(process.env.HEPHAISTOS_HOME, "attempts");
      process.on("disconnect", () => require("node:fs").appendFileSync(attempts, "x"));
      process.send({ port: 1, token: "invalid" });
    `);
    const failure = yield* Backend.supervise(() => Effect.never).pipe(
      Effect.flip,
      Effect.provide(layer),
    );
    assert.instanceOf(failure, Backend.ServerError);
    assert.strictEqual(yield* fs.readFileString(Path.join(home, "attempts")), "xx");
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("shutdown settles a pending bootstrap request before the server is ready", () =>
  Effect.gen(function* () {
    const { layer } = yield* fixture('process.on("disconnect", () => {});');
    const scope = yield* Effect.scope;
    const pending = yield* Backend.supervise((ready) =>
      Effect.forkIn(ready, scope, { startImmediately: true }),
    ).pipe(Effect.provide(layer));
    assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(pending)));
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("replaces a failed server once and releases the replacement on shutdown", () =>
  Effect.gen(function* () {
    const { fs, home, layer } = yield* fixture(`
      const fs = require("node:fs");
      const path = require("node:path");
      process.on("disconnect", () => fs.writeFileSync(path.join(process.env.HEPHAISTOS_HOME, "stopped"), String(process.pid)));
      process.send({ port: 1, token: require("node:crypto").randomBytes(32).toString("hex") });
    `);
    const starts: Array<string> = [];
    const secondPid = yield* Backend.supervise((ready) =>
      Effect.gen(function* () {
        const { connection, pid } = yield* ready;
        starts.push(connection.token);
        if (starts.length === 1) {
          process.kill(pid);
          return yield* Effect.never;
        }
        return pid;
      }),
    ).pipe(Effect.provide(layer));
    assert.strictEqual(starts.length, 2);
    assert.notStrictEqual(starts[0], starts[1]);
    assert.strictEqual(yield* fs.readFileString(Path.join(home, "stopped")), String(secondPid));
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("the parent sends staging approval only to its child and correlates the reply", () =>
  Effect.gen(function* () {
    const { layer } = yield* fixture(`
    process.on("message",({type,nonce,input})=>{
      if(input.placeId==="99"){process.disconnect();return;}
      process.send({type:"result",nonce:"wrong",result:{ok:true,version:9}});
      if(type==="publish"&&input.apiKey==="fixture"&&!Object.values(process.env).includes("fixture"))
        process.send({type:"result",nonce,result:{ok:true,version:42}});
    });
    process.send({port:1,token:require("node:crypto").randomBytes(32).toString("hex")});
  `);
    const input = {
      projectId: ProjectId.make(randomUUID()),
      threadId: ThreadId.make(randomUUID()),
      commit: "1".repeat(40),
      placeId: "1",
      universeId: "2",
      requestId: randomUUID(),
      apiKey: "fixture",
    };
    const result = yield* Backend.supervise((ready) =>
      Effect.gen(function* () {
        const { publish } = yield* ready;
        const reply = yield* publish(input);
        const lost = yield* publish({ ...input, placeId: "99" });
        assert.isFalse(lost.ok);
        return reply;
      }),
    ).pipe(Effect.provide(layer));
    assert.deepStrictEqual(result, { ok: true, version: 42 });
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
