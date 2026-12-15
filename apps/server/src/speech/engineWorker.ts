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

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({
    try: work,
    catch: (cause) => new EngineFailure({ message: String(cause) }),
  });

let session: Transcribe.Session | undefined;
let stream: Transcribe.Stream | undefined;

const loaded = Effect.suspend(() =>
  session ? Effect.succeed(session) : new EngineFailure({ message: "No model is loaded." }),
);
const open = Effect.suspend(() =>
  stream ? Effect.succeed(stream) : new EngineFailure({ message: "No dictation is open." }),
);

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
      stream?.reset();
      stream = yield* call(() =>
        current.stream({ language: "en", vocabulary: request.vocabulary }),
      );
      return null;
    }
    case "feed": {
      const current = yield* open;
      const samples = Float32Array.from(request.pcm, (sample) => sample / 32768);
      const update = yield* call(() => current.feed(samples));
      if (!update.committedChanged && !update.tentativeChanged) return null;
      const { committed, tentative } = current.text;
      return { committed, tentative };
    }
    case "finish": {
      const current = yield* open;
      yield* call(() => current.finalize());
      const text = current.text.full;
      current.reset();
      stream = undefined;
      return text;
    }
    case "reset":
  }
  stream?.reset();
  stream = undefined;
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
