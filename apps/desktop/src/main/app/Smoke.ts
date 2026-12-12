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
  readyAt: Schema.Finite,
  settingsMs: Schema.Finite,
  projectsMs: Schema.Finite,
  title: Schema.String,
  appInfo: AppInfo,
  projectCount: Schema.Finite,
  text: Schema.String,
});

const splashVisible = `[...document.querySelectorAll('[role="status"]')].some(
  node => node.checkVisibility() && node.innerText.includes("Hephaistos")
)`;

export const checkSplash = Effect.fn("Smoke.checkSplash")(function* (
  window: Electron.BrowserWindow,
  directory: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const visible = yield* Effect.promise(() => window.webContents.executeJavaScript(splashVisible));
  if (!visible) return yield* new SmokeError({ reason: "Missing startup splash" });
  const image = yield* Effect.promise(() => window.webContents.capturePage());
  yield* fs.makeDirectory(directory, { recursive: true });
  return yield* fs.writeFile(path.join(directory, "splash.png"), image.toPNG());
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
  if (${reopen}) {
    await waitFor(() => find(active)?.textContent === "Smoke Game" &&
      find('[name="prompt"]')?.checkVisibility() && document.body.innerText.includes("Counter updates"));
  } else {
    await waitFor(() => find("h1")?.innerText === "Create your first game");
  }
  const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await afterPaint();
  const readyAt = Date.now();
  if (${splashVisible}) throw new Error("The splash stayed visible after the workspace opened");
  const windows = ${process.platform === "win32"};
  const checkCaption = (dialog) => {
    if (!windows) return;
    const overlay=navigator.windowControlsOverlay;
    const area=overlay?.getTitlebarAreaRect();
    const settings=find('header button[aria-label="Settings"]').getBoundingClientRect();
    if (!overlay?.visible || !area || area.width >= innerWidth || area.height < 30 ||
        settings.right > area.right || getComputedStyle(find("header")).webkitAppRegion !== (dialog?"no-drag":"drag") ||
        getComputedStyle(find(switcher)).webkitAppRegion!=="no-drag")
      throw new Error("Windows caption does not have a reserved area");
    if (dialog && find(modal).getBoundingClientRect().top < area.bottom && find(modal).getBoundingClientRect().right > area.right)
      throw new Error("Dialog overlaps Windows caption");
  };
  checkCaption(false);
  const openSettings = () => window.dispatchEvent(new KeyboardEvent("keydown",{key:",",ctrlKey:true}));
  const settingsStart = performance.now();
  openSettings();
  const buttonWithText = text => [...document.querySelectorAll(modal+" button")].find(b=>b.textContent===text);
  const closeDialog = async () => {
    find(modal + ' button[aria-label="Close"]').click();
    await waitFor(() => !find(modal));
  };
  await waitFor(()=>buttonWithText("Add custom model"));
  await afterPaint();
  const settingsMs = Math.round(performance.now() - settingsStart);
  checkCaption(true);
  buttonWithText("Add custom model").click();
  await waitFor(()=>find('[aria-label="Model ID"]'));
  const model=find('[aria-label="Model ID"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(model,"smoke-custom");
  model.dispatchEvent(new Event("input",{bubbles:true}));
  await waitFor(()=>!buttonWithText("Add").disabled);
  buttonWithText("Add").click();
  await waitFor(()=>find('[aria-label="Remove smoke-custom"]'));
  find('[aria-label="Favorite smoke-custom"]').click();
  await waitFor(()=>find('[aria-label="Favorite smoke-custom"][aria-pressed="true"]'));
  const modelSwitch = () => find('[aria-label="Enable smoke-custom"]');
  const checkSwitch = async (checked) => {
    const control = modelSwitch();
    const y = control.getBoundingClientRect().y;
    control.click();
    await waitFor(()=>modelSwitch()?.getAttribute("aria-checked")===String(checked));
    if (modelSwitch()!==control || Math.abs(control.getBoundingClientRect().y-y)>1)
      throw new Error("Toggling a model moved its switch");
  };
  await checkSwitch(false);
  await checkSwitch(true);
  await checkSwitch(false);
  buttonWithText("About").click();
  await waitFor(()=>find(modal+" dl"));
  buttonWithText("Providers").click();
  await waitFor(()=>modelSwitch()?.getAttribute("aria-checked")==="false" && find(modal).innerText.includes("Hidden from picker"));
  await checkSwitch(true);
  await checkSwitch(false);
  find('[aria-label="Remove smoke-custom"]').click();
  await waitFor(()=>!find('[aria-label="Remove smoke-custom"]'));
  buttonWithText("About").click();
  await waitFor(() => find(modal + " dl"));
  const rows = Object.fromEntries([...document.querySelectorAll(modal + " dt")].map(dt => [dt.textContent, dt.nextElementSibling.textContent]));
  const appInfo = {
    appVersion: rows.Hephaistos, electronVersion: rows.Electron, chromeVersion: rows.Chromium,
    nodeVersion: rows["Node.js"], sqliteVersion: rows.SQLite, dataDirectory: rows["Data folder"], databasePath: rows.Database,
  };
  await closeDialog();
  find('header button[aria-label="Usage"]').click();
  await waitFor(()=>buttonWithText("Limits")?.getAttribute("aria-pressed")==="true");
  await waitFor(()=>!find('[aria-label="Refresh usage"]')?.disabled, 35000);
  checkCaption(true);
  if (buttonWithText("Provider settings")) throw new Error("Unexpected settings button in Usage");
  const filter = find(modal+' [aria-label="Filter by provider"]');
  filter.click();
  await waitFor(()=>find('[role="option"]'));
  const providerOption = name => [...document.querySelectorAll('[role="option"]')].find(o => o.textContent===name);
  providerOption("Claude Code").click();
  await waitFor(()=>filter.textContent.includes("Claude Code") && !find('[role="option"]'));
  await closeDialog();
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
    const waitForCreation = async (condition, timeout) => {
      await waitFor(() => find('[role="alert"]') || condition(), timeout);
      const error = find('[role="alert"]');
      if (error) throw new Error(error.textContent);
    };
    const status = text => [...document.querySelectorAll('[role="status"]')].find(
      node => node.checkVisibility() && node.innerText.includes(text)
    );
    const opened = () => find(active)?.textContent === "Smoke Game";
    const ready = () => status("Smoke Game is ready");
    form.requestSubmit();
    await waitForCreation(() => !find(modal) && (opened() || status("Preparing Smoke Game…")));
    if (!opened()) {
      openSettings();
      await waitForCreation(() => buttonWithText("About")?.checkVisibility());
      buttonWithText("About").click();
      await waitForCreation(() => find(modal + " dl")?.checkVisibility());
      if (opened()) throw new Error("Project creation switched tabs while Settings was open");
      await closeDialog();
    }
    await waitForCreation(() => opened() || ready(), 300000);
    if (!opened()) {
      const open = [...ready().querySelectorAll("button")].find(button => button.textContent === "Open");
      if (!open) throw new Error("Missing Open action for the new game");
      open.click();
      await waitForCreation(opened);
    }
  }
  const game = find(active)?.textContent;
  if (game && !parent) {
    const log = find('[role="log"]');
    const rows = () => log.querySelectorAll("[data-message]");
    const count = rows().length;
    if (!log.textContent.includes("Saved reply 119") || log.textContent.includes("First prompt") ||
        log.scrollHeight - log.clientHeight - log.scrollTop > 1)
      throw new Error("The saved conversation did not open on its latest page");
    await waitFor(()=>find('[aria-label="Thread usage"]')?.textContent==="110 tokens");
    const anchor = rows()[1];
    log.scrollTop = 100;
    const top = anchor.getBoundingClientRect().top;
    await waitFor(() => rows().length > count);
    await afterPaint();
    if (Math.abs(anchor.getBoundingClientRect().top - top) > 1)
      throw new Error("Loading older messages moved the reading position");
    log.querySelector("button")?.click();
    await waitFor(() => log.textContent.includes("First prompt"));
    if (rows().length !== 242) throw new Error("Missing or repeated messages");
    if (!log.textContent.includes("Turn · 45 tokens") || !log.textContent.includes("Turn · 65 tokens")) throw new Error("Missing turn usage");
    const draft = find('[name="prompt"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(draft,"Unsent draft");
    draft.dispatchEvent(new Event("input",{bubbles:true}));
    await afterPaint();
    find('button[aria-label="Close Smoke Game"]').click();
    await waitFor(() => !find(active));
  }
  const projectsStart = performance.now();
  find(switcher).click();
  await waitFor(() => find(option) || find(modal)?.innerText.includes("No projects yet."));
  await afterPaint();
  const projectsMs = Math.round(performance.now() - projectsStart);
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
    const sidebar = label => [...document.querySelectorAll('nav[aria-label="Threads"] button')].find(node=>node.textContent===label);
    const enter = (name,value) => {
      const field = find('[name="'+name+'"]');
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype,"value").set.call(field,value);
      field.dispatchEvent(new Event("input",{bubbles:true}));
    };
    const choose = async (label,value)=>{
      const trigger=find('[aria-label="'+label+'"]');
      if(trigger.innerText.includes(value))return;
      trigger.click();
      await waitFor(()=>providerOption(value));
      providerOption(value).click();
      await waitFor(()=>!find('[role="option"]')&&trigger.textContent.includes(value));
    };
    await waitFor(()=>sidebar("Project memory"));
    sidebar("Project memory").click();
    await waitFor(()=>buttonWithText("New fact"));
    if(parent){
      buttonWithText("New fact").click();
      await waitFor(()=>find('[name="factTitle"]'));
      enter("factTitle","Counter rules");
      enter("factBody","Increase once per click.");
      buttonWithText("Save fact").click();
    }
    await waitFor(()=>find(modal)?.innerText.includes("Increase once per click."));
    await closeDialog();
    if(parent) {
      await waitFor(()=>find('[name="threadName"]'));
      const provider=find('[aria-label="Thread provider"]');
      provider.click();
      await waitFor(()=>providerOption("Codex"));
      providerOption("Codex").click();
      await waitFor(()=>provider.textContent.includes("Codex") && !find('[role="option"]'));
      sidebar("Agent presets").click();
      await waitFor(()=>buttonWithText("New preset"));
      buttonWithText("New preset").click();
      await waitFor(()=>find('[name="presetName"]'));
      enter("presetName","Gameplay review");
      await choose("Preset provider","Codex");
      await choose("Preset effort","High");
      await choose("Preset permissions","Review only");
      enter("starter","Inspect the counter.");
      find(modal+' input[type="checkbox"]').click();
      buttonWithText("Save preset").click();
      await waitFor(()=>buttonWithText("New preset"));
      await closeDialog();
      await waitFor(()=>find('[aria-label="Thread preset"]'));
      await choose("Thread preset","Gameplay review");
      const title=find('[name="threadName"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(title,"Counter updates");
      title.dispatchEvent(new Event("input",{bubbles:true}));
      title.form.requestSubmit();
    }
    await waitFor(()=>find('[name="prompt"]')||find('[role="alert"]'),120000);
    if(!find('[name="prompt"]')||!document.body.innerText.includes("Counter updates")) throw new Error("Thread did not open: "+document.body.innerText.slice(0,400));
    if (!parent && find('[name="prompt"]').value !== "Unsent draft") throw new Error("Lost the thread draft");
    if(!find('[aria-label="Codex model"]')||!find('[aria-label="Reasoning effort"]'))throw new Error("Missing Codex thread controls");
    await waitFor(()=>find('[aria-label="Permission mode"]')?.innerText.includes("Review only")&&find('[aria-label="Reasoning effort"]')?.innerText.includes("High"));
    if(find('[name="prompt"]').value!==(parent?"Inspect the counter.":"Unsent draft"))throw new Error("Incorrect initial prompt");
    if (!parent) {
      await waitFor(()=>find('[aria-label="Thread usage"]')?.textContent === "110 tokens");
    }
    find('[aria-label="Thread changes"]').click();
    await waitFor(()=>find(modal)?.innerText.includes("No changes yet."));
    await closeDialog();
    find('[aria-label="Map edits"]').click();
    await waitFor(()=>find(modal+' [name="partName"]'));
    enter("partName","Pier");
    await waitFor(()=>find(modal+' [name="partName"]').value==="Pier" && find(modal).innerText.includes("Open Studio for this thread first."));
    if(!buttonWithText("Start capture")?.disabled)throw new Error("Map capture needs a connected Studio");
    await closeDialog();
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
  await afterPaint();
  return { readyAt, settingsMs, projectsMs, title: document.title, appInfo, projectCount, text: document.body.innerText };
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
  const mode = process.env["HEPHAISTOS_SMOKE_CREATE"];
  const page = yield* Effect.tryPromise({
    try: () =>
      window.webContents.executeJavaScript(
        readPage(mode === "1" ? directory : undefined, mode === "reopen"),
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
    JSON.stringify(
      {
        ...report,
        serverPid,
        visible: window.isVisible(),
        focused: window.isFocused(),
        offscreen: window.webContents.isOffscreen(),
      },
      null,
      2,
    ),
  );
});
