import * as NodeURL from "node:url";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Electron from "electron";

import { AppPaths } from "../app/AppPaths.ts";

export const captionOverlay = (dimmed: boolean) => ({
  color: "#01000000",
  symbolColor: dimmed ? "#898a90" : "#f3f1ed",
  height: 40,
});

export class MainWindow extends Context.Service<
  MainWindow,
  {
    /** Creates the window and resolves once the renderer has loaded. Call it after the app is ready. */
    readonly open: Effect.Effect<Electron.BrowserWindow>;
    readonly focus: Effect.Effect<void>;
    /** True when an IPC message comes from the top frame of the hub's own window. */
    readonly isTrustedSender: (event: Electron.IpcMainInvokeEvent) => boolean;
  }
>()("@hephaistos/desktop/electron/MainWindow") {
  /** `devServerUrl` is the Vite dev server in development, and absent in a built app. */
  static readonly layer = (options: { readonly devServerUrl: Option.Option<string> }) =>
    Layer.effect(
      MainWindow,
      Effect.gen(function* () {
        const paths = yield* AppPaths;
        let current: Electron.BrowserWindow | undefined;

        const rendererUrl = Option.getOrElse(
          options.devServerUrl,
          () => NodeURL.pathToFileURL(paths.rendererIndexPath).href,
        );

        const open = Effect.promise(async () => {
          if (current !== undefined) {
            await current.loadURL(rendererUrl);
            return current;
          }
          const window = new Electron.BrowserWindow({
            width: 1280,
            height: 800,
            minWidth: 960,
            minHeight: 600,
            show: false,
            backgroundColor: "#141518",
            ...(process.platform === "win32"
              ? { titleBarStyle: "hidden", titleBarOverlay: captionOverlay(false) }
              : {}),
            title: "Hephaistos",
            autoHideMenuBar: true,
            webPreferences: {
              preload: paths.preloadPath,
              contextIsolation: true,
              sandbox: true,
              nodeIntegration: false,
            },
          });
          current = window;
          window.once("closed", () => {
            current = undefined;
          });
          // The hub is the only page this window shows. Links open nothing until a feature needs them.
          window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
          window.webContents.on("will-redirect", (event) => event.preventDefault());
          window.webContents.on("will-navigate", (event, url) => {
            if (url !== rendererUrl) event.preventDefault();
          });
          window.once("ready-to-show", () => window.show());
          await window.loadURL(rendererUrl);
          return window;
        }).pipe(Effect.withSpan("MainWindow.open"));

        const focus = Effect.sync(() => {
          if (current === undefined) return;
          if (current.isMinimized()) current.restore();
          current.focus();
        });

        const isTrustedSender = (event: Electron.IpcMainInvokeEvent) =>
          current !== undefined &&
          event.sender === current.webContents &&
          event.senderFrame === current.webContents.mainFrame &&
          event.senderFrame.url === rendererUrl;

        return MainWindow.of({ open, focus, isTrustedSender });
      }),
    );
}
