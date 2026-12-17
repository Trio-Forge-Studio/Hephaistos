import * as ChildProcess from "node:child_process";

import { SpeechDevice, SpeechError } from "@rofoundry/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { EngineRequest } from "./engineWorker.ts";
import { speechLibrary } from "./Native.ts";

export interface EnginePreview {
  readonly committed: string;
  readonly tentative: string;
}

export interface EngineStream {
  readonly device: SpeechDevice;
  readonly feed: (pcm: Int16Array) => Effect.Effect<EnginePreview | null, SpeechError>;
  readonly finish: Effect.Effect<string, SpeechError>;
}

export interface EngineOptions {
  readonly workerPath: string;
  readonly acceleration?: "auto" | "cpu";
  readonly idleTimeout?: Duration.Input;
  readonly minCancelTimeout?: Duration.Input;
  readonly loadTimeout?: Duration.Input;
}

const Reply = Schema.Union([
  Schema.Struct({ id: Schema.Int, ok: Schema.Literal(true), value: Schema.Unknown }),
  Schema.Struct({ id: Schema.Int, ok: Schema.Literal(false), error: Schema.String }),
]);
const decodeReply = Schema.decodeUnknownOption(Reply);
const Preview = Schema.NullOr(
  Schema.Struct({ committed: Schema.String, tentative: Schema.String }),
);

const engineError = (detail: string) => new SpeechError({ reason: "engine", detail });
const busy = (detail: string) => new SpeechError({ reason: "busy", detail });

interface Worker {
  readonly request: <A>(
    request: EngineRequest,
    result: Schema.Decoder<A>,
  ) => Effect.Effect<A, SpeechError>;
  readonly stopped: () => boolean;
  readonly exited: Effect.Effect<void>;
  readonly kill: Effect.Effect<void>;
}

const spawn = Effect.fnUntraced(function* (workerPath: string, library: string | undefined) {
  const exited = Deferred.makeUnsafe<void>();
  const pending = new Map<number, Deferred.Deferred<unknown, SpeechError>>();
  const child = yield* Effect.try({
    try: () =>
      ChildProcess.fork(workerPath, [], {
        execPath: process.execPath,
        execArgv: [],
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          ...(library && { TRANSCRIBE_LIBRARY: library }),
        },
        serialization: "advanced",
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        windowsHide: true,
      }),
    catch: () => engineError("The speech engine could not start."),
  });
  const close = (detail: string) => {
    for (const reply of pending.values()) Deferred.doneUnsafe(reply, engineError(detail));
    pending.clear();
    Deferred.doneUnsafe(exited, Effect.void);
  };
  child.on("message", (message) => {
    const reply = decodeReply(message);
    if (Option.isNone(reply)) return;
    const { id } = reply.value;
    const deferred = pending.get(id);
    pending.delete(id);
    if (deferred)
      Deferred.doneUnsafe(
        deferred,
        reply.value.ok ? Effect.succeed(reply.value.value) : engineError(reply.value.error),
      );
  });
  child.once("error", () => close("The speech engine could not start."));
  child.once("exit", (code, signal) => close(`The speech engine stopped (${signal ?? code}).`));

  let next = 0;
  const request = <A>(message: EngineRequest, result: Schema.Decoder<A>) =>
    Effect.suspend(() => {
      if (Deferred.isDoneUnsafe(exited)) return engineError("The speech engine stopped.");
      const id = ++next;
      const reply = Deferred.makeUnsafe<unknown, SpeechError>();
      pending.set(id, reply);
      child.send({ id, request: message }, (error) => {
        if (error) Deferred.doneUnsafe(reply, engineError("The speech engine stopped."));
      });
      return Deferred.await(reply).pipe(
        Effect.ensuring(Effect.sync(() => pending.delete(id))),
        Effect.flatMap((value) =>
          Schema.decodeUnknownEffect(result)(value).pipe(
            Effect.mapError(() => engineError("The speech engine sent an invalid reply.")),
          ),
        ),
      );
    });
  return {
    request,
    stopped: () => Deferred.isDoneUnsafe(exited),
    exited: Deferred.await(exited),
    kill: Effect.sync(() => child.kill("SIGKILL")).pipe(Effect.andThen(Deferred.await(exited))),
  } satisfies Worker;
});

