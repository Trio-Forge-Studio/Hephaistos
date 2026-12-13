import * as Schema from "effect/Schema";
import { TextModel } from "./providers.ts";
import { ThreadId } from "./ipc.ts";

export const AssetKind = Schema.Literals(["thumbnail", "icon", "image", "model", "sound", "music"]);
export type AssetKind = typeof AssetKind.Type;
const generators = ["local", "chatgpt", "openai", "blender", "elevenlabs"] as const;
export const AssetGenerator = Schema.Literals([...generators, "agent"]);
export type AssetGenerator = typeof AssetGenerator.Type;
export const AssetMime = Schema.Literals([
  "image/png",
  "audio/wav",
  "audio/mpeg",
  "model/gltf-binary",
  "model/fbx",
]);
export type AssetMime = typeof AssetMime.Type;
export const AssetId = Schema.String.check(Schema.isUUID());
export const AssetRef = Schema.Struct({
  assetId: AssetId,
  version: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type AssetRef = typeof AssetRef.Type;
export const AssetPrompt = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(2000),
);
export const AssetName = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(96),
  Schema.isPattern(/^[^\r\n]+$/),
);
const request = {
  prompt: AssetPrompt,
  count: Schema.Literals([1, 2, 4, 8]),
  reference: Schema.optionalKey(AssetId),
};
export const AssetRequest = Schema.Union([
  Schema.Struct({
    ...request,
    kind: Schema.Literal("model"),
    generator: Schema.Literal("agent"),
    model: Schema.optionalKey(TextModel),
  }),
  Schema.Struct({
    ...request,
    kind: AssetKind,
    generator: Schema.Literals(generators),
    model: Schema.optionalKey(Schema.Never),
  }),
]);
export type AssetRequest = typeof AssetRequest.Type;
export const AssetFile = Schema.Struct({ data: Schema.NonEmptyString, mime: AssetMime });
export type AssetFile = typeof AssetFile.Type;
export const AssetSample = Schema.Struct({
  id: AssetId,
  kind: AssetKind,
  name: AssetName,
  prompt: AssetPrompt,
  generator: Schema.Union([AssetGenerator, Schema.Literal("meshy")]),
  model: Schema.String,
  seed: Schema.Int,
  mime: AssetMime,
  preview: Schema.String,
  sha256: Schema.String,
  bytes: Schema.Int,
  createdAt: Schema.String,
  threadId: Schema.optionalKey(ThreadId),
  reference: Schema.optionalKey(AssetId),
});
export type AssetSample = typeof AssetSample.Type;
export const AssetRevision = Schema.Struct({
  ...AssetSample.fields,
  version: Schema.Int,
  status: Schema.Literals(["draft", "review", "accepted", "uploaded"]),
  robloxId: Schema.optionalKey(Schema.String),
});
export type AssetRevision = typeof AssetRevision.Type;
export const Asset = Schema.Struct({
  id: AssetId,
  name: AssetName,
  kind: AssetKind,
  favorite: Schema.Boolean,
  revisions: Schema.NonEmptyArray(AssetRevision),
});
export type Asset = typeof Asset.Type;
export const AssetSave = Schema.Struct({
  sampleId: AssetId,
  name: AssetName,
  previous: Schema.optionalKey(AssetRef),
});
export type AssetSave = typeof AssetSave.Type;
