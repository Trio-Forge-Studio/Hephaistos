import { releaseChannel } from "@rofoundry/contracts/release";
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
  node => node.checkVisibility() && node.innerText.includes("Rofoundry")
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

export const selectEngine = (window: Electron.BrowserWindow, target: string) =>
  Effect.tryPromise({
    try: () =>
      window.webContents.executeJavaScript(
        `(async () => {
      const button = name => [...document.querySelectorAll('button')].find(b => b.textContent === name && !b.disabled);
      const wait = async (condition) => {
        const deadline = Date.now() + 20000;
        while (!condition()) {
          if (Date.now() > deadline) throw new Error("Missing " + condition);
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      };
      await wait(() => document.querySelector("h1"));
      window.dispatchEvent(new KeyboardEvent("keydown", {key:",", ctrlKey:true}));
      await wait(() => button("Environment"));
      button("Environment").click();
      const label = "Use " + ${JSON.stringify(target)};
      await wait(() => button(label));
      button(label).click();
    })()`,
        true,
      ),
    catch: (cause) => new SmokeError({ reason: String(cause) }),
  });

const readPage = `(async () => {
  const waitFor = async (condition, timeout = 20000) => {
    if (condition()) return;
    await new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (condition()) { clearTimeout(timer); observer.disconnect(); resolve(); }
      });
      const timer = setTimeout(() => {
        observer.disconnect();
        reject(new Error("Window did not reach expected state: " + condition + " " + document.body.innerText.slice(0, 300)));
      }, timeout);
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    });
  };
  const find = (selector) => document.querySelector(selector);
  const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const optionNamed = name => [...document.querySelectorAll('[role="option"]')].find(o => o.textContent===name);
  const choose = async (label,value)=>{
    const trigger=find('[aria-label="'+label+'"]');
    if(trigger.innerText.includes(value))return;
    trigger.click();
    await waitFor(()=>optionNamed(value));
    optionNamed(value).click();
    await waitFor(()=>!find('[role="option"]')&&trigger.textContent.includes(value));
  };
  const fill = (input, value) => {
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const tabs = '[aria-label="Open projects"] [role="tab"]';
  const active = tabs + '[aria-selected="true"]';
  const projectName = () => find(active + " .truncate")?.textContent;
  const modal = '[role="dialog"]';
  const option = modal + ' [role="option"]';
  const switcher = 'button[aria-keyshortcuts="Control+P"]';
  const root = document.documentElement;
  const reducedTransparency = matchMedia("(prefers-reduced-transparency: reduce)").matches;
  const checkGlass = element => {
    const style = getComputedStyle(element);
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.fillStyle = style.backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const alpha = ctx.getImageData(0, 0, 1, 1).data[3];
    if (reducedTransparency ? alpha !== 255 : !(alpha > 0 && alpha < 255 && style.backdropFilter.includes("blur(")))
      throw new Error("Unexpected glass on " + element.className + ": " + style.backgroundColor + " " + style.backdropFilter);
  };
  const activePanel = () => find('.mosaic-panel[data-active="true"]');
  const inPanel = selector => activePanel()?.querySelector(selector);
  const prompt = () => inPanel('.thread-composer [role="textbox"]');
  const game = "Seeded Game";
  await waitFor(() => find(switcher));
  await waitFor(() => projectName() === game &&
    inPanel(".thread-head h2")?.textContent === "Release launch check" &&
    inPanel('[role="log"]')?.textContent.includes("The release opens and shows this thread.") &&
    prompt()?.checkVisibility());
  checkGlass(inPanel(".thread-composer"));
  await afterPaint();
  const readyAt = Date.now();
  if (${splashVisible}) throw new Error("The splash stayed visible after the workspace opened");
  const windows = ${process.platform === "win32"};
  const checkCaption = (dialog) => {
    if (!windows) return;
    const overlay=navigator.windowControlsOverlay;
    const area=overlay?.getTitlebarAreaRect();
    const settings=(find('header button[aria-label="Settings"]') ?? find('header button[aria-label="New project"]')).getBoundingClientRect();
    if (!overlay?.visible || !area || area.width >= innerWidth || area.height < 30 ||
        settings.right > area.right || getComputedStyle(find("header")).webkitAppRegion !== (dialog?"no-drag":"drag") ||
        getComputedStyle(find(switcher)).webkitAppRegion!=="no-drag")
      throw new Error("Windows caption does not have a reserved area");
    if (dialog && find(modal).getBoundingClientRect().top < area.bottom && find(modal).getBoundingClientRect().right > area.right)
      throw new Error("Dialog overlaps Windows caption");
  };
  checkCaption(false);
  if (find("header.titlebar")?.innerText.includes("WSL2 ·"))
    throw new Error("The agent environment should only appear in Settings.");
  const openSettings = () => window.dispatchEvent(new KeyboardEvent("keydown",{key:",",ctrlKey:true}));
  const settingsStart = performance.now();
  openSettings();
  const buttonWithText = text => [...document.querySelectorAll(modal+" button")].find(b=>b.textContent===text);
  const closeDialog = async () => {
    find(modal + ' button[aria-label="Close"]').click();
    await waitFor(() => !find(modal));
  };
  const openPalette = async (modifiers) => {
    document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {
      key: "k", bubbles: true, cancelable: true, ...modifiers,
    }));
    await waitFor(() => find(modal + " input"));
    const search = find(modal + " input");
    if (document.activeElement !== search) throw new Error("Command search did not get focus");
    return search;
  };
  await waitFor(()=>find('[aria-label="Language"]'));
  buttonWithText("Appearance").click();
  await waitFor(()=>buttonWithText("Create theme"));
  await afterPaint();
  const settingsMs = Math.round(performance.now() - settingsStart);
  checkCaption(true);
  if (!find(modal+' [aria-label="Chat width"]') || !find(modal+' [aria-label="Interface font"]') ||
      buttonWithText("Interface") || buttonWithText("Typography") || find('[aria-label="Show thread history artwork"]'))
    throw new Error("Appearance should contain interface and typography controls but no project artwork settings");
  const settingsSearch = find(modal + ' input[aria-label="Search settings"]');
  const settingsNav = find(modal + " nav");
  if (!settingsNav || getComputedStyle(settingsNav).scrollbarWidth !== "none")
    throw new Error("Settings navigation should hide the scrollbar");
  buttonWithText("Appearance").dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
  if (!settingsSearch || document.activeElement !== settingsSearch)
    throw new Error("Slash should focus Settings search");
  fill(settingsSearch, "chime");
  await waitFor(() => settingsNav.innerText.includes("Chime") && !buttonWithText("Keyboard"));
  settingsSearch.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await waitFor(() => find(modal + ' [aria-label="Chime"]') && buttonWithText("Keyboard"));
  if (!find(modal + ' [aria-label="Desktop notifications"]') || !find(modal + ' [aria-label="Language"]') ||
      buttonWithText("Notifications") || buttonWithText("Privacy"))
    throw new Error("General should group language, notifications and privacy");
  await waitFor(() => find(modal + ' [aria-label="Share performance traces"]'));
  buttonWithText("Keyboard").click();
  const paletteRow = () => find('[aria-label="Shortcut actions for Command Palette: Toggle"]')?.closest("li");
  const checkShortcut = (key, custom) => waitFor(() => {
    const row = paletteRow();
    return row?.textContent.includes("Command Palette: Toggle") &&
      [...row.querySelectorAll("kbd")].map(cap => cap.textContent).join(" ") === key &&
      row.textContent.includes("Custom") === custom &&
      find('header button[aria-label="Command palette"] kbd')?.textContent === key;
  });
  const defaultKey = navigator.platform.startsWith("Mac") ? "⌘ K" : "Ctrl K";
  await checkShortcut(defaultKey, false);
  const record = async (key, ctrlKey) => {
    const button = paletteRow().querySelector("kbd").closest("button");
    button.click();
    await waitFor(() => button.hasAttribute("data-keybinding-capture") && document.activeElement === button);
    button.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }));
    await waitFor(() => !button.hasAttribute("data-keybinding-capture"));
  };
  await record("Escape", false);
  await checkShortcut(defaultKey, false);
  await record("j", true);
  await checkShortcut("Ctrl J", true);
  paletteRow().querySelector('[aria-label^="Shortcut actions"]').click();
  const resetShortcut = () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === "Reset to default");
  await waitFor(resetShortcut);
  resetShortcut().click();
  await checkShortcut(defaultKey, false);
  buttonWithText("Appearance").click();
  await waitFor(()=>buttonWithText("Create theme"));
  if (buttonWithText("System").getAttribute("aria-pressed") !== "true")
    throw new Error("A new profile should follow the system");
  const size = find(modal+' [aria-label="Interface font size"]');
  if (size.innerText !== "16 px" || getComputedStyle(root).fontSize !== "16px")
    throw new Error("The interface should start at a 16 px base");
  await choose("Interface font size", "14 px");
  if (getComputedStyle(root).fontSize !== "14px")
    throw new Error("The selected interface size should apply without an extra scale factor");
  find(modal+' [aria-label="Reset typography"]').click();
  await waitFor(()=>size.innerText==="16 px" && getComputedStyle(root).fontSize==="16px");
  for (const [label, expected] of [["Light","rgb(255, 255, 255)"],["Dark","rgb(0, 0, 0)"]]) {
    buttonWithText(label).click();
    await afterPaint();
    if (getComputedStyle(find(modal)).backgroundColor !== expected)
      throw new Error("Settings should have an opaque "+label+" background");
    checkGlass(find('[aria-label="Chat preview"] .composer-glass'));
    if (getComputedStyle(document.body).backgroundColor !== expected)
      throw new Error("Incorrect canvas for "+label);
    if(label==="Dark") {
      const selected=find(modal+' [aria-current="page"]');
      await Promise.all(selected.getAnimations().map(animation=>animation.finished));
      if (getComputedStyle(find("header")).backgroundColor!==expected ||
        getComputedStyle(find(modal+" aside")).backgroundColor!==expected ||
        getComputedStyle(selected).backgroundColor!=="rgb(17, 17, 17)")
        throw new Error("Default dark should have black chrome and a near-black selection");
    }
  }
  buttonWithText("Create theme").click();
  await waitFor(()=>buttonWithText("Save theme"));
  fill(find(modal+" label input"),"Smoke theme");
  fill(find('[aria-label="Accent hex"]'),"#88AADD");
  await afterPaint();
  buttonWithText("Save theme").click();
  await waitFor(()=>find('[aria-label="Edit Smoke theme"]'));
  if (getComputedStyle(root).getPropertyValue("--color-ember").trim().toLowerCase() !== "#88aadd")
    throw new Error("Custom theme was not applied");
  find('[aria-label="Use Indigo for dark mode"]').click();
  await afterPaint();
  if (root.dataset.theme !== "indigo" || find('[aria-label="Use Smoke theme for light mode"]').getAttribute("aria-pressed") !== "true")
    throw new Error("Light and dark themes should be independent");
  if (windows) {
    buttonWithText("Studio Plugin").click();
    const autoPanel = () => find(modal + ' [aria-label="Open panel on connect"]');
    await waitFor(() => autoPanel() && !autoPanel().disabled);
    if (!find(modal).innerText.includes("Rofoundry.lua") || autoPanel().getAttribute("aria-checked") !== "false")
      throw new Error("Missing Studio plugin path or incorrect panel default");
    autoPanel().click();
    await waitFor(() => autoPanel()?.getAttribute("aria-checked")==="true" && !autoPanel().disabled);
    buttonWithText("About").click();
    await waitFor(() => find(modal+" dl"));
    buttonWithText("Studio Plugin").click();
    await waitFor(() => autoPanel()?.getAttribute("aria-checked")==="true" && !autoPanel().disabled);
    autoPanel().click();
    await waitFor(() => autoPanel()?.getAttribute("aria-checked")==="false" && !autoPanel().disabled);
  }
  const threshold = () => find(modal + ' input[aria-label="Studio memory threshold"]');
  buttonWithText("Environment").click();
  await waitFor(threshold);
  if (threshold().valueAsNumber !== 4.5) throw new Error("Unexpected default Studio memory threshold");
  fill(threshold(), "0");
  await waitFor(() => find(modal).innerText.includes("Enter a number greater than zero"));
  if (!buttonWithText("Save").disabled) throw new Error("Can save an invalid memory threshold");
  fill(threshold(), "5.5");
  await waitFor(() => !buttonWithText("Save").disabled);
  buttonWithText("Save").click();
  await waitFor(() => !threshold().disabled && buttonWithText("Save").disabled);
  buttonWithText("About").click();
  await waitFor(() => !threshold());
  buttonWithText("Environment").click();
  await waitFor(() => threshold()?.valueAsNumber === 5.5);
  const keyStatus = () => find(modal + ' [aria-label="OpenAI key status"]')?.textContent;
  const checkConnect = async (scope) => {
    const connect = buttonWithText("Connect with ElevenLabs");
    if (!connect) throw new Error("Missing ElevenLabs sign-in");
    connect.click();
    await waitFor(() => buttonWithText("Continue in browser"));
    if (!find(modal).innerText.includes("Approve a new " + scope + " key"))
      throw new Error("Incorrect ElevenLabs key scope");
    buttonWithText("Continue in browser").parentElement.querySelector("button").click();
    await waitFor(() => buttonWithText("Connect with ElevenLabs"));
  };
  const setKey = async (action, expected) => {
    find(modal + ' [aria-label="' + action + ' for OpenAI"]').click();
    await waitFor(() => buttonWithText("Save key"));
    const field = find(modal + ' [aria-label="OpenAI API key"]');
    if (field.type !== "password" || field.value) throw new Error("Expected an empty, masked API key field");
    fill(field, "smoke-test-only-" + action.replaceAll(" ", "-"));
    buttonWithText("Save key").click();
    await waitFor(() => keyStatus() === expected && !buttonWithText("Save key"));
  };
  if (windows) {
    buttonWithText("Connectors").click();
  await waitFor(() => keyStatus() === "No key");
    await checkConnect("default");
    await setKey("Add key", "Default saved");
  }
  buttonWithText("Providers").click();
  await waitFor(()=>buttonWithText("Add custom model"));
  const suggest = () => find(modal + ' [aria-label="Suggest next prompt"]');
  if (suggest()?.getAttribute("aria-checked") !== "false")
    throw new Error("Unexpected prompt suggestion preference");
  suggest().click();
  await waitFor(() => suggest()?.getAttribute("aria-checked") === "true");
  const resumeThreads = () => find(modal + ' [aria-label="Continue threads after restart"]');
  if (resumeThreads()?.getAttribute("aria-checked") !== "true")
    throw new Error("Threads should resume after restart by default");
  resumeThreads().click();
  await waitFor(() => resumeThreads()?.getAttribute("aria-checked") === "false");
  const textModel = () => find('[aria-label="Text model"]')?.innerText;
  const pickModel = async (label, model) => {
    const trigger = () => find(modal + ' [aria-label="' + label + '"]');
    trigger().click();
    const search = () => find('[aria-label="Search models"]');
    await waitFor(search);
    if (find('[aria-label="Model picker"] [aria-label="Permission mode"]'))
      throw new Error("Settings should not change thread permissions");
    fill(search(), model);
    const choice = () => [...document.querySelectorAll(".model-choice")].find(b => b.textContent === model);
    await waitFor(choice);
    choice().click();
    await waitFor(() => !search() && trigger()?.textContent.includes(model));
  };
  if (textModel() !== "Automatic")
    throw new Error("Unexpected text model in provider settings: " + textModel());
  const addModel = async (id) => {
    buttonWithText("Add custom model").click();
    await waitFor(()=>find('[aria-label="Model ID"]'));
    fill(find('[aria-label="Model ID"]'), id);
    await waitFor(()=>!buttonWithText("Add").disabled);
    buttonWithText("Add").click();
    await waitFor(()=>find('[aria-label="Remove ' + id + '"]'));
    const favorite = find('[aria-label="Favorite ' + id + '"]').getBoundingClientRect();
    const toggle = find('[aria-label="Enable ' + id + '"]').getBoundingClientRect();
    if (toggle.top >= favorite.bottom || toggle.bottom <= favorite.top)
      throw new Error("The model switch is on a different line than its favorite button");
  };
  await addModel("smoke-custom");
  await pickModel("Text model", "smoke-custom");
  if (find('[aria-label="Text model effort"]')) throw new Error("Custom model invented effort levels");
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
  if (textModel() !== "Automatic" || find('[aria-label="Text model effort"]'))
    throw new Error("Hidden text model or its effort stayed selected");
  await checkSwitch(true);
  await checkSwitch(false);
  buttonWithText("About").click();
  await waitFor(()=>find(modal+" dl"));
  buttonWithText("Providers").click();
  await waitFor(()=>modelSwitch()?.getAttribute("aria-checked")==="false" && find(modal).innerText.includes("Hidden from picker"));
  if (resumeThreads()?.getAttribute("aria-checked") !== "false")
    throw new Error("Provider edits reset the restart preference");
  resumeThreads().click();
  await waitFor(() => resumeThreads()?.getAttribute("aria-checked") === "true");
  for (const name of ["Claude Code", "Codex"]) {
    const tab = [...document.querySelectorAll(modal + " button[aria-pressed] h3")]
      .find(h => h.textContent === name);
    tab.closest("button").click();
    const runtimeVersion = () => [...document.querySelectorAll(modal + " strong")]
      .find(label => label.textContent === name + " CLI")?.nextElementSibling?.textContent ?? "";
    const installed = () => /^v\\d+\\.\\d+\\.\\d+$/.test(runtimeVersion());
    const install = () => buttonWithText("Install " + name);
    await waitFor(() => installed() || install(), 30000);
  }
  await checkSwitch(true);
  await checkSwitch(false);
  find('[aria-label="Remove smoke-custom"]').click();
  await waitFor(()=>!find('[aria-label="Remove smoke-custom"]'));
  buttonWithText("About").click();
  await waitFor(() => find(modal + " dl"));
  const rows = Object.fromEntries([...document.querySelectorAll(modal + " dt")].map(dt => [dt.textContent, dt.nextElementSibling.textContent]));
  const suffix = " (${releaseChannel})";
  if (!rows.Rofoundry.endsWith(suffix)) throw new Error("Unexpected release channel in About");
  const appInfo = {
    appVersion: rows.Rofoundry.slice(0, -suffix.length), electronVersion: rows.Electron, chromeVersion: rows.Chromium,
    nodeVersion: rows["Node.js"], sqliteVersion: rows.SQLite, dataDirectory: rows["Data folder"], databasePath: rows.Database,
  };
  await closeDialog();
  const palette = await openPalette({ ctrlKey: true });
  const answer = () => find(modal + " output")?.textContent;
  fill(palette, "(120 + 30) * 4");
  await waitFor(() => answer() === "600");
  fill(palette, "30000rbx to eur");
  await waitFor(() => answer()?.startsWith("€") && find(modal).innerText.includes("Frankfurter"));
  find('[aria-label="Swap currencies"]').click();
  await waitFor(() => palette.value.toLowerCase() === "30000 eur to rbx");
  fill(palette, "30,000 robux to usd");
  await waitFor(() => answer() === "$114.00");
  await choose("DevEx rate", "Eligible US 18+ · $0.0054");
  await waitFor(() => answer() === "$162.00");
  await closeDialog();
  for (const action of ["Show", "Hide"]) {
    fill(await openPalette({ ctrlKey: true }), "performance overlay");
    const label = action + " performance overlay";
    await waitFor(() => find(option)?.textContent.includes(label));
    if (document.querySelectorAll(option).length !== 1) throw new Error("Expected only " + label);
    find(option).click();
    await waitFor(() => !find(modal));
    if (action === "Show") {
      await waitFor(() => /^\\d+ fps · \\d+\\.\\d ms · max \\d+\\.\\d ms$/.test(find(".performance-overlay")?.textContent));
    } else {
      await waitFor(() => !find(".performance-overlay"));
    }
  }
  find('button[aria-label="Usage"]').click();
  await waitFor(()=>buttonWithText("Limits")?.getAttribute("aria-pressed")==="true");
  await waitFor(()=>!find('[aria-label="Refresh usage"]')?.disabled, 35000);
  checkCaption(true);
  if (buttonWithText("Provider settings")) throw new Error("Unexpected settings button in Usage");
  const filter = find(modal+' [aria-label="Filter by provider"]');
  filter.click();
  await waitFor(()=>find('[role="option"]'));
  optionNamed("Claude Code").click();
  await waitFor(()=>filter.textContent.includes("Claude Code") && !find('[role="option"]'));
  await closeDialog();
  find(active).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  const settingsItem = () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === "Settings");
  await waitFor(settingsItem);
  settingsItem().click();
  await waitFor(() => find("#project-name")?.value === game);
  if (windows) await waitFor(() => keyStatus() === "Using default");
  await closeDialog();
  const projectsStart = performance.now();
  find(switcher).click();
  await waitFor(() => find(option));
  await afterPaint();
  const projectsMs = Math.round(performance.now() - projectsStart);
  const projectCount = document.querySelectorAll(option).length;
  if (!find(option).textContent.includes(game)) throw new Error("Wrong name in project picker");
  find(option).click();
  await waitFor(() => !find(modal) && projectName() === game && find('[role="tabpanel"]'));
  if (document.querySelectorAll(tabs).length !== 1) throw new Error("Duplicate project tabs");
  const projectTabs = () => [...document.querySelectorAll('[aria-label="Project views"] [role="tab"]')];
  const projectView = text => projectTabs().find(tab => tab.textContent.trim() === text);
  await waitFor(() => projectView("Assets"));
  const order = projectTabs().map(tab => tab.textContent.trim()).join(" / ");
  if (order !== "Threads / Map / Assets / My Game") throw new Error("Unexpected project tabs: " + order);
  const search = await openPalette({ ctrlKey: true });
  fill(search, "assets");
  await afterPaint();
  search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await waitFor(() => find('button[aria-label="Create asset"]'));
  if (find('[aria-label="Toggle sidebar"]') || !find('button[aria-label="Settings"]') ||
    !find('button[aria-label="Usage"]')) throw new Error("Assets must keep the title bar utilities accessible");
  projectView("Threads").click();
  await waitFor(() => prompt()?.checkVisibility() &&
    inPanel(".thread-head h2")?.textContent === "Release launch check");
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
  const page = yield* Effect.tryPromise({
    try: () => window.webContents.executeJavaScript(readPage, true),
    catch: (cause) => new SmokeError({ reason: String(cause) }),
  }).pipe(
    Effect.tapError((error) =>
      fs.writeFileString(path.join(directory, "failure.txt"), error.reason),
    ),
  );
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
