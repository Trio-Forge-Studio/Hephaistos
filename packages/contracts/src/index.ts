import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/rpc";

export const ProjectId = Schema.String.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;

export const Project = Schema.Struct({
  id: ProjectId,
  name: Schema.NonEmptyString,
  folder: Schema.NonEmptyString,
  createdAt: Schema.String,
});
export type Project = typeof Project.Type;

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

export const Conversation = Schema.Struct({
  messages: Schema.Array(Message),
  running: Schema.Boolean,
  permission: Schema.NullOr(Permission),
});
export type Conversation = typeof Conversation.Type;

export class ThreadError extends Schema.TaggedError<ThreadError>()("ThreadError", {
  reason: Schema.String,
}) {
  override get message() {
    return this.reason;
  }
}

const thread = { threadId: ThreadId };
const project = { projectId: ProjectId };

export const Hub = RpcGroup.make(
  Rpc.make("listThreads", { payload: project, success: Schema.Array(Thread), error: ThreadError }),
  Rpc.make("createThread", {
    payload: { ...project, title: Schema.NonEmptyString },
    success: Thread,
    error: ThreadError,
  }),
  Rpc.make("watchThread", {
    payload: thread,
    success: Conversation,
    stream: true,
    error: ThreadError,
  }),
  Rpc.make("sendMessage", {
    payload: { ...thread, prompt: Schema.NonEmptyString },
    error: ThreadError,
  }),
  Rpc.make("interrupt", { payload: thread, error: ThreadError }),
  Rpc.make("respond", {
    payload: { ...thread, requestId: Schema.String, allow: Schema.Boolean },
    error: ThreadError,
  }),
  Rpc.make("serverInfo", { success: ServerInfo }),
  Rpc.make("createProject", { payload: NewProject, success: Project, error: ProjectError }),
  Rpc.make("listProjects", { success: Schema.Array(Project) }),
);

export const Connection = Schema.Struct({
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  token: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type Connection = typeof Connection.Type;

export const RPC_PATH = "/rpc";
export const rpcUrl = ({ port }: Connection) => `ws://127.0.0.1:${port}${RPC_PATH}`;
