import { join } from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { app } from "electron";
import { NsisUpdater } from "electron-updater";

import { isUpdateTrack, type UpdateTrack } from "../../shared/updates.ts";
import { AppPaths } from "../app/AppPaths.ts";
import { defaultTrack, startUpdates, updatesEnabled } from "../app/Updates.ts";
import { ElectronApp } from "./ElectronApp.ts";
import { MainWindow } from "./MainWindow.ts";

export class DesktopUpdates extends Context.Service<
  DesktopUpdates,
  ReturnType<typeof startUpdates>
>()("@rofoundry/desktop/electron/DesktopUpdates") {
  static readonly layer = Layer.effect(
    DesktopUpdates,
    Effect.gen(function* () {
      const electron = yield* ElectronApp;
      const window = yield* MainWindow;
      yield* electron.whenReady;
      const enabled = updatesEnabled({
        platform: process.platform,
        packaged: app.isPackaged,
        dev: !!process.env["ROFOUNDRY_DEV_SERVER_URL"],
        smoke: !!process.env["ROFOUNDRY_SMOKE_DIR"],
      });
      const fs = yield* FileSystem.FileSystem;
      const file = join((yield* AppPaths).dataDirectory, "update-track");
      const saved = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
      const track = isUpdateTrack(saved) ? saved : defaultTrack(electron.version);
      const run = Effect.runPromiseWith(yield* Effect.context());
      const save = (next: UpdateTrack) =>
        run(
          fs
            .writeFileString(file + ".tmp", next)
            .pipe(Effect.andThen(fs.rename(file + ".tmp", file))),
        );
      if (!enabled) return startUpdates(undefined, window.sendUpdate, track, save);
      const updater = new NsisUpdater();
      updater.disableWebInstaller = true;
      updater.logger = null;
      return yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = startUpdates(updater, window.sendUpdate, track, save);
          updater.on("download-progress", controller.progress);
          return controller;
        }),
        (controller) =>
          Effect.sync(() => {
            updater.off("download-progress", controller.progress);
            controller.stop();
          }),
      );
    }),
  );
}
