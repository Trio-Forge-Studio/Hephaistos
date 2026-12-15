import * as Schema from "effect/Schema";
import { TextModel } from "./providers.ts";

export const SPEECH_SAMPLE_RATE = 16_000;

export const SpeechModelId = Schema.Literal("parakeet-unified-en-0.6b");
export type SpeechModelId = typeof SpeechModelId.Type;

export const SpeechModel = Schema.Struct({
  id: SpeechModelId,
  name: Schema.String,
  bytes: Schema.Int,
});
export type SpeechModel = typeof SpeechModel.Type;

export const SpeechModelState = Schema.Union([
  Schema.Struct({ state: Schema.Literal("missing") }),
  Schema.Struct({
    state: Schema.Literal("downloading"),
    received: Schema.Int,
    total: Schema.Int,
  }),
  Schema.Struct({ state: Schema.Literal("ready") }),
  Schema.Struct({ state: Schema.Literal("failed"), message: Schema.String }),
]);
export type SpeechModelState = typeof SpeechModelState.Type;

export const SpeechDevice = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["gpu", "cpu"]),
});
export type SpeechDevice = typeof SpeechDevice.Type;

export const SpeechStatus = Schema.Struct({
  model: SpeechModel,
  download: SpeechModelState,
  device: Schema.NullOr(SpeechDevice),
});
export type SpeechStatus = typeof SpeechStatus.Type;

export const DictationId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("DictationId"));
export type DictationId = typeof DictationId.Type;

export const DictionaryWord = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
export const DictionaryWords = Schema.Array(DictionaryWord).check(Schema.isMaxLength(500));

export const Int16PcmBase64 = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256 * 1024),
  Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
);

export const DictationUpdate = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("listening"), device: SpeechDevice }),
  Schema.Struct({
    kind: Schema.Literal("preview"),
    committed: Schema.String,
    tentative: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("final"), text: Schema.String }),
]);
export type DictationUpdate = typeof DictationUpdate.Type;

export class SpeechError extends Schema.TaggedError<SpeechError>()("SpeechError", {
  reason: Schema.Literals([
    "model-missing",
    "busy",
    "engine",
    "download",
    "unknown-dictation",
    "cleanup",
  ]),
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}

const ComposerText = Schema.String.check(Schema.isMaxLength(20_000));

export const CleanupDictationInput = Schema.Struct({
  transcript: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
  before: ComposerText,
  after: ComposerText,
  words: DictionaryWords,
  model: TextModel,
});
export type CleanupDictationInput = typeof CleanupDictationInput.Type;
