import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

export interface AppPathsShape {
  /** Root of everything the hub stores: `%APPDATA%\Hephaistos` unless `HEPHAISTOS_HOME` is set. */
  readonly dataDirectory: string;
  readonly databasePath: string;
  /** Chromium's own profile, kept inside the data directory. */
  readonly electronUserData: string;
  readonly migrationsFolder: string;
  readonly preloadPath: string;
  /** The built renderer, loaded when no dev server URL is given. */
  readonly rendererIndexPath: string;
}

export class AppPaths extends Context.Service<AppPaths, AppPathsShape>()(
  "@hephaistos/desktop/app/AppPaths",
) {}

export const resolveDataDirectory = (input: {
  readonly home: string | undefined;
  readonly appData: string;
}): string => {
  const home = input.home?.trim();
  return home ? NodePath.resolve(home) : NodePath.join(input.appData, "Hephaistos");
};

/** `bundleDirectory` is `dist-electron`, where the main bundle and the preload live. */
export const make = (input: {
  readonly dataDirectory: string;
  readonly bundleDirectory: string;
}): AppPathsShape => ({
  dataDirectory: input.dataDirectory,
  databasePath: NodePath.join(input.dataDirectory, "hephaistos.sqlite"),
  electronUserData: NodePath.join(input.dataDirectory, "electron"),
  migrationsFolder: NodePath.join(input.bundleDirectory, "..", "drizzle"),
  preloadPath: NodePath.join(input.bundleDirectory, "preload.cjs"),
  rendererIndexPath: NodePath.join(input.bundleDirectory, "..", "dist", "index.html"),
});

export const layer = (paths: AppPathsShape) => Layer.succeed(AppPaths, paths);
