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

const readPage = (parent: string | undefined) => `(async () => {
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
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    });
  };
  const find = (selector) => document.querySelector(selector);
  const tabs = '[aria-label="Open projects"] [role="tab"]';
  const active = tabs + '[aria-selected="true"]';
  const modal = '[role="dialog"]';
  const option = modal + ' [role="option"]';
  const switcher = 'button[aria-keyshortcuts="Control+P"]';
  await waitFor(() => find(switcher));
  const overlay = navigator.windowControlsOverlay;
  if (${process.platform === "win32"}) {
    const area = overlay?.getTitlebarAreaRect();
    const bar = find("header");
    if (!overlay?.visible || !area || area.width >= innerWidth || area.height < 30 ||
        find('header button[aria-label="New project"]').getBoundingClientRect().right > area.right ||
        getComputedStyle(bar).webkitAppRegion !== "drag" || getComputedStyle(find(switcher)).webkitAppRegion !== "no-drag")
      throw new Error("Windows title bar does not reserve the caption controls: " + JSON.stringify({area, width:innerWidth, visible:overlay?.visible, region:getComputedStyle(bar).webkitAppRegion}));
  }
  window.dispatchEvent(new KeyboardEvent("keydown",{key:",",ctrlKey:true}));
  await waitFor(() => find(modal + " dl"));
  const rows = Object.fromEntries([...document.querySelectorAll(modal + " dt")].map(dt => [dt.textContent, dt.nextElementSibling.textContent]));
  const appInfo = {
    appVersion: rows.Hephaistos, electronVersion: rows.Electron, chromeVersion: rows.Chromium,
    nodeVersion: rows["Node.js"], sqliteVersion: rows.SQLite, dataDirectory: rows["Data folder"], databasePath: rows.Database,
  };
  find(modal + ' button[aria-label="Close"]').click();
  await waitFor(() => !find(modal));
  const parent = ${JSON.stringify(parent)};
  if (parent) {
    document.querySelector('button[aria-label="New project"]').click();
    await waitFor(() => find(modal + " form"));
    const form = find(modal + " form");
    const fill = (name, value) => {
      const input = form.elements.namedItem(name);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    fill("name", "Smoke Game");
    fill("parentFolder", parent);
    form.requestSubmit();
    await waitFor(() => (!find(modal) && find(active)) || form.querySelector('[role="alert"]'), 300000);
    const error = form.querySelector('[role="alert"]');
    if (error) throw new Error(error.textContent);
  }
  const game = find(active)?.textContent;
  if (game && !parent) {
    find('button[aria-label="Close Smoke Game"]').click();
    await waitFor(() => !find(active));
  }
  find(switcher).click();
  await waitFor(() => find(option) || find(modal)?.innerText.includes("No projects yet."));
  const projectCount = document.querySelectorAll(option).length;
  if (projectCount && game !== "Smoke Game") throw new Error("Saved game did not open in a tab");
  if (game) {
    find(option).click();
    await waitFor(() => !find(modal) && find(active)?.textContent === game && find('[role="tabpanel"]'));
    if (document.querySelectorAll(tabs).length !== 1) throw new Error("Duplicate project tabs");
  } else {
    find(modal + ' button[aria-label="Close"]').click();
    await waitFor(() => !find(modal));
  }
  if (game) {
    if(parent) {
      await waitFor(()=>find('[name="threadName"]'));
      const title=find('[name="threadName"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(title,"Counter updates");
      title.dispatchEvent(new Event("input",{bubbles:true}));
      title.form.requestSubmit();
    }
    await waitFor(()=>find('[name="prompt"]')||find('[role="alert"]'),120000);
    if(!find('[name="prompt"]')||!document.body.innerText.includes("Counter updates")) throw new Error("Thread did not open: "+document.body.innerText.slice(0,400));
    const button=[...document.querySelectorAll("button")].find(node=>node.textContent==="Request review");
    if(!button)throw new Error("Missing staging review action");
    button.click();
    await waitFor(()=>find(modal+' [name="placeId"]') || find('[role="alert"]'));
    const reviewError = find('[role="alert"]');
    if (reviewError) throw new Error("Cannot review the game: " + reviewError.textContent);
    if(!find(modal+' [name="apiKey"]') || !/^[a-f0-9]{40,64}$/.test(find(modal+" .font-mono").innerText)) throw new Error("The staging review did not show a commit");
    find(modal+' button[aria-label="Close"]').click();
    await waitFor(()=>!find(modal));
  }
  await new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
    setTimeout(resolve, 1000);
  });
  return { title: document.title, appInfo, projectCount, text: document.body.innerText };
})()`;

/** Checks the loaded window from the inside, then writes `report.json` and `window.png` to the directory. */
export const run = Effect.fn("Smoke.run")(function* (
  window: Electron.BrowserWindow,
  directory: string,
  serverPid: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  // Dialogs finish closing on an animation frame, even when another window covers the smoke run.
  window.webContents.setBackgroundThrottling(false);
  const page = yield* Effect.tryPromise({
    try: () =>
      window.webContents.executeJavaScript(
        readPage(process.env["HEPHAISTOS_SMOKE_CREATE"] === "1" ? directory : undefined),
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
