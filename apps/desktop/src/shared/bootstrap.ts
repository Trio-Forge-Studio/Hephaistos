import { Connection, ServerInfo } from "@hephaistos/contracts/ipc";
import * as Schema from "effect/Schema";

const versions = {
  appVersion: Schema.String,
  electronVersion: Schema.String,
  chromeVersion: Schema.String,
};

export const DesktopBootstrap = Schema.Struct({ connection: Connection, ...versions });
export type DesktopBootstrap = typeof DesktopBootstrap.Type;

export const AppInfo = Schema.Struct({ ...ServerInfo.fields, ...versions });
export type AppInfo = typeof AppInfo.Type;
