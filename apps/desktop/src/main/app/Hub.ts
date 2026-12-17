import {
  AssetUploadInput,
  ApiKeySettings,
  ElevenLabsConnection,
  PublishInput,
  type AssetUploadResult,
  type PublishResult,
} from "@rofoundry/contracts/ipc";
import {
  assetConfirmation,
  confirmation,
  confirmUpload,
  uploadWithProjectKey,
} from "../publishing/Approval.ts";
import * as Deferred from "effect/Deferred";
import * as Engines from "./Engines.ts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import { isUpdateTrack } from "../../shared/updates.ts";
import type { DesktopBootstrap } from "../../shared/bootstrap.ts";
import {
  SYSTEM_LANGUAGES,
  UPDATE_STATE,
  CHECK_UPDATE,
  SET_UPDATE_TRACK,
  RESTART_UPDATE,
  LIST_WSL,
  SWITCH_ENGINE,
  BOOTSTRAP,
  CHOOSE_FOLDER,
  ACCEPT_PUBLICATION,
  ACCEPT_ASSET_UPLOAD,
  API_KEY_SETTINGS,
  CONNECT_ELEVENLABS,
  SET_BADGE,
  SET_CAPTION_COLOR,
} from "../../shared/channels.ts";
import { DesktopUpdates } from "../electron/DesktopUpdates.ts";
import { ElectronApp } from "../electron/ElectronApp.ts";
import { MainWindow, captionOverlay } from "../electron/MainWindow.ts";
import { serveStoriesFrom } from "../electron/StoryProtocol.ts";
import { AppPaths } from "./AppPaths.ts";
import * as Backend from "./Backend.ts";
import { settings as apiKeySettings } from "./GenerationKeys.ts";
import { makeConnection } from "./ElevenLabs.ts";
import * as Headless from "./Headless.ts";
import * as Smoke from "./Smoke.ts";

const Badge = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  image: Schema.NullOr(Schema.String.check(Schema.isStartingWith("data:image/png;base64,"))),
  attention: Schema.Boolean,
});

