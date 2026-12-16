import { SPEECH_SAMPLE_RATE } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";

import { inputLevel, toBase64 } from "./pcm.ts";
import workletUrl from "./pcmWorklet.ts?worker&url";

export class MicrophoneError extends Schema.TaggedError<MicrophoneError>()("MicrophoneError", {
  reason: Schema.Literals(["denied", "unavailable", "failed"]),
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}

export interface Capture {
  stop(): Promise<void>;
  level(): number;
}

const MICROPHONE: MediaTrackConstraints = {
  channelCount: 1,
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

const REASONS: Partial<Record<string, MicrophoneError["reason"]>> = {
  NotAllowedError: "denied",
  SecurityError: "denied",
  NotFoundError: "unavailable",
  NotReadableError: "unavailable",
};

const DETAILS = {
  denied:
    "Hephaistos can't use the microphone. Allow microphone access in Windows Settings, under Privacy & security.",
  unavailable: "No microphone is available, or another app holds it.",
  failed: "The microphone could not start.",
} as const;

const microphoneError = (cause: unknown) => {
  const reason = (cause instanceof Error && REASONS[cause.name]) || "failed";
  const detail =
    reason === "failed" && cause instanceof Error
      ? `${DETAILS.failed} ${cause.message}`
      : DETAILS[reason];
  return new MicrophoneError({ reason, detail });
};

interface Pipeline {
  readonly context: AudioContext;
  captures: number;
  retired: boolean;
}

let shared: Promise<Pipeline> | undefined;

const openPipeline = async (): Promise<Pipeline> => {
  const context = new AudioContext();
  await context.audioWorklet
    .addModule(workletUrl)
    .then(() => context.suspend())
    .catch(async (cause: unknown) => {
      await context.close();
      return Promise.reject(cause);
    });
  return { context, captures: 0, retired: false };
};

export const prepareCapture = () => {
  shared ??= openPipeline().catch((cause: unknown) => {
    shared = undefined;
    return Promise.reject(cause);
  });
  return shared;
};

const openGraph = async (context: AudioContext, stream: MediaStream) => {
  const source = context.createMediaStreamSource(stream);
  const analyser = new AnalyserNode(context, { fftSize: 2048 });
  const worklet = new AudioWorkletNode(context, "hephaistos-pcm-capture", {
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: "explicit",
    processorOptions: { outputRate: SPEECH_SAMPLE_RATE },
  });
  source.connect(analyser);
  source.connect(worklet);
  await context.resume();
  return { source, analyser, worklet };
};

export const startCapture = async (onChunk: (pcmBase64: string) => void): Promise<Capture> => {
  const preparing = prepareCapture();
  const [microphone, prepared] = await Promise.allSettled([
    navigator.mediaDevices.getUserMedia({ audio: MICROPHONE }),
    preparing,
  ]);
  if (microphone.status === "rejected") return Promise.reject(microphoneError(microphone.reason));
  const stream = microphone.value;
  const stopTracks = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  if (prepared.status === "rejected") {
    stopTracks();
    return Promise.reject(microphoneError(prepared.reason));
  }
  const pipeline = prepared.value;
  const { context } = pipeline;
  pipeline.captures += 1;
  const release = () => {
    stopTracks();
    pipeline.captures -= 1;
    if (pipeline.captures > 0) return Promise.resolve();
    return pipeline.retired ? context.close() : context.suspend();
  };
  const { source, analyser, worklet } = await openGraph(context, stream).catch(
    async (cause: unknown) => {
      pipeline.retired = true;
      if (shared === preparing) shared = undefined;
      await release();
      return Promise.reject(microphoneError(cause));
    },
  );

  const samples = new Float32Array(analyser.fftSize);
  const stopped = Promise.withResolvers<void>();
  worklet.port.addEventListener("message", ({ data }: MessageEvent<Uint8Array | "stopped">) => {
    if (data === "stopped") stopped.resolve();
    else onChunk(toBase64(data));
  });
  worklet.port.start();
  worklet.addEventListener("processorerror", () => stopped.resolve());
  let stopping: Promise<void> | undefined;

  return {
    stop: () => {
      if (stopping === undefined) {
        worklet.port.postMessage("stop", []);
        stopping = stopped.promise.then(() => {
          source.disconnect();
          return release();
        });
      }
      return stopping;
    },
    level: () => {
      if (stopping !== undefined) return 0;
      analyser.getFloatTimeDomainData(samples);
      return inputLevel(samples);
    },
  };
};
