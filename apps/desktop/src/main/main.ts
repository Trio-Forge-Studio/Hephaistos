import * as NodeFS from "node:fs";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Diagnostics, logFailure } from "@hephaistos/contracts/diagnostics";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Runtime from "effect/Runtime";
import * as Electron from "electron";

import * as AppPaths from "./app/AppPaths.ts";
import * as Hub from "./app/Hub.ts";
import { DesktopUpdates } from "./electron/DesktopUpdates.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { MainWindow } from "./electron/MainWindow.ts";
import { registerStories } from "./electron/StoryProtocol.ts";

Electron.app.once("ready", registerStories);
Electron.protocol.registerSchemesAsPrivileged([
  {
    scheme: "story",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

// Electron reads its name and profile path while it starts, so this part runs before any Effect.
const paths = AppPaths.make({
  dataDirectory: AppPaths.resolveDataDirectory({
    home: process.env["HEPHAISTOS_HOME"],
    appData: Electron.app.getPath("appData"),
  }),
  bundleDirectory: __dirname,
});
NodeFS.mkdirSync(paths.dataDirectory, { recursive: true });
Electron.app.setName("Hephaistos");
Electron.app.setPath("userData", paths.electronUserData);

const layerMainWindow = Layer.unwrap(
  Effect.gen(function* () {
    const devServerUrl = yield* Config.option(Config.NonEmptyString("HEPHAISTOS_DEV_SERVER_URL"));
    return MainWindow.layer({ devServerUrl });
  }),
);

const layerHub = DesktopUpdates.layer.pipe(
  Layer.provideMerge(layerMainWindow),
  Layer.provideMerge(ElectronApp.layer),
  Layer.provideMerge(AppPaths.layer(paths)),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(Diagnostics.layer),
);

// A clean end lets Chromium flush its profile. A failure keeps its exit code.
const teardown: Runtime.Teardown = (exit, _onExit) =>
  Runtime.defaultTeardown(exit, (code) => {
    if (code === 0) Electron.app.quit();
    else Electron.app.exit(code);
  });

// Two hubs on one data directory would write the same database.
if (Electron.app.requestSingleInstanceLock()) {
  Hub.program.pipe(
    Effect.tapCause(logFailure("desktop.failed")),
    Effect.provide(layerHub),
    NodeRuntime.runMain({ teardown, disableErrorReporting: true }),
  );
} else {
  Electron.app.quit();
}
