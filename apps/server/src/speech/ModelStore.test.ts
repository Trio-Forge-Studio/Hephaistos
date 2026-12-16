import { createHash, randomBytes } from "node:crypto";
import * as Http from "node:http";
import * as Path from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import type { SpeechModelState } from "@hephaistos/contracts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { make } from "./ModelStore.ts";
import { DEFAULT_SPEECH_MODEL } from "./models.ts";

const payload = randomBytes(256 * 1024);
const model = {
  ...DEFAULT_SPEECH_MODEL,
  file: "fixture.gguf",
  bytes: payload.length,
  sha256: createHash("sha256").update(payload).digest("hex"),
};
const services = Layer.mergeAll(NodeFileSystem.layer, FetchHttpClient.layer);

type Respond = (response: Http.ServerResponse) => void;

const whole: Respond = (response) =>
  void response.writeHead(200, { "content-length": payload.length }).end(payload);

const trickle =
  (pieces: number, gapMillis: number): Respond =>
  (response) => {
    const size = Math.ceil(payload.length / pieces);
    response.writeHead(200, { "content-length": payload.length });
    let sent = 0;
    const timer = setInterval(() => {
      response.write(payload.subarray(sent, sent + size));
      sent += size;
      if (sent >= payload.length) {
        clearInterval(timer);
        response.end();
      }
    }, gapMillis);
    response.on("close", () => clearInterval(timer));
  };

const dropHalfway: Respond = (response) => {
  response.writeHead(200, { "content-length": payload.length });
  response.write(payload.subarray(0, payload.length / 2), () => response.destroy());
};

const serve = (respond: Respond) =>
  Effect.suspend(() => {
    const counted = { transfers: 0 };
    const server = Http.createServer((request, response) => {
      if (request.url === `/${model.repository}/resolve/${model.revision}/${model.file}`)
        response.writeHead(302, { location: `/cdn/${model.file}` }).end();
      else if (request.url === `/cdn/${model.file}`) {
        counted.transfers += 1;
        respond(response);
      } else response.writeHead(404).end();
    });
    return Effect.acquireRelease(
      Effect.callback<string>((resume) => {
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          resume(
            typeof address === "object" && address !== null
              ? Effect.succeed(`http://127.0.0.1:${address.port}`)
              : Effect.die("The test server has no port."),
          );
        });
      }),
      () =>
        Effect.callback<void>((resume) => {
          server.closeAllConnections();
          server.close(() => resume(Effect.void));
        }),
    ).pipe(Effect.map((origin) => ({ origin, transfers: () => counted.transfers })));
  });

const setup = Effect.fn(function* (respond: Respond, entry = model) {
  const fs = yield* FileSystem.FileSystem;
  const dataDirectory = yield* fs.makeTempDirectoryScoped();
  const server = yield* serve(respond);
  const file = Path.join(dataDirectory, "speech", "models", entry.file);
  const open = make(dataDirectory, entry, server.origin);
  const leftovers = fs
    .readDirectory(Path.dirname(file))
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  return { fs, dataDirectory, server, file, open, leftovers };
});

const current = (changes: Stream.Stream<SpeechModelState>) =>
  Stream.runHead(changes).pipe(Effect.map(Option.getOrUndefined));

const record = Effect.fn(function* (changes: Stream.Stream<SpeechModelState>) {
  const subscribed = yield* Deferred.make<void>();
  const fiber = yield* changes.pipe(
    Stream.tap(() => Deferred.succeed(subscribed, undefined)),
    Stream.takeUntil((state) => state.state === "ready" || state.state === "failed"),
    Stream.runCollect,
    Effect.forkChild,
  );
  yield* Deferred.await(subscribed);
  return fiber;
});

it.live("downloads through a redirect, reports throttled progress and becomes ready", () =>
  Effect.gen(function* () {
    const { server, file, open, fs, leftovers } = yield* setup(trickle(16, 50));
    const store = yield* open;
    const states = yield* record(store.changes);
    const started = yield* Clock.currentTimeMillis;
    yield* store.download;
    const elapsed = (yield* Clock.currentTimeMillis) - started;
    const seen = yield* Fiber.join(states);

    assert.deepStrictEqual(seen[0], { state: "missing" });
    assert.deepStrictEqual(seen.at(-1), { state: "ready" });
    const progress = seen.flatMap((state) =>
      state.state === "downloading" ? [state.received] : [],
    );
    assert.strictEqual(progress[0], 0);
    assert.isAtLeast(progress.length, 2);
    assert.isAtMost(progress.length, 2 + Math.floor(elapsed / 250));
    assert.deepStrictEqual(
      progress,
      progress.toSorted((a, b) => a - b),
    );
    assert.deepStrictEqual(yield* fs.readFile(file), new Uint8Array(payload));
    assert.deepStrictEqual(yield* leftovers, [model.file]);
    assert.strictEqual(yield* store.modelPath, file);
    assert.strictEqual(server.transfers(), 1);
  }).pipe(Effect.provide(services)),
);

