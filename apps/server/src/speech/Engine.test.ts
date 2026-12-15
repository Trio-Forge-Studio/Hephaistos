import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import type { SpeechDevice } from "@hephaistos/contracts";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { type EngineOptions, SpeechEngine } from "./Engine.ts";

const speech = Int16Array.of(0, 0, 0);
const crash = Int16Array.of(1);
const hang = Int16Array.of(2);
const slow = Int16Array.of(3);

const fakeEngine = (options: Omit<EngineOptions, "workerPath"> = {}) => {
  const log = join(mkdtempSync(join(tmpdir(), "hephaistos-engine-")), "spawns");
  writeFileSync(log, "");
  process.env["HEPHAISTOS_FAKE_ENGINE_LOG"] = log;
  return {
    layer: SpeechEngine.layer({
      workerPath: join(import.meta.dirname, "Engine.fake.ts"),
      ...options,
    }),
    spawned: Effect.sync(() => readFileSync(log, "utf8").split("\n").filter(Boolean)),
  };
};

const alive = (pid: string | undefined) =>
  Effect.exit(Effect.try({ try: () => process.kill(Number(pid), 0), catch: () => "exited" })).pipe(
    Effect.map(Exit.isSuccess),
  );

const spawnedAtLeast = (spawned: Effect.Effect<readonly string[]>, count: number) =>
  spawned.pipe(
    Effect.repeat({
      until: (pids) => pids.length >= count,
      schedule: Schedule.spaced("10 millis"),
    }),
  );

const dictate = (modelPath: string, ...chunks: Int16Array[]) =>
  Effect.scoped(
    Effect.gen(function* () {
      const stream = yield* (yield* SpeechEngine).open(modelPath, []);
      for (const chunk of chunks) yield* stream.feed(chunk);
      return yield* stream.finish;
    }),
  );

it.effect("starts no worker before the first warm and loads each model once", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    expect(yield* spawned).toEqual([]);
    const first = yield* engine.warm("a.gguf");
    expect(yield* engine.warm("a.gguf")).toEqual(first);
    const [pid] = yield* spawned;
    expect(first).toEqual({ name: `fake ${pid}`, kind: "gpu" });
    expect(yield* engine.warm("b.gguf")).not.toEqual(first);
    expect(yield* spawned).toHaveLength(2);
    expect(yield* alive(pid)).toBe(false);
  }).pipe(Effect.provide(layer));
});

it.effect("unloads the model so the next warm starts a new worker", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    yield* engine.warm("a.gguf");
    const [pid] = yield* spawned;
    yield* engine.unload;
    expect(yield* alive(pid)).toBe(false);
    yield* engine.unload;
    yield* engine.warm("a.gguf");
    expect(yield* spawned).toHaveLength(2);
  }).pipe(Effect.provide(layer));
});

it.effect("refuses to unload the model during a dictation", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    const refused = yield* Effect.scoped(
      engine.open("a.gguf", []).pipe(Effect.andThen(Effect.flip(engine.unload))),
    );
    expect(refused.reason).toBe("busy");
    const [pid] = yield* spawned;
    expect(yield* alive(pid)).toBe(true);
  }).pipe(Effect.provide(layer));
});

it.effect("stops the worker after five idle minutes and never during a dictation", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    const first = yield* engine.warm("a.gguf");
    const [pid] = yield* spawned;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const stream = yield* engine.open("a.gguf", []);
        yield* TestClock.adjust("10 minutes");
        expect(yield* stream.feed(speech)).toEqual({ committed: "3", tentative: "" });
      }),
    );
    yield* TestClock.adjust("4 minutes");
    expect(yield* alive(pid)).toBe(true);
    yield* TestClock.adjust("1 minute");
    expect(yield* engine.warm("a.gguf")).not.toEqual(first);
    expect(yield* alive(pid)).toBe(false);
    expect(yield* spawned).toHaveLength(2);
  }).pipe(Effect.provide(layer));
});

it.effect("fails with an engine error when the worker crashes and starts a new one", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const failure = yield* Effect.flip(dictate("a.gguf", speech, crash));
    expect(failure.reason).toBe("engine");
    expect(yield* dictate("a.gguf", speech)).toBe("3 samples");
    expect(yield* spawned).toHaveLength(2);
  }).pipe(Effect.provide(layer));
});

it.effect("cancels a dictation closed before it finishes and keeps the worker", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    yield* Effect.scoped(
      engine.open("a.gguf", []).pipe(Effect.flatMap((stream) => stream.feed(speech))),
    );
    expect(yield* dictate("a.gguf", speech, speech)).toBe("6 samples");
    expect(yield* spawned).toHaveLength(1);
  }).pipe(Effect.provide(layer));
});

