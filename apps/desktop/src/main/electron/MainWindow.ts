import { once } from "node:events";
import * as NodeURL from "node:url";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Electron from "electron";

import type { UpdateSnapshot } from "../../shared/updates.ts";
import { UPDATE_STATE } from "../../shared/channels.ts";
import { AppPaths } from "../app/AppPaths.ts";
import type { WindowSize } from "../app/Headless.ts";

/** An offscreen window never shows on the desktop. It may take any size. */
type WindowMode = "visible" | { readonly offscreen: WindowSize };

export const captionOverlay = (symbolColor: string) => ({
  color: "#01000000",
  symbolColor,
  height: 40,
});

export class MainWindow extends Context.Service<
  MainWindow,
  {
    /** Creates the window and resolves once the renderer has loaded. Call it after the app is ready. */
    readonly open: (mode: WindowMode) => Effect.Effect<Electron.BrowserWindow>;
    readonly sendUpdate: (state: UpdateSnapshot) => void;
    readonly focus: Effect.Effect<void>;
    /** True when an IPC message comes from the top frame of the hub's own window. */
    readonly isTrustedSender: (event: Electron.IpcMainInvokeEvent) => boolean;
  }
>()("@rofoundry/desktop/electron/MainWindow") {
  /** `devServerUrl` is the Vite dev server in development, and absent in a built app. */
  static readonly layer = (options: { readonly devServerUrl: Option.Option<string> }) =>
    Layer.effect(
      MainWindow,
      Effect.gen(function* () {
        const paths = yield* AppPaths;
        const isDev = Option.isSome(options.devServerUrl);
        if (process.platform === "win32" && isDev) {
          Electron.app.setAppUserModelId("studio.trioforge.rofoundry.dev");
        }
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
          const dark = Electron.nativeTheme.shouldUseDarkColors;
          const window = new Electron.BrowserWindow({
            ...(mode === "visible"
              ? { width: 1280, height: 800, minWidth: 960, minHeight: 600 }
              : mode.offscreen),
            show: false,
            backgroundColor: dark ? "#000000" : "#ffffff",
            ...(process.platform === "win32"
              ? {
                  icon: isDev ? paths.devIconPath : paths.iconPath,
                  titleBarStyle: "hidden",
                  titleBarOverlay: captionOverlay(dark ? "#fafafa" : "#131313"),
                }
              : {}),
            title: "Rofoundry",
            autoHideMenuBar: true,
            webPreferences: {
              offscreen: mode !== "visible",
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
          const isRenderer = (
            contents: Electron.WebContents | null,
            frame: { readonly isMainFrame: boolean; readonly requestingUrl?: string | undefined },
          ) =>
            contents === current?.webContents &&
            frame.isMainFrame &&
            frame.requestingUrl === rendererUrl;
          window.webContents.session.setPermissionRequestHandler(
            (contents, permission, callback, details) =>
              callback(
                permission !== "media" ||
                  ("mediaTypes" in details &&
                    details.mediaTypes?.join() === "audio" &&
                    isRenderer(contents, details)),
              ),
          );
          window.webContents.session.setPermissionCheckHandler(
            (contents, permission, _origin, details) =>
              permission !== "media" ||
              (details.mediaType === "audio" && isRenderer(contents, details)),
          );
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

        const sendUpdate = (state: UpdateSnapshot) => {
          if (current && !current.isDestroyed() && current.webContents.getURL() === rendererUrl)
            current.webContents.send(UPDATE_STATE, state);
        };
        return MainWindow.of({ open, focus, isTrustedSender, sendUpdate });
      }),
    );
}