const run = (
  ready: Effect.Effect<Backend.Server, Backend.ServerError>,
  distro: string | null,
  engineError: string | null,
) =>
  Effect.gen(function* () {
    const next = yield* Deferred.make<string | null | undefined>();
    const app = yield* ElectronApp;
    const mainWindow = yield* MainWindow;
    const paths = yield* AppPaths;
    const elevenLabs = yield* Effect.acquireRelease(
      Effect.sync(() => makeConnection(paths.dataDirectory)),
      (connection) => Effect.promise(connection.cancel),
    );
    const smoke = yield* Config.option(Config.NonEmptyString("ROFOUNDRY_SMOKE_DIR"));
    const splash = yield* Effect.acquireRelease(
      Latch.make(Option.isNone(smoke)),
      (gate) => gate.open,
    );
    const runWithContext = Effect.runPromiseWith(yield* Effect.context());
    const updates = yield* DesktopUpdates;
    let uploads = 0;
    const trackUpload = <A>(action: Effect.Effect<A>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          uploads++;
        }),
        () => action,
        () =>
          Effect.sync(() => {
            uploads--;
          }),
      );
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        serveStoriesFrom(() => runWithContext(Effect.map(ready, ({ connection }) => connection))),
      ),
      () => Effect.sync(() => serveStoriesFrom(undefined)),
    );
    const bootstrap = Effect.map(ready, ({ connection }): DesktopBootstrap => ({
      connection,
      distro,
      engineError,
      appVersion: app.version,
      electronVersion: app.versions.electron,
      chromeVersion: app.versions.chrome,
    }));

    const systemLanguages = (event: Electron.IpcMainEvent) => {
      event.returnValue =
        mainWindow.isTrustedSender(event) && Option.isNone(smoke)
          ? Electron.app.getPreferredSystemLanguages()
          : ["en-US"];
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        Electron.ipcMain.on(SYSTEM_LANGUAGES, systemLanguages);
        Electron.ipcMain.handle(UPDATE_STATE, (event) => {
          if (mainWindow.isTrustedSender(event)) mainWindow.sendUpdate(updates.snapshot());
        });
        Electron.ipcMain.handle(
          SET_UPDATE_TRACK,
          (event, track: unknown) =>
            mainWindow.isTrustedSender(event) && isUpdateTrack(track) && updates.setTrack(track),
        );
        Electron.ipcMain.handle(CHECK_UPDATE, (event) => {
          if (mainWindow.isTrustedSender(event)) updates.check();
        });
        Electron.ipcMain.handle(RESTART_UPDATE, async (event) => {
          if (!mainWindow.isTrustedSender(event)) return;
          const owner = Electron.BrowserWindow.fromWebContents(event.sender);
          if (!owner) return;
          const action = updates.requestRestart(uploads);
          if (action === "restart") Deferred.doneUnsafe(next, Effect.undefined);
          if (action === "uploading") {
            await Electron.dialog.showMessageBox(owner, {
              type: "info",
              message: "Rofoundry can't restart yet.",
              detail: "Wait for the upload to finish, then try again.",
            });
          }
        });
        Electron.ipcMain.handle(LIST_WSL, (event) => {
          if (!mainWindow.isTrustedSender(event)) return [];
          return runWithContext(Engines.distributions.pipe(Effect.orElseSucceed(() => [])));
        });
        Electron.ipcMain.handle(SWITCH_ENGINE, (event, target: unknown) => {
          if (!mainWindow.isTrustedSender(event) || uploads > 0 || elevenLabs.busy()) return false;
          return runWithContext(
            Effect.gen(function* () {
              if (target !== null) {
                const names = yield* Engines.distributions.pipe(
                  Effect.orElseSucceed(() => Array<string>()),
                );
                if (typeof target !== "string" || !names.includes(target)) return false;
              }
              if (uploads || elevenLabs.busy()) return false;
              return yield* Deferred.succeed(next, target);
            }),
          );
        });
        Electron.ipcMain.handle(BOOTSTRAP, (event) => {
          if (!mainWindow.isTrustedSender(event)) return undefined;
          return runWithContext(
            Effect.andThen(splash.await, bootstrap).pipe(Effect.withSpan("Desktop.bootstrap")),
          );
        });
        Electron.ipcMain.handle(
          ACCEPT_PUBLICATION,
          (event, input: unknown): PublishResult | Promise<PublishResult> => {
            const owner = Electron.BrowserWindow.fromWebContents(event.sender);
            if (!mainWindow.isTrustedSender(event) || !owner || !Schema.is(PublishInput)(input)) {
              return {
                ok: false,
                message: "Check the publication target, universe and place IDs.",
              };
            }
            return runWithContext(
              Effect.flatMap(ready, ({ publish }) =>
                trackUpload(
                  confirmUpload(
                    owner,
                    () => Electron.dialog.showMessageBox(owner, confirmation(input)),
                    "Publication cancelled.",
                    uploadWithProjectKey(
                      paths.dataDirectory,
                      input,
                      publish,
                      Effect.sync(() =>
                        Electron.dialog.showErrorBox(
                          "Published to " + input.target,
                          "The upload succeeded but the key could not be saved. Re-enter it for your next upload.",
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        );
        Electron.ipcMain.handle(
          ACCEPT_ASSET_UPLOAD,
          (event, input: unknown): AssetUploadResult | Promise<AssetUploadResult> => {
            if (!mainWindow.isTrustedSender(event))
              return { ok: false, message: "Open the asset library to approve an upload." };
            const owner = Electron.BrowserWindow.fromWebContents(event.sender);
            const request = Schema.decodeUnknownOption(AssetUploadInput)(input);
            if (!owner || Option.isNone(request)) {
              return {
                ok: false,
                message: "Check the asset version, Roblox creator ID and Open Cloud key.",
              };
            }
            return runWithContext(
              Effect.flatMap(ready, ({ uploadAsset }) =>
                trackUpload(
                  confirmUpload(
                    owner,
                    () => Electron.dialog.showMessageBox(owner, assetConfirmation(request.value)),
                    "Asset upload cancelled.",
                    uploadWithProjectKey(
                      paths.dataDirectory,
                      request.value,
                      uploadAsset,
                      Effect.sync(() =>
                        Electron.dialog.showErrorBox(
                          "Asset uploaded to Roblox",
                          "The upload succeeded but the key could not be saved. Re-enter it for your next upload.",
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        );
        Electron.ipcMain.handle(API_KEY_SETTINGS, (event, input: unknown) => {
          if (!mainWindow.isTrustedSender(event) || !Schema.is(ApiKeySettings)(input))
            return { ok: false };
          if (input.change?.provider === "elevenlabs" && elevenLabs.busy()) return { ok: false };
          return runWithContext(apiKeySettings(paths.dataDirectory, input));
        });
        Electron.ipcMain.handle(CONNECT_ELEVENLABS, (event, input: unknown) => {
          if (!mainWindow.isTrustedSender(event) || !Schema.is(ElevenLabsConnection)(input))
            return { ok: false, message: "Invalid ElevenLabs connection request." };
          return elevenLabs.handle(input);
        });
        Electron.ipcMain.handle(SET_BADGE, (event, input: unknown) => {
          if (!mainWindow.isTrustedSender(event) || !Schema.is(Badge)(input)) return;
          const window = Electron.BrowserWindow.fromWebContents(event.sender);
          if (!window) return;
          const { count, image, attention } = input;
          if (process.platform === "win32") {
            window.setOverlayIcon(
              count > 0 && image ? Electron.nativeImage.createFromDataURL(image) : null,
              `${count} unread agent alert${count === 1 ? "" : "s"}`,
            );
          } else Electron.app.setBadgeCount(count);
          if (attention || count === 0) window.flashFrame(count > 0);
        });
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
          Electron.ipcMain.off(SYSTEM_LANGUAGES, systemLanguages);
          Electron.ipcMain.removeHandler(UPDATE_STATE);
          Electron.ipcMain.removeHandler(SET_UPDATE_TRACK);
          Electron.ipcMain.removeHandler(CHECK_UPDATE);
          Electron.ipcMain.removeHandler(RESTART_UPDATE);
          Electron.ipcMain.removeHandler(LIST_WSL);
          Electron.ipcMain.removeHandler(SWITCH_ENGINE);
          Electron.ipcMain.removeHandler(BOOTSTRAP);
          Electron.ipcMain.removeHandler(ACCEPT_PUBLICATION);
          Electron.ipcMain.removeHandler(ACCEPT_ASSET_UPLOAD);
          Electron.ipcMain.removeHandler(API_KEY_SETTINGS);
          Electron.ipcMain.removeHandler(CONNECT_ELEVENLABS);
          Electron.ipcMain.removeHandler(SET_BADGE);
          Electron.ipcMain.removeHandler(SET_CAPTION_COLOR);
          Electron.ipcMain.removeHandler(CHOOSE_FOLDER);
        }),
    );

    const headless = yield* Headless.windowSize(
      yield* Config.option(Config.NonEmptyString("ROFOUNDRY_HEADLESS")),
      Electron.app.isPackaged,
    );
    const mode = Option.isSome(headless)
      ? { offscreen: headless.value }
      : Option.isSome(smoke) && !process.argv.includes("--headed")
        ? { offscreen: { width: 1280, height: 800 } }
        : "visible";
    const window = yield* Effect.uninterruptible(mainWindow.open(mode));
    if (Option.isSome(smoke)) {
      yield* Smoke.checkSplash(window, smoke.value);
      yield* splash.open;
      const { pid } = yield* ready;
      const target = process.env.ROFOUNDRY_SMOKE_WSL;
      if (target && !distro && !engineError) {
        yield* Smoke.selectEngine(window, target);
        return yield* Deferred.await(next);
      }
      return yield* Smoke.run(window, smoke.value, pid);
    }
    return yield* Deferred.await(next);
  });

const workspace = Effect.gen(function* () {
  const settings = yield* Engines.preferences;
  let distro = settings.saved;
  let error: string | null = null;
  while (true) {
    const next = yield* Backend.supervise((ready) => run(ready, distro, error), distro).pipe(
      Effect.catchTag("ServerError", (cause) => {
        if (!distro) return Effect.fail(cause);
        error = "Could not open " + distro + ". " + cause.reason + " Using Windows.";
        return Effect.succeed(null);
      }),
    );
    if (next === undefined) return;
    if (next !== null || distro === null) error = null;
    distro = next;
    yield* settings.write(distro);
  }
});

export const program = Effect.gen(function* () {
  const app = yield* ElectronApp;
  const mainWindow = yield* MainWindow;
  yield* app.onSecondInstance(mainWindow.focus);
  const updates = yield* DesktopUpdates;
  yield* workspace.pipe(Effect.raceFirst(app.allWindowsClosed));
  updates.afterShutdown();
}).pipe(Effect.scoped);
