import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { assert, describe, it } from "@effect/vitest";
import {
  DictationId,
  type DictationUpdate,
  SpeechError,
  type SpeechDevice,
  type SpeechModelState,
  type SpeechStatus,
} from "@hephaistos/contracts";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { SpeechEngine } from "./Engine.ts";
import { ModelStore } from "./ModelStore.ts";
import { Speech } from "./Speech.ts";

const gpu: SpeechDevice = { name: "Test GPU", kind: "gpu" };
const cpu: SpeechDevice = { name: "Test CPU", kind: "cpu" };
const parakeet = {
  id: "parakeet-unified-en-0.6b",
  name: "Parakeet Unified English 0.6B",
  bytes: 731357568,
} as const;

const pcm = (...samples: number[]) => {
  const bytes = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => bytes.writeInt16LE(sample, index * 2));
  return bytes.toString("base64");
};

const newId = () => DictationId.make(randomUUID());

const setup = (
  options: { model?: SpeechModelState; transcript?: string; slowRelease?: boolean } = {},
) =>
  Effect.gen(function* () {
    const model = yield* SubscriptionRef.make<SpeechModelState>(
      options.model ?? { state: "ready" },
    );
    const opening = yield* Deferred.make<readonly string[]>();
    const loaded = yield* Deferred.make<void>();
    const device = yield* SubscriptionRef.make<SpeechDevice | null>(null);
    const releasing = yield* Deferred.make<void>();
    const released = yield* Deferred.make<void>();
    const closed: string[] = [];
    const removal: string[] = [];
    const calls: string[] = [];
    const store = Layer.succeed(ModelStore, {
      changes: SubscriptionRef.changes(model),
      download: SubscriptionRef.set(model, { state: "ready" }),
      cancel: Effect.void,
      remove: SubscriptionRef.set(model, { state: "missing" }).pipe(
        Effect.andThen(Effect.sync(() => removal.push("file deleted"))),
      ),
      modelPath: Effect.flatMap(SubscriptionRef.get(model), ({ state }) =>
        state === "ready"
          ? Effect.succeed("parakeet.gguf")
          : Effect.fail(new SpeechError({ reason: "model-missing", detail: "No model." })),
      ),
    });
    const engine = Layer.succeed(SpeechEngine, {
      device: SubscriptionRef.changes(device),
      warm: () => Effect.as(SubscriptionRef.set(device, cpu), cpu),
      unload: Effect.andThen(
        SubscriptionRef.set(device, null),
        Effect.sync(() => removal.push("worker stopped")),
      ),
      open: (_path, vocabulary) =>
        Effect.gen(function* () {
          calls.push("open");
          yield* Deferred.succeed(opening, vocabulary);
          yield* Deferred.await(loaded);
          yield* SubscriptionRef.set(device, gpu);
          const heard: number[] = [];
          let finished = false;
          yield* Effect.addFinalizer(() =>
            Effect.gen(function* () {
              closed.push(finished ? "finished" : "cancelled");
              if (options.slowRelease) {
                calls.push("releasing");
                yield* Deferred.succeed(releasing, undefined);
                yield* Deferred.await(released);
              }
              calls.push("released");
            }),
          );
          return {
            device: gpu,
            feed: (samples: Int16Array) =>
              Effect.sync(() => {
                heard.push(...samples);
                return samples[0] === 0 ? null : { committed: heard.join(" "), tentative: "…" };
              }),
            finish: Effect.sync(() => {
              finished = true;
              return options.transcript ?? "ship zorblax today";
            }),
          };
        }),
    });
    const context = yield* Layer.build(
      Speech.layer.pipe(Layer.provide(Layer.mergeAll(store, engine))),
    );
    return {
      speech: Context.get(context, Speech),
      model,
      opening,
      closed,
      removal,
      calls,
      releasing: Deferred.await(releasing),
      release: Deferred.succeed(released, undefined),
      load: Deferred.succeed(loaded, undefined),
    };
  });

