import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { AppInfo } from "../../shared/contract.ts";
import { ElectronApp } from "../electron/ElectronApp.ts";
import { AppPaths } from "./AppPaths.ts";

export class Diagnostics extends Context.Service<
  Diagnostics,
  {
    readonly appInfo: Effect.Effect<AppInfo>;
  }
>()("@hephaistos/desktop/app/Diagnostics") {
  static readonly layer = Layer.effect(
    Diagnostics,
    Effect.gen(function* () {
      const app = yield* ElectronApp;
      const paths = yield* AppPaths;
      const sql = yield* SqliteClient.SqliteClient;

      const appInfo = Effect.gen(function* () {
        const rows = yield* sql<{ readonly version: string }>`SELECT sqlite_version() AS version`;
        return {
          appVersion: app.version,
          electronVersion: app.versions.electron,
          chromeVersion: app.versions.chrome,
          nodeVersion: app.versions.node,
          sqliteVersion: rows[0]?.version ?? "unknown",
          dataDirectory: paths.dataDirectory,
          databasePath: paths.databasePath,
        };
      }).pipe(Effect.orDie, Effect.withSpan("Diagnostics.appInfo"));

      return Diagnostics.of({ appInfo });
    }),
  );
}
