import { providerCalls, ModelId } from "./providers.ts";
export * from "./providers.ts";
import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";

export const ProjectId = Schema.String.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;

export const projectSymbols = [
  "Box",
  "Gamepad2",
  "Rocket",
  "Castle",
  "Crown",
  "Trophy",
  "Gem",
  "Coins",
  "Flame",
  "Zap",
  "Star",
  "Heart",
  "Leaf",
  "Trees",
  "Mountain",
  "Moon",
  "Sun",
  "Snowflake",
  "Cat",
  "Fish",
  "Bird",
  "Ghost",
  "Bot",
  "Bug",
  "Puzzle",
  "Dice5",
  "Car",
  "Flag",
  "Target",
  "WandSparkles",
] as const;
export const ProjectIcon = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("automatic") }),
  Schema.Struct({ kind: Schema.Literal("lucide"), name: Schema.Literals(projectSymbols) }),
  Schema.Struct({
    kind: Schema.Literal("logo"),
    src: Schema.String.check(
      Schema.isMaxLength(32768),
      Schema.isPattern(
        /^data:image\/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABA[A-Za-z0-9+/]+={0,2}$/,
      ),
    ),
  }),
]);
export type ProjectIcon = typeof ProjectIcon.Type;

export const Project = Schema.Struct({
  id: ProjectId,
  name: Schema.NonEmptyString,
  icon: ProjectIcon,
  defaultModel: Schema.NullOr(ModelId),
  folder: Schema.NonEmptyString,
  createdAt: Schema.String,
});
export type Project = typeof Project.Type;

export const projectNameLimit = 255;
export const ProjectSettings = Schema.Struct({
  name: Schema.optionalKey(
    Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(projectNameLimit)),
  ),
  icon: Schema.optionalKey(ProjectIcon),
  defaultModel: Schema.optionalKey(Project.fields.defaultModel),
});
export type ProjectSettings = typeof ProjectSettings.Type;

export const NewProject = Schema.Struct({
  name: Schema.String,
  parentFolder: Schema.String,
});
export type NewProject = typeof NewProject.Type;

export class ProjectError extends Schema.TaggedError<ProjectError>()("ProjectError", {
  reason: Schema.String,
}) {
  override get message() {
    return this.reason;
  }
}

export const ServerInfo = Schema.Struct({
  nodeVersion: Schema.String,
  sqliteVersion: Schema.String,
  dataDirectory: Schema.String,
  databasePath: Schema.String,
});

export const ThreadId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ThreadId"));
export type ThreadId = typeof ThreadId.Type;
export const Thread = Schema.Struct({
  id: ThreadId,
  projectId: ProjectId,
  title: Schema.NonEmptyString,
  defaultModel: Schema.NullOr(ModelId),
  folder: Schema.NonEmptyString,
  branch: Schema.NonEmptyString,
  baseCommit: Schema.NonEmptyString,
  createdAt: Schema.String,
});
export type Thread = typeof Thread.Type;
export const Message = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["user", "assistant", "tool", "file", "cost", "error", "notice"]),
  text: Schema.String,
});
export type Message = typeof Message.Type;

export const Permission = Schema.Struct({
  id: Schema.String,
  tool: Schema.String,
  description: Schema.String,
});
export type Permission = typeof Permission.Type;

export const ThreadHistory = Schema.Struct({
  messages: Schema.Array(Message),
  before: Schema.NullOr(Schema.String),
});
export type ThreadHistory = typeof ThreadHistory.Type;

export const Conversation = Schema.Struct({
  ...ThreadHistory.fields,
  running: Schema.Boolean,
  permission: Schema.NullOr(Permission),
});
export type Conversation = typeof Conversation.Type;

const ConversationUpdate = Schema.Struct({
  ...Conversation.fields,
  append: Schema.String,
});

export class ThreadError extends Schema.TaggedError<ThreadError>()("ThreadError", {
  reason: Schema.String,
}) {
  override get message() {
    return this.reason;
  }
}

