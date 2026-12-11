import * as Schema from "effect/Schema";

import type { BridgeMethod } from "./channels.ts";

export const AppInfo = Schema.Struct({
  appVersion: Schema.String,
  electronVersion: Schema.String,
  chromeVersion: Schema.String,
  nodeVersion: Schema.String,
  sqliteVersion: Schema.String,
  dataDirectory: Schema.String,
  databasePath: Schema.String,
});
export type AppInfo = typeof AppInfo.Type;

export const ProjectId = Schema.String.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;

export const Project = Schema.Struct({
  id: ProjectId,
  name: Schema.NonEmptyString,
  folder: Schema.NonEmptyString,
  createdAt: Schema.String,
});
export type Project = typeof Project.Type;

/** What each bridge method returns. Main encodes with these, and the renderer decodes with them. */
export const Results = {
  appInfo: AppInfo,
  listProjects: Schema.Array(Project),
} as const satisfies Record<BridgeMethod, Schema.Top>;

export type Result<Method extends BridgeMethod> = (typeof Results)[Method]["Type"];
