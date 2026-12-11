import { StagingInput, type StagingResult } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import { AppPaths } from "./AppPaths.ts";
import { readKey, writeKey } from "../publishing/Keys.ts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";

import type { DesktopBootstrap } from "../../shared/bootstrap.ts";
import { BOOTSTRAP, CHOOSE_FOLDER, ACCEPT_STAGING } from "../../shared/channels.ts";
import { ElectronApp } from "../electron/ElectronApp.ts";
import { MainWindow } from "../electron/MainWindow.ts";
import * as Backend from "./Backend.ts";
import * as Smoke from "./Smoke.ts";

const run = Backend.supervise((connection, pid, publish) =>
  Effect.gen(function* () {
    const app = yield* ElectronApp;
    const mainWindow = yield* MainWindow;
    const paths = yield* AppPaths;
    const runWithContext = Effect.runPromiseWith(yield* Effect.context());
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
        Electron.ipcMain.handle(
          ACCEPT_STAGING,
          async (event, input: unknown): Promise<StagingResult> => {
            const owner = Electron.BrowserWindow.fromWebContents(event.sender);
            if (!mainWindow.isTrustedSender(event) || !owner || !Schema.is(StagingInput)(input)) {
              return { ok: false, message: "Check the staging universe and place IDs." };
            }
            const choice = await Electron.dialog.showMessageBox(owner, {
              type: "warning",
              buttons: ["Cancel", "Accept"],
              defaultId: 0,
              cancelId: 0,
              title: "Staging publication",
              message: "Publish this commit to your staging place?",
              detail: [
                "Universe " + input.universeId,
                "Place " + input.placeId,
                "Commit " + input.commit,
                "Verify that the destination is a staging place. Accept uploads this version immediately.",
              ].join("\n"),
            });
            if (choice.response !== 1) return { ok: false, message: "Publication cancelled." };
            const project = { dataDirectory: paths.dataDirectory, projectId: input.projectId };
            return runWithContext(
              Effect.gen(function* () {
                if (input.apiKey) yield* writeKey({ ...project, apiKey: input.apiKey });
                const apiKey = yield* readKey(project);
                return yield* publish({ ...input, apiKey });
              }).pipe(
                Effect.catch((error) =>
                  Effect.succeed({ ok: false as const, message: error.message }),
                ),
              ),
            );
          },
        );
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
          Electron.ipcMain.removeHandler(ACCEPT_STAGING);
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
