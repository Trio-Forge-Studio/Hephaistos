import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

export interface AppPathsShape {
  /** Root of everything the hub stores: `%APPDATA%\Hephaistos` unless `HEPHAISTOS_HOME` is set. */
  readonly dataDirectory: string;
  readonly serverPath: string;
  /** Chromium's own profile, kept inside the data directory. */
  readonly electronUserData: string;
  readonly preloadPath: string;
  readonly iconPath: string;
  readonly devIconPath: string;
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
  electronUserData: NodePath.join(input.dataDirectory, "electron"),
  serverPath: NodePath.resolve(input.bundleDirectory, "../../server/dist/server.cjs"),
  preloadPath: NodePath.join(input.bundleDirectory, "preload.cjs"),
  iconPath: NodePath.join(input.bundleDirectory, "../resources/icon.ico"),
  devIconPath: NodePath.join(input.bundleDirectory, "../resources/icon-dev.ico"),
  rendererIndexPath: NodePath.join(input.bundleDirectory, "../dist/index.html"),
});

export const layer = (paths: AppPathsShape) => Layer.succeed(AppPaths, paths);