const start = (speech: Speech["Service"], id: DictationId, words: readonly string[] = []) =>
  Effect.gen(function* () {
    const updates = yield* Queue.unbounded<DictationUpdate, SpeechError | Cause.Done>();
    const fiber = yield* speech
      .dictate(id, words)
      .pipe(Stream.runIntoQueue(updates), Effect.forkChild);
    return { updates, fiber };
  });

const rest = (updates: Queue.Dequeue<DictationUpdate, SpeechError | Cause.Done>) =>
  Stream.fromQueue(updates).pipe(Stream.runCollect);

const failure = <A, R>(effect: Effect.Effect<A, SpeechError, R>) =>
  Effect.map(Effect.flip(effect), (error) => error.reason);

const settle = Effect.repeat(Effect.yieldNow, { times: 20 });

describe("Speech", () => {
  it.effect("emits listening, the previews, then the corrected text", () =>
    Effect.gen(function* () {
      const { speech, opening, load } = yield* setup({ transcript: "ship Zorblacks today" });
      yield* load;
      const id = newId();
      const { updates } = yield* start(speech, id, ["Zorblax"]);

      assert.include(yield* Deferred.await(opening), "Zorblax");
      assert.deepStrictEqual(yield* Queue.take(updates), { kind: "listening", device: gpu });
      yield* speech.audio(id, pcm(1, -2));
      yield* speech.audio(id, pcm(0));
      yield* speech.audio(id, pcm(3));
      yield* speech.finish(id);

      assert.deepStrictEqual(yield* rest(updates), [
        { kind: "preview", committed: "1 -2", tentative: "…" },
        { kind: "preview", committed: "1 -2 0 3", tentative: "…" },
        { kind: "final", text: "ship Zorblax today" },
      ]);
    }),
  );

  it.effect("refuses a second dictation until the first one's stream ends", () =>
    Effect.gen(function* () {
      const { speech, load } = yield* setup();
      yield* load;
      const first = newId();
      const { updates } = yield* start(speech, first);
      yield* Queue.take(updates);

      assert.strictEqual(yield* failure(Stream.runDrain(speech.dictate(newId(), []))), "busy");

      yield* speech.finish(first);
      assert.deepStrictEqual(yield* rest(updates), [{ kind: "final", text: "ship zorblax today" }]);
      const next = yield* start(speech, newId());
      assert.deepStrictEqual(yield* Queue.take(next.updates), { kind: "listening", device: gpu });
    }),
  );

  it.effect("cancels the engine run when the client interrupts, then dictates again", () =>
    Effect.gen(function* () {
      const { speech, closed, load } = yield* setup();
      yield* load;
      const first = newId();
      const cancelled = yield* start(speech, first);
      yield* Queue.take(cancelled.updates);
      yield* speech.audio(first, pcm(5));
      yield* Queue.take(cancelled.updates);

      yield* Fiber.interrupt(cancelled.fiber);

      assert.deepStrictEqual(closed, ["cancelled"]);
      assert.strictEqual(yield* failure(speech.audio(first, pcm(6))), "unknown-dictation");
      const second = newId();
      const { updates } = yield* start(speech, second);
      yield* Queue.take(updates);
      yield* speech.finish(second);
      assert.deepStrictEqual(yield* rest(updates), [{ kind: "final", text: "ship zorblax today" }]);
      assert.deepStrictEqual(closed, ["cancelled", "finished"]);
    }),
  );

  it.effect("starts the next dictation while the engine still releases the last one", () =>
    Effect.gen(function* () {
      const { speech, calls, load, releasing, release } = yield* setup({ slowRelease: true });
      yield* Effect.addFinalizer(() => release);
      yield* load;
      const first = newId();
      const cancelled = yield* start(speech, first);
      yield* Queue.take(cancelled.updates);
      const interrupted = yield* Effect.forkChild(Fiber.interrupt(cancelled.fiber));
      yield* releasing;

      const second = newId();
      const { updates } = yield* start(speech, second);
      yield* settle;
      yield* speech.audio(second, pcm(4));
      assert.deepStrictEqual(calls, ["open", "releasing"]);

      yield* release;
      assert.deepStrictEqual(yield* Queue.take(updates), { kind: "listening", device: gpu });
      assert.deepStrictEqual(calls, ["open", "releasing", "released", "open"]);
      yield* Fiber.join(interrupted);
      yield* speech.finish(second);
      assert.deepStrictEqual(yield* rest(updates), [
        { kind: "preview", committed: "4", tentative: "…" },
        { kind: "final", text: "ship zorblax today" },
      ]);
    }),
  );

  it.effect("deletes the model once the cancelled dictation released the engine", () =>
    Effect.gen(function* () {
      const { speech, model, calls, removal, load, releasing, release } = yield* setup({
        slowRelease: true,
      });
      yield* Effect.addFinalizer(() => release);
      yield* load;
      const id = newId();
      const cancelled = yield* start(speech, id);
      yield* Queue.take(cancelled.updates);
      yield* Effect.forkChild(Fiber.interrupt(cancelled.fiber));
      yield* releasing;

      const removing = yield* Effect.forkChild(speech.remove);
      yield* settle;
      assert.deepStrictEqual(removal, []);

      yield* release;
      yield* Fiber.join(removing);
      assert.deepStrictEqual(calls, ["open", "releasing", "released"]);
      assert.deepStrictEqual(removal, ["worker stopped", "file deleted"]);
      assert.deepStrictEqual(yield* SubscriptionRef.get(model), { state: "missing" });
    }),
  );

  it.effect("keeps audio that arrives while the model loads, in order", () =>
    Effect.gen(function* () {
      const { speech, opening, load } = yield* setup();
      const id = newId();
      const { updates } = yield* start(speech, id);
      yield* Deferred.await(opening);

      yield* speech.audio(id, pcm(1));
      yield* speech.audio(id, pcm(2));
      yield* speech.audio(id, pcm(3));
      yield* speech.finish(id);
      yield* load;

      assert.deepStrictEqual(yield* rest(updates), [
        { kind: "listening", device: gpu },
        { kind: "preview", committed: "1", tentative: "…" },
        { kind: "preview", committed: "1 2", tentative: "…" },
        { kind: "preview", committed: "1 2 3", tentative: "…" },
        { kind: "final", text: "ship zorblax today" },
      ]);
    }),
  );

  it.effect("fails audio and finish for a dictation that is not running", () =>
    Effect.gen(function* () {
      const { speech, load } = yield* setup();
      yield* load;
      assert.strictEqual(yield* failure(speech.finish(newId())), "unknown-dictation");

      const id = newId();
      const { updates } = yield* start(speech, id);
      yield* Queue.take(updates);
      assert.strictEqual(yield* failure(speech.finish(newId())), "unknown-dictation");
      assert.strictEqual(yield* failure(speech.audio(newId(), pcm(1))), "unknown-dictation");

      yield* speech.finish(id);
      assert.strictEqual(yield* failure(speech.audio(id, pcm(1))), "unknown-dictation");
      yield* rest(updates);
      assert.strictEqual(yield* failure(speech.finish(id)), "unknown-dictation");
    }),
  );

  it.effect("stops the worker before it deletes the model, and not during a dictation", () =>
    Effect.gen(function* () {
      const { speech, model, load, removal } = yield* setup();
      yield* load;
      const id = newId();
      const { updates } = yield* start(speech, id);
      yield* Queue.take(updates);

      assert.strictEqual(yield* failure(speech.remove), "busy");
      assert.deepStrictEqual(yield* SubscriptionRef.get(model), { state: "ready" });
      assert.deepStrictEqual(removal, []);

      yield* speech.finish(id);
      yield* rest(updates);
      yield* speech.remove;
      assert.deepStrictEqual(yield* SubscriptionRef.get(model), { state: "missing" });
      assert.deepStrictEqual(removal, ["worker stopped", "file deleted"]);
    }),
  );

  it.effect("needs a ready model to warm or dictate", () =>
    Effect.gen(function* () {
      const { speech, load } = yield* setup({ model: { state: "missing" } });
      yield* load;
      assert.strictEqual(yield* failure(speech.warm), "model-missing");
      assert.strictEqual(
        yield* failure(Stream.runDrain(speech.dictate(newId(), []))),
        "model-missing",
      );

      yield* speech.download;
      const id = newId();
      const { updates } = yield* start(speech, id);
      assert.deepStrictEqual(yield* Queue.take(updates), { kind: "listening", device: gpu });
      yield* speech.finish(id);
      yield* rest(updates);
    }),
  );

  it.effect("reports the model state and the engine's device", () =>
    Effect.gen(function* () {
      const { speech, model, load } = yield* setup({ model: { state: "missing" } });
      yield* load;
      const status = yield* Queue.unbounded<SpeechStatus, Cause.Done>();
      yield* speech.status.pipe(Stream.runIntoQueue(status), Effect.forkChild);

      assert.deepStrictEqual(yield* Queue.take(status), {
        model: parakeet,
        download: { state: "missing" },
        device: null,
      });
      yield* SubscriptionRef.set(model, { state: "downloading", received: 10, total: 100 });
      assert.deepStrictEqual(yield* Queue.take(status), {
        model: parakeet,
        download: { state: "downloading", received: 10, total: 100 },
        device: null,
      });
      yield* speech.download;
      assert.deepStrictEqual(yield* Queue.take(status), {
        model: parakeet,
        download: { state: "ready" },
        device: null,
      });
      yield* speech.warm;
      assert.deepStrictEqual(yield* Queue.take(status), {
        model: parakeet,
        download: { state: "ready" },
        device: cpu,
      });
      const id = newId();
      const { updates } = yield* start(speech, id);
      yield* Queue.take(updates);
      assert.deepStrictEqual(yield* Queue.take(status), {
        model: parakeet,
        download: { state: "ready" },
        device: gpu,
      });
    }),
  );

  it.live("reports no device once the worker stops after idling or for a delete", () =>
    Effect.gen(function* () {
      const model = yield* SubscriptionRef.make<SpeechModelState>({ state: "ready" });
      const store = Layer.succeed(ModelStore, {
        changes: SubscriptionRef.changes(model),
        download: SubscriptionRef.set(model, { state: "ready" }),
        cancel: Effect.void,
        remove: SubscriptionRef.set(model, { state: "missing" }),
        modelPath: Effect.succeed("parakeet.gguf"),
      });
      const engine = SpeechEngine.layer({
        workerPath: join(import.meta.dirname, "Engine.fake.ts"),
        idleTimeout: "300 millis",
      });
      const context = yield* Layer.build(
        Speech.layer.pipe(Layer.provide(Layer.mergeAll(store, engine))),
      );
      const speech = Context.get(context, Speech);
      const status = yield* Queue.unbounded<SpeechStatus, Cause.Done>();
      yield* speech.status.pipe(Stream.runIntoQueue(status), Effect.forkChild);
      const next = Queue.take(status).pipe(
        Effect.map(({ download, device }) => [download.state, device?.kind ?? null]),
        Effect.timeoutOption("2 seconds"),
      );

      assert.deepStrictEqual(yield* next, Option.some(["ready", null]));
      yield* speech.warm;
      assert.deepStrictEqual(yield* next, Option.some(["ready", "gpu"]));
      assert.deepStrictEqual(yield* next, Option.some(["ready", null]));
      yield* speech.warm;
      assert.deepStrictEqual(yield* next, Option.some(["ready", "gpu"]));
      yield* speech.remove;
      assert.deepStrictEqual(yield* next, Option.some(["ready", null]));
      assert.deepStrictEqual(yield* next, Option.some(["missing", null]));
    }),
  );
});
