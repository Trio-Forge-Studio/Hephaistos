import * as Schema from "effect/Schema";

export const Connection = Schema.Struct({
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  token: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type Connection = typeof Connection.Type;

export const ServerInfo = Schema.Struct({
  nodeVersion: Schema.String,
  sqliteVersion: Schema.String,
  dataDirectory: Schema.String,
  databasePath: Schema.String,
});

export const ProjectId = Schema.String.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;

export const ThreadId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ThreadId"));
export type ThreadId = typeof ThreadId.Type;

export const TargetId = Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,18}$/));
export const stagingRequest = {
  projectId: ProjectId,
  threadId: ThreadId,
  requestId: Schema.String.check(Schema.isUUID()),
  commit: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/)),
};

export const StagingInput = Schema.Struct({
  ...stagingRequest,
  universeId: TargetId,
  placeId: TargetId,
  apiKey: Schema.String,
});
export type StagingInput = typeof StagingInput.Type;

export const StagingResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), version: Schema.Int }),
  Schema.Struct({ ok: Schema.Literal(false), message: Schema.String }),
]);
export type StagingResult = typeof StagingResult.Type;

export const PublishCommand = Schema.Struct({
  type: Schema.Literal("publish"),
  nonce: Schema.String,
  input: StagingInput,
});

export const PublishReply = Schema.Struct({
  type: Schema.Literal("result"),
  nonce: Schema.String,
  result: StagingResult,
});
