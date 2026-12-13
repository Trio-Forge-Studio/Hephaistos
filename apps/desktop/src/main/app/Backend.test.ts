import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { vi } from "vitest";

import * as AppPaths from "./AppPaths.ts";
import * as Backend from "./Backend.ts";
import { settings } from "./GenerationKeys.ts";

vi.mock("node:child_process", { spy: true });
vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (bytes: Buffer) => ({ result: bytes.toString() }),
  },
}));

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

it.live("reports a WSL setup failure once and releases the launcher", () =>
  Effect.gen(function* () {
    const { fs, home, layer } = yield* fixture(`
      const marker = require("node:path").join(process.env.HEPHAISTOS_HOME, "attempts");
      process.on("disconnect", () => require("node:fs").appendFileSync(marker, process.env.HEPHAISTOS_WSL_DISTRO));
      process.send({ wslError: "Finish Linux setup" });
    `);
    const failure = yield* Backend.supervise(() => Effect.never, "Debian").pipe(
      Effect.flip,
      Effect.provide(layer),
    );
    assert.strictEqual(failure.reason, "Finish Linux setup");
    assert.strictEqual(yield* fs.readFileString(Path.join(home, "attempts")), "Debian");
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

it.live("publication approvals correlate replies and release their child listeners", () =>
  Effect.gen(function* () {
    const { layer } = yield* fixture(`
    process.on("message",({type,nonce,input})=>{
      if(input.placeId==="98")return;
      if(input.placeId==="99"){process.disconnect();return;}
      process.send({type:"result",nonce:"wrong",result:{ok:true,version:9}});
      if(type==="publish"&&input.target===(input.placeId==="42"?"live":"staging")&&input.apiKey==="fixture"&&!Object.values(process.env).includes("fixture"))
        process.send({type:"result",nonce,result:{ok:true,version:Number(input.placeId)}});
    });
    process.send({port:1,token:require("node:crypto").randomBytes(32).toString("hex")});
  `);
    const input = {
      target: "staging" as const,
      projectId: ProjectId.make(randomUUID()),
      threadId: ThreadId.make(randomUUID()),
      commit: "1".repeat(40),
      placeId: "1",
      universeId: "2",
      requestId: randomUUID(),
      apiKey: "fixture",
    };
    yield* Backend.supervise((ready) =>
      Effect.gen(function* () {
        const { publish } = yield* ready;
        const spawned = vi.mocked(fork).mock.results.at(-1);
        assert(spawned?.type === "return");
        const child = spawned.value;
        const listeners = () => [child.listenerCount("message"), child.listenerCount("disconnect")];
        const baseline = listeners();
        const pending = yield* Effect.forkChild(publish({ ...input, placeId: "98" }), {
          startImmediately: true,
        });
        const replies = yield* Effect.all(
          [publish(input), publish({ ...input, target: "live", placeId: "42" })],
          {
            concurrency: 2,
          },
        );
        assert.deepStrictEqual(replies, [
          { ok: true, version: 1 },
          { ok: true, version: 42 },
        ]);
        yield* Fiber.interrupt(pending);
        assert.deepStrictEqual(listeners(), baseline);
        using send = vi.spyOn(child, "send");
        send.mockImplementationOnce((_message, callback: unknown) => {
          if (typeof callback === "function") callback(new Error("channel closed"));
          return false;
        });
        assert.isFalse((yield* publish(input)).ok);
        assert.deepStrictEqual(listeners(), baseline);
        const unserializable = { ...input, invalid: 0n };
        assert.isFalse((yield* publish(unserializable)).ok);
        assert.deepStrictEqual(listeners(), baseline);
        const lost = yield* publish({ ...input, placeId: "99" });
        assert.isFalse(lost.ok);
        assert.deepStrictEqual(listeners(), baseline);
      }),
    ).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("routes generation keys over private IPC to the requesting child only", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make(randomUUID());
    const { layer, home } = yield* fixture(`
      const {randomUUID}=require("node:crypto");
      process.on("message", message => {
        if (message.type !== "publish") return;
        const nonce = randomUUID();
        process.once("message", reply => {
          const ok = reply.type === "generation-key-result" && reply.nonce === nonce &&
            reply.result.ok && reply.result.apiKey === "project-fixture" &&
            !Object.values(process.env).includes(reply.result.apiKey);
          process.send({type:"result",nonce:message.nonce,result:{ok:true,version:ok ? 1 : 0}});
        });
        process.send({type:"generation-key",nonce,projectId:message.input.projectId,provider:"openai"});
      });
      process.send({port:1,token:"a".repeat(64)});
    `);
    yield* settings(home, { projectId, change: { provider: "openai", apiKey: "project-fixture" } });
    const result = yield* Backend.supervise((ready) =>
      Effect.flatMap(ready, (server) =>
        server.publish({
          projectId,
          target: "staging",
          threadId: ThreadId.make(randomUUID()),
          commit: "1".repeat(40),
          requestId: randomUUID(),
          universeId: "1",
          placeId: "2",
          apiKey: "",
        }),
      ),
    ).pipe(Effect.provide(layer));
    assert.deepStrictEqual(result, { ok: true, version: 1 });
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("asset approvals use their own private command and reply", () =>
  Effect.gen(function* () {
    const { layer } = yield* fixture(`
      process.on("message", ({type, nonce, input}) => {
        if (type !== "upload-asset" || input.apiKey !== "asset-fixture") return;
        if (Object.values(process.env).includes(input.apiKey)) return;
        process.send({type: "result", nonce, result: {ok: true, robloxId: "99"}});
        process.send({type: "asset-upload-result", nonce: require("node:crypto").randomUUID(), result: {ok: true, robloxId: "94"}});
        if (input.version === 3) process.disconnect();
        else process.send({type: "asset-upload-result", nonce, result: {ok: true, robloxId: String(input.version)}});
      });
      process.send({port: 1, token: "a".repeat(64)});
    `);
    const input = {
      projectId: ProjectId.make(randomUUID()),
      assetId: randomUUID(),
      version: 1,
      sha256: "a".repeat(64),
      name: "Gate",
      kind: "model",
      creatorType: "user" as const,
      creatorId: "123",
      apiKey: "asset-fixture",
    };
    yield* Backend.supervise((ready) =>
      Effect.gen(function* () {
        const { uploadAsset } = yield* ready;
        const spawned = vi.mocked(fork).mock.results.at(-1);
        assert(spawned?.type === "return");
        const child = spawned.value;
        const listeners = () => [child.listenerCount("message"), child.listenerCount("disconnect")];
        const baseline = listeners();
        assert.deepStrictEqual(
          yield* Effect.all([uploadAsset(input), uploadAsset({ ...input, version: 2 })], {
            concurrency: 2,
          }),
          [
            { ok: true, robloxId: "1" },
            { ok: true, robloxId: "2" },
          ],
        );
        assert.deepStrictEqual(listeners(), baseline);
        assert.isFalse((yield* uploadAsset({ ...input, version: 3 })).ok);
        assert.deepStrictEqual(listeners(), baseline);
      }),
    ).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
