import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import type { SpeechDevice } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Transcribe from "transcribe-cpp";

export const EngineRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("load"),
    path: Schema.String,
    acceleration: Schema.Literals(["auto", "cpu"]),
  }),
  Schema.Struct({ kind: Schema.Literal("open"), vocabulary: Schema.Array(Schema.String) }),
  Schema.Struct({
    kind: Schema.Literal("feed"),
    pcm: Schema.declare((input): input is Int16Array => input instanceof Int16Array),
  }),
  Schema.Struct({ kind: Schema.Literal("finish") }),
  Schema.Struct({ kind: Schema.Literal("reset") }),
]);
export type EngineRequest = typeof EngineRequest.Type;

const Envelope = Schema.Struct({ id: Schema.Int, request: EngineRequest });

class EngineFailure extends Schema.TaggedError<EngineFailure>()("EngineFailure", {
  message: Schema.String,
}) {}

class AudioTooLong extends Schema.TaggedError<AudioTooLong>()("AudioTooLong", {
  message: Schema.String,
}) {}

const SHORTEST_SPLIT = 4_000;

const engineFailure = (cause: unknown) => new EngineFailure({ message: String(cause) });

const call = <A>(work: () => Promise<A>) => Effect.tryPromise({ try: work, catch: engineFailure });

interface Dictation {
  readonly stream: Transcribe.Stream;
  readonly vocabulary: readonly string[];
  readonly audio: Float32Array[];
}

let session: Transcribe.Session | undefined;
let dictation: Dictation | undefined;

const loaded = Effect.suspend(() =>
  session ? Effect.succeed(session) : new EngineFailure({ message: "No model is loaded." }),
);
const open = Effect.suspend(() =>
  dictation ? Effect.succeed(dictation) : new EngineFailure({ message: "No dictation is open." }),
);

const close = () => {
  dictation?.stream.reset();
  dictation = undefined;
};

const transcribe = (
  current: Transcribe.Session,
  pcm: Float32Array,
  vocabulary: readonly string[],
): Effect.Effect<string, EngineFailure> =>
  Effect.gen(function* () {
    const speech = yield* call(() => import("transcribe-cpp"));
    return yield* Effect.tryPromise({
      try: () => current.run(pcm, { language: "en", vocabulary }),
      catch: (cause) =>
        cause instanceof speech.InputTooLong || cause instanceof speech.OutputTruncated
          ? new AudioTooLong({ message: String(cause) })
          : engineFailure(cause),
    }).pipe(
      Effect.map((result) => result.text.trim()),
      Effect.catchTag("AudioTooLong", (error) => {
        if (pcm.length <= SHORTEST_SPLIT) return Effect.fail(engineFailure(error.message));
        const middle = Math.floor(pcm.length / 2);
        return Effect.all([
          transcribe(current, pcm.subarray(0, middle), vocabulary),
          transcribe(current, pcm.subarray(middle), vocabulary),
        ]).pipe(Effect.map((halves) => halves.filter(Boolean).join(" ")));
      }),
    );
  });

const handle = Effect.fnUntraced(function* (request: EngineRequest) {
  switch (request.kind) {
    case "load": {
      const speech = yield* call(() => import("transcribe-cpp"));
      const vulkan = (yield* call(() => speech.getAvailableBackendsAsync())).filter(
        (device) => device.kind === "vulkan",
      );
      const gpu =
        request.acceleration === "auto"
          ? (vulkan.find((device) => device.deviceType === "gpu") ?? vulkan[0])
          : undefined;
      const model = yield* call(() =>
        speech.TranscribeModel.load(request.path, gpu ? { device: gpu } : { backend: "cpu" }),
      );
      session = model.createSession();
      const device: SpeechDevice = {
        name: model.device.description.trim(),
        kind: model.device.deviceType === "cpu" ? "cpu" : "gpu",
      };
      return device;
    }
    case "open": {
      const current = yield* loaded;
      close();
      const stream = yield* call(() => current.stream({ language: "en" }));
      dictation = { stream, vocabulary: request.vocabulary, audio: [] };
      return null;
    }
    case "feed": {
      const { stream, audio } = yield* open;
      const samples = Float32Array.from(request.pcm, (sample) => sample / 32768);
      audio.push(samples);
      const update = yield* call(() => stream.feed(samples));
      if (!update.committedChanged && !update.tentativeChanged) return null;
      const { committed, tentative } = stream.text;
      return { committed, tentative };
    }
    case "finish": {
      const current = yield* loaded;
      const { audio, vocabulary } = yield* open;
      close();
      const recording = new Float32Array(audio.reduce((length, chunk) => length + chunk.length, 0));
      let offset = 0;
      for (const chunk of audio) {
        recording.set(chunk, offset);
        offset += chunk.length;
      }
      return recording.length === 0 ? "" : yield* transcribe(current, recording, vocabulary);
    }
    case "reset":
  }
  close();
  return null;
});

const serve = Effect.gen(function* () {
  const requests = yield* Queue.unbounded<typeof Envelope.Type>();
  const decode = Schema.decodeUnknownOption(Envelope);
  process.on("message", (message) => {
    const envelope = decode(message);
    if (Option.isSome(envelope)) Queue.offerUnsafe(requests, envelope.value);
  });
  // Native teardown during inference can crash, so the worker ends without it.
  process.on("disconnect", () => process.kill(process.pid, "SIGKILL"));
  return yield* Effect.forever(
    Effect.gen(function* () {
      const { id, request } = yield* Queue.take(requests);
      const exit = yield* Effect.exit(handle(request));
      const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
      process.send?.(
        Exit.isSuccess(exit)
          ? { id, ok: true, value: exit.value }
          : { id, ok: false, error: failure instanceof Error ? failure.message : String(failure) },
      );
    }),
  );
});

NodeRuntime.runMain(serve, { disableErrorReporting: true });