it.live("rejects a file whose hash does not match and keeps nothing", () =>
  Effect.gen(function* () {
    const { open, leftovers } = yield* setup(whole, { ...model, sha256: "0".repeat(64) });
    const store = yield* open;
    const error = yield* Effect.flip(store.download);
    assert.strictEqual(error.reason, "download");
    assert.deepStrictEqual(yield* current(store.changes), {
      state: "failed",
      message: "The downloaded file does not match its SHA-256 checksum.",
    });
    assert.deepStrictEqual(yield* leftovers, []);
    assert.strictEqual((yield* Effect.flip(store.modelPath)).reason, "model-missing");
  }).pipe(Effect.provide(services)),
);

it.live("fails readably and keeps no partial file when the connection drops", () =>
  Effect.gen(function* () {
    const { open, leftovers } = yield* setup(dropHalfway);
    const store = yield* open;
    const error = yield* Effect.flip(store.download);
    assert.strictEqual(error.reason, "download");
    assert.deepStrictEqual(yield* current(store.changes), {
      state: "failed",
      message: error.detail,
    });
    assert.deepStrictEqual(yield* leftovers, []);
  }).pipe(Effect.provide(services)),
);

it.live("cancels a running download without an error or a partial file", () =>
  Effect.gen(function* () {
    const { open, leftovers, file, fs } = yield* setup(trickle(512, 10));
    const store = yield* open;
    const waiting = yield* Effect.forkChild(Effect.exit(store.download));
    yield* store.changes.pipe(
      Stream.filter((state) => state.state === "downloading" && state.received > 0),
      Stream.runHead,
    );
    assert.isTrue(yield* fs.exists(`${file}.part`));
    yield* store.cancel;

    assert.deepStrictEqual(yield* current(store.changes), { state: "missing" });
    assert.deepStrictEqual(yield* leftovers, []);
    assert.isTrue(Exit.isSuccess(yield* Fiber.join(waiting)));
    yield* store.cancel;
    assert.deepStrictEqual(yield* current(store.changes), { state: "missing" });
  }).pipe(Effect.provide(services)),
);

it.live("shares one transfer between concurrent downloads", () =>
  Effect.gen(function* () {
    const { open, server } = yield* setup(trickle(8, 50));
    const store = yield* open;
    const first = yield* Effect.forkChild(store.download);
    yield* store.changes.pipe(
      Stream.filter((state) => state.state === "downloading"),
      Stream.runHead,
    );
    yield* Effect.all([store.download, store.download, Fiber.join(first)], {
      concurrency: "unbounded",
    });
    assert.deepStrictEqual(yield* current(store.changes), { state: "ready" });
    assert.strictEqual(server.transfers(), 1);
  }).pipe(Effect.provide(services)),
);

it.live("downloads again after a remove, and repeated calls converge", () =>
  Effect.gen(function* () {
    const { open, server, fs, file, leftovers } = yield* setup(whole);
    const store = yield* open;
    yield* store.download;
    yield* store.download;
    assert.strictEqual(server.transfers(), 1);

    yield* store.remove;
    yield* store.remove;
    assert.deepStrictEqual(yield* current(store.changes), { state: "missing" });
    assert.deepStrictEqual(yield* leftovers, []);
    assert.strictEqual((yield* Effect.flip(store.modelPath)).reason, "model-missing");

    yield* store.download;
    assert.deepStrictEqual(yield* fs.readFile(file), new Uint8Array(payload));
    assert.strictEqual(server.transfers(), 2);
  }).pipe(Effect.provide(services)),
);

it.live("trusts a complete file at startup without downloading or hashing it", () =>
  Effect.gen(function* () {
    const { open, server, fs, file, leftovers } = yield* setup(whole, {
      ...model,
      sha256: "0".repeat(64),
    });
    yield* fs.makeDirectory(Path.dirname(file), { recursive: true });
    yield* fs.writeFile(file, payload);
    yield* fs.writeFile(`${file}.part`, payload.subarray(0, 100));
    const store = yield* open;

    assert.deepStrictEqual(yield* current(store.changes), { state: "ready" });
    assert.deepStrictEqual(yield* leftovers, [model.file]);
    yield* store.download;
    assert.strictEqual(yield* store.modelPath, file);
    assert.strictEqual(server.transfers(), 0);
  }).pipe(Effect.provide(services)),
);

it.live("discards a file of the wrong size at startup", () =>
  Effect.gen(function* () {
    const { open, fs, file, leftovers } = yield* setup(whole);
    yield* fs.makeDirectory(Path.dirname(file), { recursive: true });
    yield* fs.writeFile(file, payload.subarray(1));
    const store = yield* open;

    assert.deepStrictEqual(yield* current(store.changes), { state: "missing" });
    assert.deepStrictEqual(yield* leftovers, []);
  }).pipe(Effect.provide(services)),
);
