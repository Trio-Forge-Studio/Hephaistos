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

export const Hub = RpcGroup.make(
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