interface Loaded {
  readonly worker: Worker;
  readonly device: SpeechDevice;
}

interface Slot {
  readonly path: string;
  readonly load: Fiber.Fiber<Loaded, SpeechError>;
}

export class SpeechEngine extends Context.Service<
  SpeechEngine,
  {
    readonly device: Stream.Stream<SpeechDevice | null>;
    readonly warm: (modelPath: string) => Effect.Effect<SpeechDevice, SpeechError>;
    readonly unload: Effect.Effect<void, SpeechError>;
    readonly open: (
      modelPath: string,
      vocabulary: readonly string[],
    ) => Effect.Effect<EngineStream, SpeechError, Scope.Scope>;
  }
>()("@rofoundry/server/speech/Engine") {
  static readonly layer = (options: EngineOptions) =>
    Layer.effect(
      SpeechEngine,
      Effect.gen(function* () {
        const lifetime = yield* Effect.scope;
        const lock = Semaphore.makeUnsafe(1);
        const acceleration = options.acceleration ?? "auto";
        const loadTimeout = Duration.fromInputUnsafe(options.loadTimeout ?? "30 seconds");
        const minCancelTimeout = Duration.fromInputUnsafe(options.minCancelTimeout ?? "1 second");
        const loadedDevice = yield* SubscriptionRef.make<SpeechDevice | null>(null);
        let slowestFeed = Duration.zero;
        let slot: Slot | undefined;
        let streaming = false;
        let idle: Fiber.Fiber<void> | undefined;

        const attempt = (path: string, mode: "auto" | "cpu", library: string | undefined) =>
          Effect.uninterruptibleMask((restore) =>
            Effect.flatMap(spawn(options.workerPath, library), (worker) =>
              restore(
                worker.request({ kind: "load", path, acceleration: mode }, SpeechDevice).pipe(
                  Effect.timeoutOrElse({
                    duration: loadTimeout,
                    orElse: () =>
                      engineError(
                        `The speech model did not load within ${Duration.format(loadTimeout)}.`,
                      ),
                  }),
                ),
              ).pipe(
                Effect.map((device): Loaded => ({ worker, device })),
                Effect.onError(() => worker.kill),
              ),
            ),
          );

        const forget = ({ device }: Loaded) =>
          SubscriptionRef.updateSome(loadedDevice, (current) =>
            current === device ? Option.some(null) : Option.none(),
          );

        const publish = (loaded: Loaded) =>
          SubscriptionRef.set(loadedDevice, loaded.device).pipe(
            Effect.andThen(
              loaded.worker.exited.pipe(Effect.andThen(forget(loaded)), Effect.forkIn(lifetime)),
            ),
          );

        const start = Effect.fnUntraced(function* (path: string) {
          const launch = Effect.gen(function* () {
            const library = yield* speechLibrary;
            return yield* attempt(path, acceleration, library).pipe(
              Effect.catch((error) =>
                acceleration === "auto" ? attempt(path, "cpu", library) : Effect.fail(error),
              ),
            );
          });
          const load = yield* Effect.uninterruptibleMask((restore) =>
            restore(launch).pipe(Effect.tap(publish)),
          ).pipe(Effect.forkIn(lifetime));
          slot = { path, load };
          return slot;
        });

        const usable = ({ load }: Slot) => {
          const exit = load.pollUnsafe();
          return exit === undefined || (Exit.isSuccess(exit) && !exit.value.worker.stopped());
        };

        const stop = Effect.suspend(() => {
          const current = slot;
          slot = undefined;
          return current
            ? Fiber.interrupt(current.load).pipe(
                Effect.andThen(Fiber.await(current.load)),
                Effect.flatMap((exit) =>
                  Exit.isSuccess(exit)
                    ? Effect.andThen(exit.value.worker.kill, forget(exit.value))
                    : Effect.void,
                ),
              )
            : Effect.void;
        });

        const ensure = (path: string) =>
          Effect.suspend((): Effect.Effect<Slot, SpeechError> => {
            if (slot && usable(slot)) {
              if (slot.path === path) return Effect.succeed(slot);
              if (streaming)
                return Effect.fail(busy("Finish the dictation before changing the model."));
            }
            return Effect.andThen(stop, start(path));
          });

        const ready = ({ load }: Slot) =>
          Effect.flatMap(Fiber.await(load), (exit) =>
            Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
              ? engineError("The speech model was unloaded before it finished loading.")
              : exit,
          );

        const rearm = Effect.gen(function* () {
          if (idle) yield* Fiber.interrupt(idle);
          idle = yield* Effect.sleep(options.idleTimeout ?? "5 minutes").pipe(
            Effect.andThen(lock.withPermit(Effect.suspend(() => (streaming ? Effect.void : stop)))),
            Effect.forkIn(lifetime),
          );
        });

        yield* Effect.addFinalizer(() => stop);

        const warm = (modelPath: string) =>
          lock.withPermit(ensure(modelPath)).pipe(
            Effect.flatMap(ready),
            Effect.tap(() =>
              lock.withPermit(Effect.suspend(() => (streaming ? Effect.void : rearm))),
            ),
            Effect.map(({ device }) => device),
          );

        const unload = lock.withPermit(
          Effect.suspend(() =>
            streaming
              ? Effect.fail(busy("Finish the dictation before unloading the model."))
              : stop,
          ),
        );

        const begin = (modelPath: string) =>
          lock.withPermit(
            Effect.suspend(() =>
              streaming
                ? Effect.fail(busy("A dictation is running."))
                : ensure(modelPath).pipe(
                    Effect.tap(() =>
                      Effect.sync(() => {
                        streaming = true;
                      }),
                    ),
                  ),
            ),
          );

        const end = Effect.fnUntraced(function* (claimed: Slot, opened: Loaded | undefined) {
          const reset = opened
            ? yield* opened.worker.request({ kind: "reset" }, Schema.Null).pipe(
                Effect.timeoutOrElse({
                  duration: Duration.max(minCancelTimeout, Duration.times(slowestFeed, 2)),
                  orElse: () => engineError("The speech engine did not stop in time."),
                }),
                Effect.exit,
              )
            : Exit.void;
          yield* lock.withPermit(
            Effect.gen(function* () {
              if (opened && Exit.isFailure(reset)) {
                if (slot === claimed) yield* Effect.andThen(stop, start(claimed.path));
                else yield* opened.worker.kill;
              }
              streaming = false;
              yield* rearm;
            }),
          );
        });

        const open = (modelPath: string, vocabulary: readonly string[]) =>
          Effect.gen(function* () {
            let opened: Loaded | undefined;
            const claimed = yield* Effect.acquireRelease(begin(modelPath), (held) =>
              end(held, opened),
            );
            const loaded = yield* ready(claimed);
            opened = loaded;
            yield* loaded.worker.request({ kind: "open", vocabulary }, Schema.Null);
            return {
              device: loaded.device,
              feed: (pcm) =>
                loaded.worker.request({ kind: "feed", pcm }, Preview).pipe(
                  Effect.timed,
                  Effect.map(([elapsed, preview]) => {
                    slowestFeed = Duration.max(slowestFeed, elapsed);
                    return preview;
                  }),
                ),
              finish: loaded.worker.request({ kind: "finish" }, Schema.String),
            } satisfies EngineStream;
          });

        return SpeechEngine.of({
          device: SubscriptionRef.changes(loadedDevice),
          warm,
          unload,
          open,
        });
      }),
    );
}
