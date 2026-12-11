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

const readPage = (parent: string | undefined, reopen: boolean) => `(async () => {
  const waitFor = async (condition, timeout = 20000) => {
    if (condition()) return;
    await new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (condition()) { clearTimeout(timer); observer.disconnect(); resolve(); }
      });
      const timer = setTimeout(() => {
        observer.disconnect();
        reject(new Error("Window did not reach expected state: " + document.body.innerText.slice(0, 300)));
      }, timeout);
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    });
  };
  await waitFor(() => document.querySelector("dl") && (document.querySelector("aside li") || document.body.innerText.includes("No projects yet.")));
  const rows = Object.fromEntries([...document.querySelectorAll("dt")].map(dt => [dt.textContent, dt.nextElementSibling.textContent]));
  const appInfo = {
    appVersion: rows.Hephaistos, electronVersion: rows.Electron, chromeVersion: rows.Chromium,
    nodeVersion: rows["Node.js"], sqliteVersion: rows.SQLite, dataDirectory: rows["Data folder"], databasePath: rows.Database,
  };
  const parent = ${JSON.stringify(parent)};
  if (parent) {
    document.querySelector('button[aria-label="New project"]').click();
    const form = document.querySelector("dialog[open] form");
    const fill = (input, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    fill(form.elements.namedItem("name"), "Smoke Game");
    fill(form.elements.namedItem("parentFolder"), parent);
    form.requestSubmit();
    await waitFor(() => document.querySelector("aside li") || form.querySelector('[role="alert"]'), 300000);
    const error = form.querySelector('[role="alert"]');
    if (error) throw new Error(error.textContent);
    await waitFor(()=>document.querySelector('[name="threadName"]'));
    const title=document.querySelector('[name="threadName"]');
    fill(title,"Counter updates");
    title.form.requestSubmit();
  }
  if(parent||${reopen}){
    await waitFor(()=>document.querySelector('[name="prompt"]')||document.querySelector('[role="alert"]'),120000);
    if(!document.querySelector('[name="prompt"]')||!document.body.innerText.includes("Counter updates")) throw new Error("Thread did not open: "+document.body.innerText.slice(0,400));
  }
  await new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
    setTimeout(resolve, 1000);
  });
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
    try: () =>
      window.webContents.executeJavaScript(
        readPage(
          process.env["HEPHAISTOS_SMOKE_CREATE"] === "1" ? directory : undefined,
          process.env["HEPHAISTOS_SMOKE_CREATE"] === "reopen",
        ),
        true,
      ),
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
