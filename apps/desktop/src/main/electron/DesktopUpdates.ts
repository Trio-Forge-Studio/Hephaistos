import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { app } from "electron";
import { NsisUpdater } from "electron-updater";

import { startUpdates, updatesEnabled } from "../app/Updates.ts";
import { ElectronApp } from "./ElectronApp.ts";
import { MainWindow } from "./MainWindow.ts";

export class DesktopUpdates extends Context.Service<
  DesktopUpdates,
  ReturnType<typeof startUpdates>
>()("@hephaistos/desktop/electron/DesktopUpdates") {
  static readonly layer = Layer.effect(
    DesktopUpdates,
    Effect.gen(function* () {
      const electron = yield* ElectronApp;
      const window = yield* MainWindow;
      yield* electron.whenReady;
      const enabled = updatesEnabled({
        platform: process.platform,
        packaged: app.isPackaged,
        dev: !!process.env["HEPHAISTOS_DEV_SERVER_URL"],
        smoke: !!process.env["HEPHAISTOS_SMOKE_DIR"],
      });
      if (!enabled) return startUpdates(undefined, window.sendUpdate);
      const updater = new NsisUpdater();
      updater.disableWebInstaller = true;
      updater.logger = null;
      return yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = startUpdates(updater, window.sendUpdate);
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
