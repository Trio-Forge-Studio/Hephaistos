import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";

import {
  type Connection,
  ProjectId,
  ServerInfo,
  stagingRequest,
  TargetId,
  ThreadId,
} from "./ipc.ts";
import { providerCalls, ModelId } from "./providers.ts";

export {
  Connection,
  ProjectId,
  PublishCommand,
  PublishReply,
  ServerInfo,
  StagingInput,
  StagingResult,
  ThreadId,
} from "./ipc.ts";
export * from "./providers.ts";

export const ProjectEmoji = Schema.String.check(
  Schema.isPattern(/^(?:\p{RGI_Emoji}|[\p{Emoji}&&\p{Extended_Pictographic}])$/v),
);

export const ProjectIcon = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("automatic") }),
  Schema.Struct({ kind: Schema.Literal("emoji"), value: ProjectEmoji }),
  Schema.Struct({
    kind: Schema.Literal("lucide"),
    name: Schema.String.check(Schema.isPattern(/^[A-Z][A-Za-z0-9]{0,79}$/)),
    color: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^#[a-fA-F0-9]{6}$/))),
  }),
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

export const Review = Schema.Struct({
  ...stagingRequest,
  diff: Schema.String,
  universeId: Schema.String,
  placeId: Schema.String,
});
export type Review = typeof Review.Type;
export const Publication = Schema.Struct({
  version: Schema.Int,
  commit: stagingRequest.commit,
  placeId: TargetId,
  acceptedAt: Schema.String,
});
export const ReviewStatus = Schema.Struct({
  pending: Schema.NullOr(Review),
  last: Schema.NullOr(Publication),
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

export const RPC_PATH = "/rpc";
export const rpcUrl = ({ port }: Connection) => `ws://127.0.0.1:${port}${RPC_PATH}`;
