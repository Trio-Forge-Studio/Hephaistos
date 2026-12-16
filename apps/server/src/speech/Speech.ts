import {
  type DictationId,
  type DictationUpdate,
  SpeechError,
  type SpeechStatus,
} from "@hephaistos/contracts";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";

import { correctSpelling, vocabularyFor } from "./Dictionary.ts";
import { SpeechEngine } from "./Engine.ts";
import { DEFAULT_SPEECH_MODEL } from "./models.ts";
import { ModelStore } from "./ModelStore.ts";

interface Session {
  readonly id: DictationId;
  readonly audio: Queue.Queue<Int16Array, Cause.Done>;
}

type Dictation =
  | { readonly state: "idle" }
  | { readonly state: "recording"; readonly session: Session }
  | { readonly state: "finishing"; readonly id: DictationId };

const idle: Dictation = { state: "idle" };

const unknownDictation = new SpeechError({
  reason: "unknown-dictation",
  detail: "This dictation is no longer running.",
});

const decodePcm = (pcm: string) => {
  const bytes = Buffer.from(pcm, "base64");
  return bytes.length % 2
    ? Effect.fail(new SpeechError({ reason: "engine", detail: "Audio must be 16-bit PCM." }))
    : Effect.succeed(
        Int16Array.from({ length: bytes.length / 2 }, (_, index) => bytes.readInt16LE(index * 2)),
      );
};

export class Speech extends Context.Service<
  Speech,
  {
    readonly status: Stream.Stream<SpeechStatus>;
    readonly download: Effect.Effect<void, SpeechError>;
    readonly cancel: Effect.Effect<void>;
    readonly remove: Effect.Effect<void, SpeechError>;
    readonly warm: Effect.Effect<void, SpeechError>;
    readonly dictate: (
      id: DictationId,
      words: readonly string[],
    ) => Stream.Stream<DictationUpdate, SpeechError>;
    readonly audio: (id: DictationId, pcm: string) => Effect.Effect<void, SpeechError>;
    readonly finish: (id: DictationId) => Effect.Effect<void, SpeechError>;
  }
>()("@hephaistos/server/speech/Speech") {
  static readonly layer = Layer.effect(
    Speech,
    Effect.gen(function* () {
      const store = yield* ModelStore;
      const engine = yield* SpeechEngine;
      const dictation = yield* SynchronizedRef.make(idle);
      const modelInUse = yield* Semaphore.make(1);
      const { id, name, bytes } = DEFAULT_SPEECH_MODEL;

      const begin = (sessionId: DictationId) =>
        SynchronizedRef.modifyEffect(dictation, (current) =>
          current.state === "idle"
            ? Effect.map(Queue.unbounded<Int16Array, Cause.Done>(), (audio) => {
                const session = { id: sessionId, audio };
                return [session, { state: "recording", session }] as const;
              })
            : Effect.fail(
                new SpeechError({ reason: "busy", detail: "Another dictation is still running." }),
              ),
        );

      const recording = (sessionId: DictationId) =>
        Effect.flatMap(SynchronizedRef.get(dictation), (current) =>
          current.state === "recording" && current.session.id === sessionId
            ? Effect.succeed(current.session)
            : Effect.fail(unknownDictation),
        );

      return Speech.of({
        status: Stream.zipLatest(store.changes, engine.device).pipe(
          Stream.map(([download, device]) => ({ model: { id, name, bytes }, download, device })),
        ),
        download: store.download,
        cancel: store.cancel,
        remove: SynchronizedRef.modifyEffect(dictation, (current) =>
          current.state === "idle"
            ? Effect.as(modelInUse.withPermit(Effect.andThen(engine.unload, store.remove)), [
                undefined,
                current,
              ] as const)
            : Effect.fail(
                new SpeechError({
                  reason: "busy",
                  detail: "Stop dictating before you delete the speech model.",
                }),
              ),
        ),
        warm: modelInUse.withPermit(Effect.asVoid(Effect.flatMap(store.modelPath, engine.warm))),
        dictate: (sessionId, words) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const engineScope = yield* Scope.make();
              const session = yield* Effect.acquireRelease(begin(sessionId), (_, exit) =>
                Effect.andThen(
                  SynchronizedRef.set(dictation, idle),
                  Scope.close(engineScope, exit),
                ),
              );
              const vocabulary = vocabularyFor(words);
              const run = yield* Semaphore.takeScoped(modelInUse, 1).pipe(
                Effect.andThen(store.modelPath),
                Effect.flatMap((path) => engine.open(path, vocabulary)),
                Scope.provide(engineScope),
              );
              const previews = Stream.fromQueue(session.audio).pipe(
                Stream.mapEffect(run.feed),
                Stream.filter(Predicate.isNotNull),
                Stream.map(({ committed, tentative }) => ({
                  kind: "preview" as const,
                  committed,
                  tentative,
                })),
              );
              const final = Effect.map(run.finish, (text) => ({
                kind: "final" as const,
                text: correctSpelling(text, vocabulary),
              }));
              return Stream.make({ kind: "listening" as const, device: run.device }).pipe(
                Stream.concat(previews),
                Stream.concat(Stream.fromEffect(final)),
              );
            }),
          ),
        audio: (sessionId, pcm) =>
          Effect.all([recording(sessionId), decodePcm(pcm)]).pipe(
            Effect.flatMap(([session, samples]) => Queue.offer(session.audio, samples)),
            Effect.asVoid,
          ),
        finish: (sessionId) =>
          SynchronizedRef.modifyEffect(dictation, (current) =>
            current.state === "recording" && current.session.id === sessionId
              ? Effect.as(Queue.end(current.session.audio), [
                  undefined,
                  { state: "finishing", id: sessionId },
                ] as const)
              : Effect.fail(unknownDictation),
          ),
      });
    }),
  );
}