export const StudioState = Schema.NullOr(
  Schema.Struct({
    threadId: ThreadId,
    phase: Schema.Literals(["starting", "ready"]),
    pid: Schema.optionalKey(Schema.Int),
    port: Schema.optionalKey(Schema.Int),
    version: Schema.optionalKey(Schema.String),
  }),
);
export type StudioState = typeof StudioState.Type;

const hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/));
const targetId = Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,18}$/));
const request = {
  projectId: ProjectId,
  threadId: ThreadId,
  requestId: Schema.String.check(Schema.isUUID()),
  commit: hash,
};
export const Review = Schema.Struct({
  ...request,
  diff: Schema.String,
  universeId: Schema.String,
  placeId: Schema.String,
});
export type Review = typeof Review.Type;
export const StagingInput = Schema.Struct({
  ...request,
  universeId: targetId,
  placeId: targetId,
  apiKey: Schema.String,
});
export type StagingInput = typeof StagingInput.Type;
export const StagingResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), version: Schema.Int }),
  Schema.Struct({ ok: Schema.Literal(false), message: Schema.String }),
]);
export type StagingResult = typeof StagingResult.Type;
export const Publication = Schema.Struct({
  version: Schema.Int,
  commit: hash,
  placeId: targetId,
  acceptedAt: Schema.String,
});
export const ReviewStatus = Schema.Struct({
  pending: Schema.NullOr(Review),
  last: Schema.NullOr(Publication),
});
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

const thread = { threadId: ThreadId };
const project = { projectId: ProjectId };

export const Hub = RpcGroup.make(
  ...providerCalls,
  Rpc.make("watchReview", {
    payload: thread,
    stream: true,
    success: ReviewStatus,
    error: ThreadError,
  }),
  Rpc.make("declineReview", {
    payload: { ...thread, requestId: Schema.String },
    error: ThreadError,
  }),
  Rpc.make("requestReview", { payload: thread, success: Review, error: ThreadError }),
  Rpc.make("watchStudio", { stream: true, success: StudioState }),
  Rpc.make("openStudio", { payload: thread, error: ThreadError }),
  Rpc.make("closeStudio", { payload: thread, error: ThreadError }),
  Rpc.make("listThreads", { payload: project, success: Schema.Array(Thread), error: ThreadError }),
  Rpc.make("createThread", {
    payload: { ...project, title: Schema.NonEmptyString },
    success: Thread,
    error: ThreadError,
  }),
  Rpc.make("watchThread", {
    payload: thread,
    success: ConversationUpdate,
    stream: true,
    error: ThreadError,
  }),
  Rpc.make("readHistory", {
    payload: { ...thread, before: Schema.NonEmptyString, all: Schema.Boolean },
    success: ThreadHistory,
    error: ThreadError,
  }),
  Rpc.make("sendMessage", {
    payload: { ...thread, prompt: Schema.NonEmptyString, model: Schema.optionalKey(ModelId) },
    error: ThreadError,
  }),
  Rpc.make("interrupt", { payload: thread, error: ThreadError }),
  Rpc.make("respond", {
    payload: { ...thread, requestId: Schema.String, allow: Schema.Boolean },
    error: ThreadError,
  }),
  Rpc.make("serverInfo", { success: ServerInfo }),
  Rpc.make("createProject", { payload: NewProject, success: Project, error: ProjectError }),
  Rpc.make("updateProject", {
    payload: { ...project, settings: ProjectSettings },
    error: ProjectError,
  }),
  Rpc.make("listProjects", { success: Schema.Array(Project) }),
);

export const Connection = Schema.Struct({
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  token: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type Connection = typeof Connection.Type;

export const RPC_PATH = "/rpc";
export const rpcUrl = ({ port }: Connection) => `ws://127.0.0.1:${port}${RPC_PATH}`;
