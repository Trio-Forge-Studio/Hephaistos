import { connect } from "@hephaistos/contracts/client";
import { StagingInput, type StagingResult } from "@hephaistos/contracts/ipc";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Electron from "electron";

import type { DesktopBootstrap } from "../../shared/bootstrap.ts";
import {
  UPDATE_STATE,
  CHECK_UPDATE,
  RESTART_UPDATE,
  BOOTSTRAP,
  CHOOSE_FOLDER,
  ACCEPT_STAGING,
  SET_CAPTION_COLOR,
} from "../../shared/channels.ts";
import { DesktopUpdates } from "../electron/DesktopUpdates.ts";
import { ElectronApp } from "../electron/ElectronApp.ts";
import { MainWindow, captionOverlay } from "../electron/MainWindow.ts";
import { readKey, writeKey } from "../publishing/Keys.ts";
import { AppPaths } from "./AppPaths.ts";
import * as Backend from "./Backend.ts";
import * as Smoke from "./Smoke.ts";

const run = Backend.supervise((ready) =>
  Effect.gen(function* () {
    const app = yield* ElectronApp;
    const mainWindow = yield* MainWindow;
    const paths = yield* AppPaths;
    const smoke = yield* Config.option(Config.NonEmptyString("HEPHAISTOS_SMOKE_DIR"));
    const splash = yield* Effect.acquireRelease(
      Latch.make(Option.isNone(smoke)),
      (gate) => gate.open,
    );
    const runWithContext = Effect.runPromiseWith(yield* Effect.context());
    const updates = yield* DesktopUpdates;
    let uploads = 0;
    const activity = Effect.gen(function* () {
      const { connection } = yield* ready;
      const client = yield* connect(connection);
      return Option.getOrUndefined(yield* Stream.runHead(client.watchThreadActivity()));
    }).pipe(
      Effect.scoped,
      Effect.timeout("5 seconds"),
      Effect.orElseSucceed(() => undefined),
    );
    const bootstrap = Effect.map(ready, ({ connection }): DesktopBootstrap => ({
      connection,
      appVersion: app.version,
      electronVersion: app.versions.electron,
      chromeVersion: app.versions.chrome,
    }));

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        Electron.ipcMain.handle(UPDATE_STATE, (event) => {
          if (mainWindow.isTrustedSender(event)) mainWindow.sendUpdate(updates.snapshot());
        });
        Electron.ipcMain.handle(CHECK_UPDATE, (event) => {
          if (mainWindow.isTrustedSender(event)) updates.check();
        });
        Electron.ipcMain.handle(RESTART_UPDATE, async (event) => {
          if (!mainWindow.isTrustedSender(event)) return;
          const owner = Electron.BrowserWindow.fromWebContents(event.sender);
          if (!owner) return;
          const restarted = await updates.requestRestart(
            () => runWithContext(activity),
            () => {
              if (uploads || !mainWindow.isTrustedSender(event)) return false;
              owner.close();
              return true;
            },
          );
          if (restarted === false && !owner.isDestroyed()) {
            await Electron.dialog.showMessageBox(owner, {
              type: "info",
              message: "Hephaistos can't restart yet.",
              detail: "Wait for all agents and staging uploads to finish, then try again.",
            });
          }
        });
        Electron.ipcMain.handle(BOOTSTRAP, (event) => {
          if (!mainWindow.isTrustedSender(event)) return undefined;
          return runWithContext(
            Effect.andThen(splash.await, bootstrap).pipe(Effect.withSpan("Desktop.bootstrap")),
          );
        });
        Electron.ipcMain.handle(
          ACCEPT_STAGING,
          async (event, input: unknown): Promise<StagingResult> => {
            const owner = Electron.BrowserWindow.fromWebContents(event.sender);
            if (!mainWindow.isTrustedSender(event) || !owner || !Schema.is(StagingInput)(input)) {
              return { ok: false, message: "Check the staging universe and place IDs." };
            }
            const { publish } = await runWithContext(ready);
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
            const waitForUpload = (e: Electron.Event) => e.preventDefault();
            uploads++;
            owner.on("close", waitForUpload);
            Electron.app.on("before-quit", waitForUpload);
            try {
              return await runWithContext(
                Effect.gen(function* () {
                  const apiKey = input.apiKey || (yield* readKey(project));
                  const result = yield* publish({ ...input, apiKey });
                  if (result.ok && input.apiKey) {
                    yield* writeKey({ ...project, apiKey }).pipe(
                      Effect.catch(() =>
                        Effect.sync(() =>
                          Electron.dialog.showErrorBox(
                            "Staging published",
                            "The upload succeeded but the key could not be saved. Re-enter it for your next upload.",
                          ),
                        ),
                      ),
                    );
                  }
                  return result;
                }).pipe(
                  Effect.catch((error) =>
                    Effect.succeed({ ok: false as const, message: error.message }),
                  ),
                ),
              );
            } finally {
              uploads--;
              owner.off("close", waitForUpload);
              Electron.app.off("before-quit", waitForUpload);
            }
          },
        );
        Electron.ipcMain.handle(SET_CAPTION_COLOR, (event, color: unknown) => {
          if (
            process.platform !== "win32" ||
            !mainWindow.isTrustedSender(event) ||
            typeof color !== "string" ||
            !/^#[0-9a-f]{6}$/i.test(color)
          )
            return;
          Electron.BrowserWindow.fromWebContents(event.sender)?.setTitleBarOverlay(
            captionOverlay(color),
          );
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
          Electron.ipcMain.removeHandler(UPDATE_STATE);
          Electron.ipcMain.removeHandler(CHECK_UPDATE);
          Electron.ipcMain.removeHandler(RESTART_UPDATE);
          Electron.ipcMain.removeHandler(BOOTSTRAP);
          Electron.ipcMain.removeHandler(ACCEPT_STAGING);
          Electron.ipcMain.removeHandler(SET_CAPTION_COLOR);
          Electron.ipcMain.removeHandler(CHOOSE_FOLDER);
        }),
    );

    const mode =
      Option.isSome(smoke) && !process.argv.includes("--headed") ? "offscreen" : "visible";
    const window = yield* Effect.uninterruptible(mainWindow.open(mode));
    if (Option.isSome(smoke)) {
      yield* Smoke.checkSplash(window, smoke.value);
      yield* splash.open;
      const { pid } = yield* ready;
      return yield* Smoke.run(window, smoke.value, pid);
    }
    return yield* Effect.never;
  }),
);

export const program = Effect.gen(function* () {
  const app = yield* ElectronApp;
  const mainWindow = yield* MainWindow;
  yield* app.onSecondInstance(mainWindow.focus);
  const updates = yield* DesktopUpdates;
  yield* run.pipe(Effect.raceFirst(app.allWindowsClosed));
  updates.afterShutdown();
}).pipe(Effect.scoped);
