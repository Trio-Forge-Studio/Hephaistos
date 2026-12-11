import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Electron from "electron";

import { AppInfo } from "../../shared/bootstrap.ts";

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

const READ_PAGE = `(async () => {
  const shown = () => document.querySelector("dl") && (document.querySelector("aside li") || document.body.innerText.includes("No projects yet."));
  if (!shown()) {
    await new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (shown()) { observer.disconnect(); resolve(); }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      setTimeout(() => {
        observer.disconnect();
        reject(new Error("the window never showed the database and project list: " + document.body.innerText.slice(0, 300)));
      }, 20000);
    });
  }
  // The screenshot is taken next. Wait for the frame that paints what this report describes.
  await new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
    setTimeout(resolve, 1000);
  });
  const rows = Object.fromEntries([...document.querySelectorAll("dt")].map(dt => [dt.innerText, dt.nextElementSibling.innerText]));
  const appInfo = {
    appVersion: rows.Hephaistos, electronVersion: rows.Electron, chromeVersion: rows.Chromium,
    nodeVersion: rows["Node.js"], sqliteVersion: rows.SQLite, dataDirectory: rows["Data folder"], databasePath: rows.Database,
  };
  return { title: document.title, appInfo, projectCount: document.querySelectorAll("aside li").length, text: document.body.innerText };
})()`;

/** Checks the loaded window from the inside, then writes `report.json` and `window.png` to the directory. */
export const run = Effect.fn("Smoke.run")(function* (
  window: Electron.BrowserWindow,
  directory: string,
  serverPid: number,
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
  yield* fs.writeFileString(
    path.join(directory, "report.json"),
    JSON.stringify({ ...report, serverPid }, null, 2),
  );
});
