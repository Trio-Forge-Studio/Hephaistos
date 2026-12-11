import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";

import type { DesktopBootstrap } from "../../shared/bootstrap.ts";
import { BOOTSTRAP, CHOOSE_FOLDER } from "../../shared/channels.ts";
import { ElectronApp } from "../electron/ElectronApp.ts";
import { MainWindow } from "../electron/MainWindow.ts";
import * as Backend from "./Backend.ts";
import * as Smoke from "./Smoke.ts";

const run = Backend.supervise((connection, pid) =>
  Effect.gen(function* () {
    const app = yield* ElectronApp;
    const mainWindow = yield* MainWindow;
    const bootstrap: DesktopBootstrap = {
      connection,
      appVersion: app.version,
      electronVersion: app.versions.electron,
      chromeVersion: app.versions.chrome,
    };

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        Electron.ipcMain.handle(BOOTSTRAP, (event) => {
          if (!mainWindow.isTrustedSender(event)) return undefined;
          return bootstrap;
        });
        Electron.ipcMain.handle(CHOOSE_FOLDER, async (event) => {
          if (!mainWindow.isTrustedSender(event)) return undefined;
          const owner = Electron.BrowserWindow.fromWebContents(event.sender);
          if (!owner) return undefined;
          const result = await Electron.dialog.showOpenDialog(owner, {
            title: "Choose the parent folder for your game",
            properties: ["openDirectory", "createDirectory"],
          });
          return result.canceled ? undefined : result.filePaths[0];
        });
      }),
      () =>
        Effect.sync(() => {
          Electron.ipcMain.removeHandler(BOOTSTRAP);
          Electron.ipcMain.removeHandler(CHOOSE_FOLDER);
        }),
    );

    const window = yield* mainWindow.open;
    const smoke = yield* Config.option(Config.NonEmptyString("HEPHAISTOS_SMOKE_DIR"));
    if (Option.isSome(smoke)) {
      return yield* Smoke.run(window, smoke.value, pid);
    }
    return yield* Effect.never;
  }),
);

export const program = Effect.gen(function* () {
  const app = yield* ElectronApp;
  const mainWindow = yield* MainWindow;
  yield* app.onSecondInstance(mainWindow.focus);
  yield* app.whenReady;
  yield* run.pipe(Effect.raceFirst(app.allWindowsClosed));
}).pipe(Effect.scoped);