it.live("kills a worker stuck in inference when its dictation is cancelled", () => {
  const { layer, spawned } = fakeEngine({ minCancelTimeout: "100 millis" });
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    yield* engine.warm("a.gguf");
    const stuck = yield* Effect.scoped(
      engine.open("a.gguf", []).pipe(Effect.flatMap((stream) => stream.feed(hang))),
    ).pipe(Effect.timeoutOption("100 millis"));
    expect(stuck).toEqual(Option.none());
    expect(yield* dictate("a.gguf", speech)).toBe("3 samples");
    const [first] = yield* spawned;
    expect(yield* alive(first)).toBe(false);
    expect(yield* spawned).toHaveLength(2);
  }).pipe(Effect.provide(layer));
});

it.effect("falls back to the CPU when the model fails to load on the GPU", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const device = yield* (yield* SpeechEngine).warm("gpu-fails");
    const [gpu, cpu] = yield* spawned;
    expect(device).toEqual({ name: `fake ${cpu}`, kind: "cpu" });
    expect(yield* alive(gpu)).toBe(false);
  }).pipe(Effect.provide(layer));
});

it.live("returns at once when a dictation is cancelled while the model loads", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    const pressed = yield* Effect.scoped(engine.open("hangs.gguf", [])).pipe(Effect.forkChild);
    yield* spawnedAtLeast(spawned, 1);
    const cancelled = yield* Fiber.interrupt(pressed).pipe(Effect.timeoutOption("1 second"));
    expect(Option.isSome(cancelled)).toBe(true);
  }).pipe(Effect.provide(layer));
});

it.live("keeps loading for the next press after a press is cancelled during the load", () => {
  const { layer, spawned } = fakeEngine();
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    const pressed = yield* Effect.scoped(engine.open("slow.gguf", [])).pipe(Effect.forkChild);
    yield* spawnedAtLeast(spawned, 1);
    yield* Fiber.interrupt(pressed);
    expect(yield* dictate("slow.gguf", speech)).toBe("3 samples");
    expect(yield* spawned).toHaveLength(1);
  }).pipe(Effect.provide(layer));
});

it.live("kills a worker whose model load hangs and fails with an engine error", () => {
  const { layer, spawned } = fakeEngine({ acceleration: "cpu", loadTimeout: "2 seconds" });
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    const failure = yield* Effect.flip(engine.warm("hangs.gguf"));
    expect(failure.reason).toBe("engine");
    const [hung] = yield* spawned;
    expect(yield* alive(hung)).toBe(false);
    expect(yield* engine.warm("a.gguf")).toMatchObject({ kind: "cpu" });
  }).pipe(Effect.provide(layer));
});

it.live("starts a new worker right after it kills a stuck one, for the next press to use", () => {
  const { layer, spawned } = fakeEngine({ minCancelTimeout: "100 millis" });
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    yield* engine.warm("a.gguf");
    yield* Effect.scoped(
      engine.open("a.gguf", []).pipe(Effect.flatMap((stream) => stream.feed(hang))),
    ).pipe(Effect.timeoutOption("100 millis"));
    const reloaded = yield* spawnedAtLeast(spawned, 2).pipe(Effect.timeoutOption("2 seconds"));
    expect(Option.map(reloaded, (pids) => pids.length)).toEqual(Option.some(2));
    const [stuck, fresh] = yield* spawned;
    expect(yield* alive(stuck)).toBe(false);
    expect(yield* alive(fresh)).toBe(true);
    expect(yield* dictate("a.gguf", speech)).toBe("3 samples");
    expect(yield* spawned).toHaveLength(2);
  }).pipe(Effect.provide(layer));
});

it.live("waits for a slow feed on cancel when the feeds on this device are that slow", () => {
  const { layer, spawned } = fakeEngine({ minCancelTimeout: "100 millis" });
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const stream = yield* engine.open("a.gguf", []);
        yield* stream.feed(slow);
        yield* stream.feed(slow).pipe(Effect.timeoutOption("50 millis"));
      }),
    );
    expect(yield* dictate("a.gguf", speech)).toBe("3 samples");
    expect(yield* spawned).toHaveLength(1);
  }).pipe(Effect.provide(layer));
});

it.effect("reports the device while a worker holds the model, and null once it stops", () => {
  const { layer } = fakeEngine();
  return Effect.gen(function* () {
    const engine = yield* SpeechEngine;
    const devices = yield* Queue.unbounded<SpeechDevice | null, Cause.Done>();
    yield* engine.device.pipe(Stream.runIntoQueue(devices), Effect.forkChild);
    const next = Effect.map(Queue.take(devices), (device) => device?.kind ?? null);

    expect(yield* next).toBe(null);
    yield* engine.warm("a.gguf");
    expect(yield* next).toBe("gpu");
    yield* TestClock.adjust("5 minutes");
    expect(yield* next).toBe(null);

    yield* Effect.flip(dictate("a.gguf", speech, crash));
    expect([yield* next, yield* next, yield* next]).toEqual(["gpu", null, "gpu"]);
    yield* engine.unload;
    expect(yield* next).toBe(null);
  }).pipe(Effect.provide(layer));
});
