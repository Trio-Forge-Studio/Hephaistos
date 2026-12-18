import * as Schema from "effect/Schema";

export const Connection = Schema.Struct({
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  token: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type Connection = typeof Connection.Type;

/** Parts of an open story bundle, read with `Authorization: Bearer <token>`. */
export const STORY_PATH = "/stories";
export const storyUrl = ({ port }: Connection, bundle: string, file: string) =>
  `http://127.0.0.1:${port}${STORY_PATH}/${bundle}/${file}`;

export const ServerInfo = Schema.Struct({
  nodeVersion: Schema.String,
  sqliteVersion: Schema.String,
  dataDirectory: Schema.String,
  databasePath: Schema.String,
  linuxProjects: Schema.optionalKey(Schema.String),
});

export const ProjectId = Schema.String.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;

export const generationProviders = ["openai", "elevenlabs"] as const;
export const GenerationProvider = Schema.Literals(generationProviders);
export type GenerationProvider = typeof GenerationProvider.Type;
const keyProject = ProjectId.check(Schema.isUUID());
const secret = Schema.String.check(Schema.isPattern(/^[!-~]+$/), Schema.isMaxLength(4096));
export const ApiKeySettings = Schema.Struct({
  projectId: Schema.NullOr(keyProject),
  change: Schema.optionalKey(
    Schema.Struct({
      provider: GenerationProvider,
      apiKey: Schema.NullOr(secret),
    }),
  ),
});
export type ApiKeySettings = typeof ApiKeySettings.Type;
export const ElevenLabsConnection = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("connect"),
    id: Schema.String.check(Schema.isUUID()),
    projectId: Schema.NullOr(keyProject),
  }),
  Schema.Struct({ action: Schema.Literal("cancel"), id: Schema.String.check(Schema.isUUID()) }),
]);
export type ElevenLabsConnection = typeof ElevenLabsConnection.Type;
export type ConnectionResult = { ok: true } | { ok: false; message: string };
export type KeySource = "default" | "override" | "missing";
export type ApiKeyStatus =
  | { ok: true; sources: Record<GenerationProvider, KeySource> }
  | { ok: false };

export const GenerationKeyRequest = Schema.Struct({
  type: Schema.Literal("generation-key"),
  nonce: Schema.String.check(Schema.isUUID()),
  projectId: keyProject,
  provider: GenerationProvider,
});
export const GenerationKeyReply = Schema.Struct({
  type: Schema.Literal("generation-key-result"),
  nonce: Schema.String.check(Schema.isUUID()),
  result: Schema.Union([
    Schema.Struct({ ok: Schema.Literal(true), apiKey: Schema.NullOr(secret) }),
    Schema.Struct({ ok: Schema.Literal(false) }),
  ]),
});

/** The server asks the desktop to read, save or remove the encrypted cloud session token. */
export const CloudSessionRequest = Schema.Struct({
  type: Schema.Literal("cloud-session"),
  nonce: Schema.String.check(Schema.isUUID()),
  origin: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  action: Schema.Literals(["read", "write", "remove"]),
  token: Schema.optionalKey(secret),
});
export type CloudSessionRequest = typeof CloudSessionRequest.Type;
export const CloudSessionReply = Schema.Struct({
  type: Schema.Literal("cloud-session-result"),
  nonce: Schema.String.check(Schema.isUUID()),
  result: Schema.Union([
    Schema.Struct({ ok: Schema.Literal(true), token: Schema.NullOr(secret) }),
    Schema.Struct({ ok: Schema.Literal(false) }),
  ]),
});
export type CloudSessionReply = typeof CloudSessionReply.Type;

export const ThreadId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ThreadId"));
export type ThreadId = typeof ThreadId.Type;

export const TargetId = Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,18}$/));
export const PublishTarget = Schema.Literals(["staging", "live"]);
export type PublishTarget = typeof PublishTarget.Type;
export const publicationRequest = {
  target: PublishTarget,
  projectId: ProjectId,
  threadId: ThreadId,
  requestId: Schema.String.check(Schema.isUUID()),
  commit: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/)),
};

export const PublishInput = Schema.Struct({
  ...publicationRequest,
  universeId: TargetId,
  placeId: TargetId,
  apiKey: Schema.String,
});
export type PublishInput = typeof PublishInput.Type;

export const PublishResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), version: Schema.Int }),
  Schema.Struct({ ok: Schema.Literal(false), message: Schema.String }),
]);
export type PublishResult = typeof PublishResult.Type;

export const PublishCommand = Schema.Struct({
  type: Schema.Literal("publish"),
  nonce: Schema.String,
  input: PublishInput,
});

export const PublishReply = Schema.Struct({
  type: Schema.Literal("result"),
  nonce: Schema.String,
  result: PublishResult,
});

export const AssetUploadInput = Schema.Struct({
  projectId: ProjectId,
  assetId: Schema.String.check(Schema.isUUID()),
  version: Schema.Int.check(Schema.isGreaterThan(0)),
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(96)),
  kind: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  creatorType: Schema.Literals(["user", "group"]),
  creatorId: TargetId,
  apiKey: Schema.String.check(Schema.isPattern(/^[!-~]*$/)),
});
export type AssetUploadInput = typeof AssetUploadInput.Type;

export const AssetUploadResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), robloxId: Schema.String }),
  Schema.Struct({ ok: Schema.Literal(false), message: Schema.String }),
]);
export type AssetUploadResult = typeof AssetUploadResult.Type;

export const AssetUploadCommand = Schema.Struct({
  type: Schema.Literal("upload-asset"),
  nonce: Schema.String.check(Schema.isUUID()),
  input: AssetUploadInput,
});

export const AssetUploadReply = Schema.Struct({
  type: Schema.Literal("asset-upload-result"),
  nonce: Schema.String.check(Schema.isUUID()),
  result: AssetUploadResult,
});
