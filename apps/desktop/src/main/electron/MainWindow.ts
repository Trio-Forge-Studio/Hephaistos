import { once } from "node:events";
import * as NodeURL from "node:url";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Electron from "electron";

import { AppPaths } from "../app/AppPaths.ts";

type WindowMode = "offscreen" | "visible";

export const captionOverlay = (dimmed: boolean) => ({
  color: "#01000000",
  symbolColor: dimmed ? "#898a90" : "#f3f1ed",
  height: 40,
});

export class MainWindow extends Context.Service<
  MainWindow,
  {
    /** Creates the window and resolves once the renderer has loaded. Call it after the app is ready. */
    readonly open: (mode: WindowMode) => Effect.Effect<Electron.BrowserWindow>;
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

        const open = Effect.fn("MainWindow.open")(function* (mode: WindowMode) {
          if (current !== undefined) {
            const window = current;
            yield* Effect.promise(() => window.loadURL(rendererUrl));
            return window;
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
              offscreen: mode === "offscreen",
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
          yield* Effect.promise(() => {
            const firstPaint = once(window, "ready-to-show").then(() => {
              if (mode === "visible") window.show();
            });
            return Promise.all([firstPaint, window.loadURL(rendererUrl)]);
          });
          return window;
        });

        const focus = Effect.sync(() => {
          if (current === undefined || current.webContents.isOffscreen()) return;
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
