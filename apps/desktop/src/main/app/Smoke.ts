import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Electron from "electron";

import { AppInfo } from "../../shared/contract.ts";

export class SmokeError extends Schema.TaggedError<SmokeError>()("SmokeError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return `Smoke check failed: ${this.reason}`;
  }
}

const PageReport = Schema.Struct({
  title: Schema.String,
  appInfo: AppInfo,
  projectCount: Schema.Finite,
  text: Schema.String,
});

// Runs in the page. It calls the bridge as the app does, then waits until the UI shows what the bridge returned.
const READ_PAGE = `(async () => {
  const appInfo = await window.hephaistos.appInfo();
  const projects = await window.hephaistos.listProjects();
  const shown = () => document.body.innerText.includes(appInfo.sqliteVersion);
  if (!shown()) {
    await new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (shown()) { observer.disconnect(); resolve(); }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      setTimeout(() => {
        observer.disconnect();
        reject(new Error("the window never showed the SQLite version: " + document.body.innerText.slice(0, 300)));
      }, 20000);
    });
  }
  // The screenshot is taken next. Wait for the frame that paints what this report describes.
  await new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
    setTimeout(resolve, 1000);
  });
  return { title: document.title, appInfo, projectCount: projects.length, text: document.body.innerText };
})()`;

/** Checks the loaded window from the inside, then writes `report.json` and `window.png` to the directory. */
export const run = Effect.fn("Smoke.run")(function* (
  window: Electron.BrowserWindow,
  directory: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const page = yield* Effect.tryPromise({
    try: () => window.webContents.executeJavaScript(READ_PAGE, true),
    catch: (cause) => new SmokeError({ reason: String(cause) }),
  });
  const report = yield* Schema.decodeUnknownEffect(PageReport)(page).pipe(
    Effect.mapError((error) => new SmokeError({ reason: error.message })),
  );
  const image = yield* Effect.promise(() => window.webContents.capturePage());

  yield* fs.makeDirectory(directory, { recursive: true });
  yield* fs.writeFile(path.join(directory, "window.png"), image.toPNG());
  yield* fs.writeFileString(path.join(directory, "report.json"), JSON.stringify(report, null, 2));
});
