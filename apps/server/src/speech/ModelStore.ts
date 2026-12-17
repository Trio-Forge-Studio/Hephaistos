import { createHash } from "node:crypto";
import * as Path from "node:path";

import { SpeechError, type SpeechModelState } from "@rofoundry/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { DEFAULT_SPEECH_MODEL, type SpeechModelEntry } from "./models.ts";
import { speechLibrary } from "./Native.ts";

const PROGRESS_INTERVAL_MILLIS = 250;

const downloadError = (detail: string) => new SpeechError({ reason: "download", detail });

const failureOf = (cause: Cause.Cause<SpeechError>) =>
  Option.getOrElse(Cause.findErrorOption(cause), () =>
    downloadError("The download failed unexpectedly."),
  );

const settled = (cause: Cause.Cause<SpeechError>): SpeechModelState =>
  Cause.hasInterruptsOnly(cause)
    ? { state: "missing" }
    : { state: "failed", message: failureOf(cause).detail };

export class ModelStore extends Context.Service<
  ModelStore,
  {
    readonly changes: Stream.Stream<SpeechModelState>;
    readonly download: Effect.Effect<void, SpeechError>;
    readonly cancel: Effect.Effect<void>;
    readonly remove: Effect.Effect<void, SpeechError>;
    readonly modelPath: Effect.Effect<string, SpeechError>;
  }
>()("@rofoundry/server/speech/ModelStore") {
  static readonly layer = (dataDirectory: string) =>
    Layer.effect(ModelStore, make(dataDirectory)).pipe(Layer.provide(FetchHttpClient.layer));
}

export const make = Effect.fn("ModelStore.make")(function* (
  dataDirectory: string,
  model: SpeechModelEntry = DEFAULT_SPEECH_MODEL,
  origin = "https://huggingface.co",
) {
  const fs = yield* FileSystem.FileSystem;
  const http = yield* HttpClient.HttpClient;
  const directory = Path.join(dataDirectory, "speech", "models");
  const file = Path.join(directory, model.file);
  const part = `${file}.part`;
  const url = `${origin}/${model.repository}/resolve/${model.revision}/${model.file}`;

  yield* fs.remove(part, { force: true }).pipe(Effect.ignore);
  const installed = yield* fs.stat(file).pipe(
    Effect.map((info) => info.type === "File" && Number(info.size) === model.bytes),
    Effect.orElseSucceed(() => false),
  );
  if (!installed) yield* fs.remove(file, { force: true }).pipe(Effect.ignore);

  const state = yield* SubscriptionRef.make<SpeechModelState>({
    state: installed ? "ready" : "missing",
  });
  const transfers = yield* FiberHandle.make<void, SpeechError>();
  const lock = yield* Semaphore.make(1);

  const progress = (received: number) =>
    SubscriptionRef.set(state, { state: "downloading", received, total: model.bytes });
  const sizeError = (received: number) =>
    downloadError(`Expected ${model.bytes} bytes but received ${received}.`);

  const transfer = Effect.gen(function* () {
    yield* progress(0);
    yield* speechLibrary;
    yield* fs.makeDirectory(directory, { recursive: true });
    const response = yield* http.get(url);
    if (response.status !== 200)
      return yield* downloadError(`The download server answered HTTP ${response.status}.`);
    const hash = createHash("sha256");
    let received = 0;
    let reported = yield* Clock.currentTimeMillis;
    yield* response.stream.pipe(
      Stream.tap((chunk) => {
        received += chunk.byteLength;
        hash.update(chunk);
        if (received > model.bytes) return Effect.fail(sizeError(received));
        return Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) => {
            if (now - reported < PROGRESS_INTERVAL_MILLIS) return Effect.void;
            reported = now;
            return progress(received);
          }),
        );
      }),
      Stream.run(fs.sink(part)),
    );
    if (received !== model.bytes) return yield* sizeError(received);
    if (hash.digest("hex") !== model.sha256)
      return yield* downloadError("The downloaded file does not match its SHA-256 checksum.");
    return yield* Effect.uninterruptible(
      fs.rename(part, file).pipe(Effect.andThen(SubscriptionRef.set(state, { state: "ready" }))),
    );
  }).pipe(
    Effect.catchTags({
      HttpClientError: () =>
        Effect.fail(downloadError("The connection to the download server failed.")),
      PlatformError: (error) =>
        Effect.fail(downloadError(`Could not save the speech model. ${error.message}`)),
    }),
    Effect.onError((cause) =>
      fs
        .remove(part, { force: true })
        .pipe(
          Effect.ignore,
          Effect.andThen(
            SubscriptionRef.update(state, (current) =>
              current.state === "ready" ? current : settled(cause),
            ),
          ),
        ),
    ),
    Effect.withSpan("ModelStore.transfer"),
  );

  const start = lock.withPermits(1)(
    Effect.gen(function* () {
      const running = yield* FiberHandle.get(transfers);
      if (Option.isSome(running)) return running.value;
      if ((yield* SubscriptionRef.get(state)).state === "ready") return undefined;
      return yield* FiberHandle.run(transfers, transfer);
    }),
  );

  return ModelStore.of({
    changes: SubscriptionRef.changes(state),
    download: Effect.gen(function* () {
      const fiber = yield* start;
      const exit = fiber === undefined ? Exit.void : yield* Fiber.await(fiber);
      const ready = (yield* SubscriptionRef.get(state)).state === "ready";
      return yield* Exit.isSuccess(exit) || ready || Cause.hasInterruptsOnly(exit.cause)
        ? Effect.void
        : Effect.fail(failureOf(exit.cause));
    }).pipe(Effect.withSpan("ModelStore.download")),
    cancel: lock.withPermits(1)(FiberHandle.clear(transfers)),
    remove: lock
      .withPermits(1)(
        Effect.gen(function* () {
          yield* FiberHandle.clear(transfers);
          yield* fs.remove(file, { force: true }).pipe(
            Effect.mapError(
              (error) =>
                new SpeechError({
                  reason: "busy",
                  detail: `Could not delete the speech model. ${error.message}`,
                }),
            ),
          );
          yield* SubscriptionRef.set(state, { state: "missing" });
        }),
      )
      .pipe(Effect.withSpan("ModelStore.remove")),
    modelPath: SubscriptionRef.get(state).pipe(
      Effect.flatMap((current) =>
        current.state === "ready"
          ? Effect.succeed(file)
          : Effect.fail(
              new SpeechError({
                reason: "model-missing",
                detail: "Download the speech model first.",
              }),
            ),
      ),
    ),
  });
});
