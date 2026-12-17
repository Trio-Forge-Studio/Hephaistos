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

const editorText = `(field) => field && [...field.querySelectorAll(".cm-line")].map(line => {
  const text = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let value = "";
  for (let node = text.nextNode(); node; node = text.nextNode())
    if (!node.parentElement.closest('.cm-line [contenteditable="false"]')) value += node.data;
  return value;
}).join("\\n")`;

const readPage = (parent: string | undefined, reopen: boolean, stories: string) => `(async () => {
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
  const agentCount = label => find(active + ' [aria-label="1 agent ' + label + '"]')?.checkVisibility();
  const modal = '[role="dialog"]';
  const option = modal + ' [role="option"]';
  const switcher = 'button[aria-keyshortcuts="Control+P"]';
  const artwork = 'button[aria-label="Edit project artwork"]';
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
  const promptValue = (field = prompt()) => (${editorText})(field);
  const editorKey = (key, options = {}) => prompt().dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options })
  );
  const typeMessage = text => {
    const field = prompt();
    field.focus();
    editorKey("a", { ctrlKey: true });
    if (!text) {
      editorKey("Backspace");
      return;
    }
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  };
  const firstMessage = "Show the player a counter when they join.";
  const visibleDraft = "  Keep these spaces\\nAnd the second line.  ";
  const hiddenDraft = "Save the pier idea for later";
  const replyDraft = "Show the counter on mobile too.";
  const action = text => [...document.querySelectorAll('button')]
    .find(button => button.textContent.trim() === text && button.checkVisibility() && !button.disabled);
  const hidePanel = async () => {
    const panel = activePanel();
    inPanel('button[aria-label="Panel actions"]').click();
    await waitFor(() => action("Hide panel"));
    action("Hide panel").click();
    await waitFor(() => !find(modal) && !panel.isConnected);
  };
  const composerEffort = () => inPanel('[aria-label="Composer effort"]');
  const effortIs = value => composerEffort()?.getAttribute("aria-valuetext") === value;
  const clickTool = async label => {
    const selector = 'button[aria-label="' + label + '"]:enabled';
    const toggle = inPanel('button[aria-label="Thread tools"]');
    if (toggle?.checkVisibility() && toggle.getAttribute("aria-expanded") === "false") toggle.click();
    await waitFor(() => inPanel(selector)?.checkVisibility());
    inPanel(selector).click();
  };
  const historyButton = 'button[aria-label="Thread history"]';
  const historyNav = 'nav[aria-label="Threads"]';
  const openHistory = async () => {
    await waitFor(() => find(historyButton)?.checkVisibility());
    find(historyButton).click();
    await waitFor(() => find(historyNav)?.checkVisibility());
  };
  const closeHistory = async () => {
    find(historyButton).click();
    await waitFor(() => !find(historyNav));
  };
  const openHiddenDraft = async text => {
    await openHistory();
    const hidden = [...document.querySelectorAll(historyNav + " button")].find(button => button.textContent.includes(text));
    if (!hidden) throw new Error("Hidden draft missing from thread history");
    hidden.click();
    await waitFor(() => !find(historyNav) && promptValue() === text);
  };
  const selectCounter = async () => {
    await openHistory();
    fill(find(historyNav + ' [aria-label="Search threads"]'), "Counter");
    await waitFor(() => !find(historyNav + ' button[title="Project default"]'));
    find(historyNav + ' button[title="Counter updates"]').click();
    await waitFor(() => !find(historyNav) && inPanel(".thread-head h2")?.textContent === "Counter updates" &&
      inPanel('[role="log"]')?.textContent.includes("Counter ready"));
    await afterPaint();
  };
  const checkPaused = async () => {
    await waitFor(() => inPanel('button[aria-label="Resume thread"]:enabled'));
    await openHistory();
    if (!find('nav button[aria-current="true"] [aria-label="Paused"]') ||
        !inPanel('button[aria-label="Open Studio"]:disabled') ||
        !inPanel('button[aria-label="Map edits"]:disabled') ||
        !inPanel('button[aria-label="Send"]:disabled') ||
        !inPanel('[aria-label="Conversation"]')?.innerText.includes("Thread paused."))
      throw new Error("Paused threads must show their state and prevent sending and Studio edits");
    await closeHistory();
  };
  await waitFor(() => find(switcher));
  if (${reopen}) {
    await waitFor(() => projectName() === "Renamed Game" && prompt()?.checkVisibility() && composerEffort());
    const restore = inPanel('button[aria-label="Restore panels"]');
    if (!restore || promptValue() !== visibleDraft || !effortIs("Persistent") ||
        !inPanel('[aria-label="Provider and model"]')?.textContent.includes("smoke-codex"))
      throw new Error("Restart lost the focused draft, its exact text or its composer settings");
    restore.click();
    await afterPaint();
    const panels = [...document.querySelectorAll(".mosaic-panel")];
    const panelNamed = title => panels.find(panel => panel.querySelector(".thread-head h2")?.textContent === title);
    const left = panelNamed("Project default")?.getBoundingClientRect();
    const top = panelNamed("Counter updates")?.getBoundingClientRect();
    const bottom = activePanel().getBoundingClientRect();
    if (panels.length !== 3 || !left || !top || left.width >= top.width || left.right > top.left ||
        top.left !== bottom.left || top.bottom > bottom.top || top.height <= bottom.height)
      throw new Error("Restart lost the saved split directions, panel placement or divider sizes");
    typeMessage("");
    await hidePanel();
    await openHiddenDraft(hiddenDraft);
    typeMessage("");
    await hidePanel();
    await selectCounter();
    if (promptValue() !== replyDraft) throw new Error("Restart lost the unsent reply");
    await openHistory();
    await waitFor(() => find(artwork));
    if (!find('nav button[aria-current="true"] [aria-label="Subagent"]'))
      throw new Error("Missing subagent marker after restart");
    await closeHistory();
    if (inPanel('[role="log"] button[title^="Open sender"]')?.textContent !== "From Project default")
      throw new Error("Missing sender attribution after restart");
    inPanel('button[title="Open parent thread · Project default"]').click();
    await waitFor(() => inPanel(".thread-head h2")?.textContent === "Project default" &&
      inPanel('[role="log"]')?.textContent.includes("Plan complete") && !inPanel('[aria-label="Stop"]'));
    await waitFor(() => agentCount("done this session") && !agentCount("running"));
    prompt().focus();
    document.execCommand("insertText", false, "Compare @coun");
    await waitFor(() => find(".cm-tooltip-autocomplete li[aria-selected]")?.textContent === "@Counter updates");
    editorKey("Enter");
    await waitFor(() => promptValue() === "Compare @Counter updates " &&
      inPanel(".thread-composer .thread-mention")?.textContent === "@Counter updates" &&
      !find(".cm-tooltip-autocomplete"));
    typeMessage("");
    const plan = inPanel('[role="log"]').textContent;
    for (const text of ["Plan the counter.", "Planning counter", "Plan complete"]) {
      if (plan.split(text).length !== 2) throw new Error("Missing or repeated after restart: " + text);
    }
    const saved = inPanel('[role="log"] details');
    if (!saved || saved.open || saved.innerText.includes("Running") || saved.getAnimations({ subtree: true }).length)
      throw new Error("Saved tool activity should be folded and idle");
    saved.querySelector("summary").click();
    if (!saved.innerText.includes("counter.ts") || !saved.innerText.includes("Resolve-Path"))
      throw new Error("Reopening the thread lost tool activity");
    await selectCounter();
    if (root.dataset.theme !== "indigo" || root.dataset.mode !== "dark")
      throw new Error("The selected palette did not survive restart");
  } else {
    await waitFor(() => find("h1")?.innerText === "Create your first game");
  }
  const checkMosaic = async () => {
    const logs = () => [...document.querySelectorAll('.mosaic-panel [role="log"]')].filter(log => log.checkVisibility());
    const assertPair = () => {
      const visible = logs();
      if (visible.length !== 2 || !visible.some(log => log.innerText.includes("Planning counter")) ||
          !visible.some(log => log.innerText.includes("Counter ready")) ||
          visible.some(log => !log.closest(".mosaic-panel").querySelector('.thread-composer [role="textbox"]')?.checkVisibility()))
        throw new Error("Expected both conversations and their own composers in Mosaic");
      for (const log of visible) {
        if (/Claude|Codex|smoke-claude|smoke-codex/.test(log.innerText))
          throw new Error("The transcript repeated a provider or model name");
      }
    };
    assertPair();
    const divider = find('[role="separator"][aria-orientation="vertical"]');
    const width = activePanel().offsetWidth;
    divider.focus();
    divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await afterPaint();
    const resized = activePanel().offsetWidth;
    if (resized === width) throw new Error("Resizing did not move the divider");
    inPanel('button[aria-label="Focus thread"]').click();
    await waitFor(() => inPanel('button[aria-label="Restore panels"]'));
    if (logs().length !== 1 || activePanel().offsetWidth <= resized || !prompt()?.checkVisibility())
      throw new Error("Focus did not expand the active conversation");
    inPanel('button[aria-label="Restore panels"]').click();
    await afterPaint();
    assertPair();
    if (activePanel().offsetWidth !== resized) throw new Error("Focus lost the resized layout");
  };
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
  if (${reopen}) {
    if (!find('[aria-label="Edit Smoke theme"]')) throw new Error("Missing custom theme after restart");
    buttonWithText("Projects").click();
    const visibility=()=>find('[aria-label="Show thread history artwork"]');
    await waitFor(()=>visibility()?.getAttribute("aria-checked")==="true");
    visibility().click();
    await waitFor(()=>visibility()?.getAttribute("aria-checked")==="false" && !visibility().hasAttribute("data-disabled"));
    if (buttonWithText("Sky castle").getAttribute("aria-pressed") !== "true")
      throw new Error("Hiding artwork should preserve the selected image");
    await closeDialog();
    await openHistory();
    if (find(artwork)) throw new Error("Hidden artwork still appears in thread history");
    await closeHistory();
    openSettings();
    await waitFor(()=>buttonWithText("Projects"));
    buttonWithText("Projects").click();
    await waitFor(()=>visibility()?.getAttribute("aria-checked")==="false");
    visibility().click();
    await waitFor(()=>visibility()?.getAttribute("aria-checked")==="true");
  } else {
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
  }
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
  if (${reopen}) {
    if (threshold().valueAsNumber !== 5.5) throw new Error("Restart lost the Studio memory threshold");
  } else {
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
  }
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
    await waitFor(() => keyStatus() === (${reopen} ? "Default saved" : "No key"));
    await checkConnect("default");
    if (!${reopen}) await setKey("Add key", "Default saved");
  }
  buttonWithText("Providers").click();
  await waitFor(()=>buttonWithText("Add custom model"));
  const suggest = () => find(modal + ' [aria-label="Suggest next prompt"]');
  if (suggest()?.getAttribute("aria-checked") !== (${reopen} ? "true" : "false"))
    throw new Error("Unexpected prompt suggestion preference");
  if (!${reopen}) suggest().click();
  await waitFor(() => suggest()?.getAttribute("aria-checked") === "true");
  const resumeThreads = () => find(modal + ' [aria-label="Continue threads after restart"]');
  if (resumeThreads()?.getAttribute("aria-checked") !== "true")
    throw new Error("Threads should resume after restart by default");
  resumeThreads().click();
  await waitFor(() => resumeThreads()?.getAttribute("aria-checked") === "false");
  const textModel = () => find('[aria-label="Text model"]')?.innerText;
  const chosenTextModel = "smoke-claude";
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
  if (textModel() !== (${reopen} ? chosenTextModel : "Automatic"))
    throw new Error("Unexpected text model in provider settings: " + textModel());
  if (${reopen} && find('[aria-label="Text model effort"]')?.innerText !== "Low")
    throw new Error("The text model lost its effort after restart");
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
    if (install()) {
      if (${reopen}) throw new Error("Lost the cached " + name + " CLI");
      if (${parent !== undefined}) {
        install().click();
        const failure = () => find(modal + ' .provider-detail [role="alert"]');
        await waitFor(() => installed() || failure(), 355000);
        if (failure()) throw new Error(failure().innerText);
      }
    }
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
  const parent = ${JSON.stringify(parent)};
  const checkDraft = async () => {
    await waitFor(() => prompt()?.checkVisibility() && inPanel('[aria-label="New thread"]'));
    await afterPaint();
    if (document.activeElement !== prompt() || promptValue() || inPanel('[role="log"]'))
      throw new Error("Expected a focused, empty composer with no thread selected");
    if (!prompt().closest("form").querySelector('[aria-label="Provider and model"]') || find('[aria-label="Thread provider"]'))
      throw new Error("Expected one provider and model picker in the composer");
    if (!prompt().closest("form").querySelector('button[type="submit"][aria-label="Send"]')?.disabled)
      throw new Error("Send is enabled on an empty draft");
  };
  if (parent) {
    document.querySelector('button[aria-label="New project"]').click();
    await waitFor(() => find(modal + " form"));
    const form = find(modal + " form");
    fill(form.elements.namedItem("name"), "Smoke Game");
    fill(form.elements.namedItem("parentFolder"), parent);
    const waitForCreation = async (condition, timeout) => {
      await waitFor(() => find('[role="alert"]') || condition(), timeout);
      const error = find('[role="alert"]');
      if (error) throw new Error(error.textContent);
    };
    const status = text => [...document.querySelectorAll('[role="status"]')].find(
      node => node.checkVisibility() && node.innerText.includes(text)
    );
    const opened = () => projectName() === "Smoke Game";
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
    await checkDraft();

    await waitFor(()=>find('button[aria-label="Settings"]'));
    find('button[aria-label="Settings"]').click();
    await waitFor(()=>buttonWithText("Providers"));
    buttonWithText("Providers").click();
    await waitFor(() => buttonWithText("Add custom model"));
    const claude = [...document.querySelectorAll(modal + " h3")].find(h => h.textContent === "Claude Code");
    claude.closest("button").click();
    await waitFor(() => find('[aria-label="Default model"]'));
    await waitFor(() => find('[aria-label="Enable smoke-claude"]'));
    await pickModel("Default model", "smoke-claude");
    await choose("Default model effort", "Low");
    const projects = buttonWithText("Projects");
    if (!projects) throw new Error("Missing Projects in Settings");
    projects.click();
    await waitFor(() => buttonWithText("Choose artwork"));
    if (find(artwork) || buttonWithText("Sky castle"))
      throw new Error("Artwork should be opt-in");
    buttonWithText("Choose artwork").click();
    await waitFor(() => buttonWithText("Sky castle"));
    if(buttonWithText("None").getAttribute("aria-pressed")!=="true" || find('[aria-label="Show thread history artwork"]'))
      throw new Error("New projects should start without artwork");
    buttonWithText("Sky castle").click();
    await waitFor(()=>find('[aria-label="Show thread history artwork"]')?.getAttribute("aria-checked")==="true");
    const name = find("#project-name");
    fill(name, "Renamed Game");
    name.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    const openIcons = async () => {
      buttonWithText("Choose icon").click();
      await waitFor(() => buttonWithText("Save icon"));
    };
    const saveIcon = async () => {
      await waitFor(() => !buttonWithText("Save icon").disabled);
      buttonWithText("Save icon").click();
      await waitFor(() => !buttonWithText("Save icon"));
    };
    await openIcons();
    const preview = modal + ' [aria-live="polite"]';
    for (const symbol of ["Shield", "Rocket", "Shield"]) {
      const tile = 'button[aria-label="' + symbol + '"]';
      await waitFor(() => find(tile + " svg"));
      find(tile).click();
      await waitFor(() => find(preview)?.textContent === symbol);
      if (!find(preview + ' svg.lucide-' + symbol.toLowerCase()))
        throw new Error("Missing icon when the preview label changed to " + symbol);
    }
    fill(find('[aria-label="Search all Lucide icons"]'), "ferris wheel");
    await waitFor(() => find('button[aria-label="FerrisWheel"] svg'));
    find('button[aria-label="Violet"]').click();
    find('button[aria-label="FerrisWheel"]').click();
    await waitFor(() => find(preview + ' svg.lucide-ferris-wheel[stroke="#8b5cf6"]'));
    const custom = 'input[aria-label="Custom color"]';
    fill(find(custom), "#40e2aa");
    const chosen = ' svg.lucide-ferris-wheel[stroke="#40e2aa"]';
    await waitFor(() => find(preview + chosen));
    await saveIcon();
    await waitFor(() => find(active + chosen) && projectName() === "Renamed Game");
    await openIcons();
    if (find(custom).value !== "#40e2aa") throw new Error("The custom color was not restored");
    buttonWithText("Emoji").click();
    const paste = 'input[placeholder="Paste an emoji"]';
    await waitFor(() => find(paste));
    fill(find(paste), "AB");
    await waitFor(() => find(paste).getAttribute("aria-invalid") === "true");
    if (!buttonWithText("Save icon").disabled) throw new Error("Accepted a monogram");
    buttonWithText("🚀").click();
    buttonWithText("Cancel").click();
    await waitFor(() => !buttonWithText("Save icon"));
    if (!find(active + chosen)) throw new Error("Cancel changed the project icon");
    await openIcons();
    buttonWithText("Emoji").click();
    await waitFor(() => find(paste));
    fill(find(paste), "👩🏽‍💻");
    await saveIcon();
    await waitFor(() => find(active).textContent.includes("👩🏽‍💻"));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d");
    context.fillStyle = "#ff8a4c";
    context.fillRect(0, 0, 32, 32);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "logo.png", { type: blob.type }));
    const upload = find(modal + ' input[aria-label="Import project logo"]');
    upload.files = transfer.files;
    upload.dispatchEvent(new Event("change", { bubbles: true }));
    await waitFor(() => find(active + " img"));
    await pickModel("Default model", "smoke-claude");
    await choose("Default model effort", "Medium");
    await closeDialog();
  }
  const game = projectName();
  if (game) {
    if (game !== "Renamed Game") throw new Error("The project name was not saved");
    await find(active + " img").decode();
    find(active).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
    const settingsItem = () => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === "Settings");
    await waitFor(settingsItem);
    settingsItem().click();
    await waitFor(() => find("#project-name")?.value === game);
    if (windows) {
      if (parent) {
        await waitFor(() => keyStatus() === "Using default");
        await checkConnect("project");
        await setKey("Override", "Project key");
      } else {
        await waitFor(() => keyStatus() === "Project key");
        find(modal + ' [aria-label="Remove OpenAI key"]').click();
        await waitFor(() => buttonWithText("Confirm removal"));
        buttonWithText("Confirm removal").click();
        await waitFor(() => keyStatus() === "Using default");
      }
    }
    await closeDialog();
  }
  if (game && !parent) {
    const log = inPanel('[role="log"]');
    const rows = () => log.querySelectorAll("[data-message]");
    const count = rows().length;
    if (root.scrollHeight > innerHeight || root.scrollWidth > innerWidth)
      throw new Error("The transcript should scroll inside the workspace");
    if (!log.textContent.includes(firstMessage) || !log.textContent.includes("Counter ready") ||
        !log.textContent.includes("Saved reply 119") || log.textContent.includes("First prompt") ||
        log.scrollHeight - log.clientHeight - log.scrollTop > 1)
      throw new Error("The saved conversation did not open on its latest page");
    if (log.querySelector('.thread-user button.thread-mention[title^="Open thread"]')?.textContent !== "@Project default")
      throw new Error("A saved thread mention should link to its thread");
    const composer = inPanel(".thread-composer");
    checkGlass(composer);
    const checkClearance = () => {
      const box = composer.getBoundingClientRect();
      if (log.getBoundingClientRect().bottom < box.bottom ||
          log.querySelector(".thread-transcript").lastElementChild.getBoundingClientRect().bottom > box.top ||
          log.scrollHeight - log.clientHeight - log.scrollTop > 1)
        throw new Error("The timeline should run behind the composer and keep the latest message above it");
    };
    checkClearance();
    const sample = "Compare src/main.ts with config.json and src/main.ts";
    typeMessage(sample);
    await afterPaint();
    const icons = [...prompt().querySelectorAll("svg use")];
    if (promptValue() !== sample || prompt().textContent !== sample || icons.length !== 3 ||
        icons.some(icon => !icon.getBBox().width) || icons[0].getAttribute("href") === icons[1].getAttribute("href"))
      throw new Error("Inline file icons did not preserve the draft");
    editorKey("Backspace");
    await afterPaint();
    if (promptValue() !== sample.slice(0, -1) || prompt().querySelectorAll("svg use").length !== 2)
      throw new Error("Editing a filename should update its icon");
    editorKey("z", { ctrlKey: true });
    await afterPaint();
    if (promptValue() !== sample || prompt().querySelectorAll("svg use").length !== 3)
      throw new Error("Undo did not restore the inline filename");
    typeMessage("A longer draft\\n".repeat(6));
    await afterPaint();
    checkClearance();
    typeMessage("");
    await afterPaint();
    checkClearance();
    if (log.querySelector("strong")?.textContent !== "Saved reply 119" ||
        log.querySelector("pre code")?.textContent.trim() !== "local counter = 1")
      throw new Error("The saved reply lost its Markdown formatting");
    await waitFor(() => new Set([...log.querySelectorAll("pre code span")].map(token => getComputedStyle(token).color)).size >= 3);
    const inline = log.querySelector('.reply-math.inline-block svg[aria-label="n"]');
    const display = log.querySelector(".reply-math.block svg");
    if (!inline?.getBBox().width || !display?.querySelector("rect")?.getBBox().width ||
        display.getBBox().height <= inline.getBBox().height)
      throw new Error("The saved reply lost inline or display math");
    await waitFor(() => log.querySelectorAll(".reply-diagram svg").length === 2 &&
      log.textContent.includes("Couldn’t render diagram"));
    const flow = log.querySelector(".pele-flowchart");
    const schema = log.querySelector(".pele-er");
    if (!flow?.querySelector("mfrac")?.getBoundingClientRect().width ||
        !schema?.getBBox().width || !schema.textContent.includes("PLAYER") ||
        log.querySelector(".reply-diagram :is(a, image, script, [href], [src])"))
      throw new Error("The saved diagrams lost their math, schema or link restrictions");
    if (!log.textContent.includes("A[Missing bracket") || !log.textContent.includes("Still readable"))
      throw new Error("A malformed diagram hid the source or the following text");
    const fence = flow.closest(".reply-diagram").parentElement;
    const toggle = fence.querySelector("button");
    toggle.click();
    await waitFor(() => fence.querySelector("code")?.textContent.includes("A[Samples]"));
    toggle.click();
    await waitFor(() => flow.checkVisibility());
    await waitFor(()=>inPanel('[aria-label="Thread usage"]')?.textContent==="110 tokens");
    const anchor = rows()[1];
    log.scrollTop = 100;
    const top = anchor.getBoundingClientRect().top;
    await waitFor(() => rows().length > count);
    await afterPaint();
    if (Math.abs(anchor.getBoundingClientRect().top - top) > 1)
      throw new Error("Loading older messages moved the reading position");
    log.querySelector("button")?.click();
    await waitFor(() => log.textContent.includes("First prompt"));
    if (rows().length !== 244) throw new Error("Missing or repeated messages");
    if (!log.textContent.includes("Turn · 45 tokens") || !log.textContent.includes("Turn · 65 tokens")) throw new Error("Missing turn usage");
    typeMessage("Unsent draft");
    await afterPaint();
    await checkMosaic();
    await checkPaused();
    prompt().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await afterPaint();
    if (promptValue() !== "Unsent draft" || find('[role="alert"]'))
      throw new Error("Enter should preserve the draft while paused");
    await clickTool("Resume thread");
    await waitFor(() => inPanel('button[aria-label="Pause thread"]:enabled') &&
      inPanel('button[aria-label="Open Studio"]:enabled') && inPanel('button[aria-label="Map edits"]:enabled') &&
      inPanel('button[aria-label="Send"]:enabled'));
    if (promptValue() !== "Unsent draft" || rows().length !== 244)
      throw new Error("Resuming should preserve the draft and history without replaying a turn");
    find('button[aria-label="Close Renamed Game"]').click();
    await waitFor(() => !find(active));
  }
  const projectsStart = performance.now();
  find(switcher).click();
  await waitFor(() => find(option) || find(modal)?.innerText.includes("No projects yet."));
  await afterPaint();
  const projectsMs = Math.round(performance.now() - projectsStart);
  const projectCount = document.querySelectorAll(option).length;
  if (projectCount && !game) throw new Error("Saved game did not open in a tab");
  if (game) {
    if (!find(option).textContent.includes(game)) throw new Error("Wrong name in project picker");
    await find(option + " img").decode();
    find(option).click();
    await waitFor(() => !find(modal) && projectName() === game && find('[role="tabpanel"]'));
    if (document.querySelectorAll(tabs).length !== 1) throw new Error("Duplicate project tabs");
  } else {
    find(modal + ' button[aria-label="Close"]').click();
    await waitFor(() => !find(modal));
  }
  if (game) {
    const projectTabs = () => [...document.querySelectorAll('[aria-label="Project views"] [role="tab"]')];
    const projectView = text => projectTabs().find(tab => tab.textContent.trim() === text);
    await waitFor(() => projectView("Assets"));
    const order = projectTabs().map(tab => tab.textContent.trim()).join(" / ");
    if (order !== "Threads / Map / Assets / My Game") throw new Error("Unexpected project tabs: " + order);
    const openProjectView = async (label) => {
      if (parent) return projectView(label).click();
      const search = await openPalette({ ctrlKey: true });
      fill(search, label.toLowerCase());
      await afterPaint();
      search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    };
    await openProjectView("Assets");
    await waitFor(() => find('button[aria-label="Create asset"]'));
    if (find('[aria-label="Toggle sidebar"]') || !find('button[aria-label="Settings"]') ||
      !find('button[aria-label="Usage"]')) throw new Error("Assets must keep the title bar utilities accessible");
    const card = () => find(".m5-catalog-card-main");
    const openCard = async (expectedPreview) => {
      const cover = () => card()?.querySelector("img");
      await waitFor(() => cover() && (!expectedPreview || cover().src === expectedPreview));
      const image = cover();
      await image.decode();
      card().click();
      return image.src;
    };
    const createVariation = async (text, save) => {
      const field = () => find('[aria-label="Generation prompt"]');
      await waitFor(() => field()?.checkVisibility());
      const generator = find('[aria-label="Generator"]');
      if (generator.innerText !== "Local preset") throw new Error("Expected offline generation");
      if (windows) {
        await choose("Generator", "GPT Image · ChatGPT plan");
        await waitFor(() => document.body.innerText.includes("Uses your ChatGPT plan through Codex"));
        await choose("Generator", "GPT Image · API key");
        await waitFor(() => document.body.innerText.includes("Using the project API key"));
        await choose("Generator", "Local preset");
      }
      await choose("Batch size", "2 results");
      fill(field(), text);
      await waitFor(() => action("Generate"));
      action("Generate").click();
      const expected = save === "Save revision" ? 3 : 2;
      await waitFor(() => action("Keep") && find('[aria-label="Variation filmstrip"]')?.children.length === expected);
      const original = () => find(".creator-media img");
      const preview = find('[aria-label="Variation filmstrip"] [aria-pressed="true"] img').src;
      await waitFor(() => original()?.src && original().src !== preview);
      await original().decode();
      if (original().naturalWidth !== 1280 || original().naturalHeight !== 720) throw new Error("The focused thumbnail is not the full image");
      action("Keep").click();
      await waitFor(() => action(save));
      action(save).click();
      return openCard(preview);
    };
    let savedPreview;
    if (parent) {
      await waitFor(() => action("Create asset"));
      action("Create asset").click();
      await createVariation("Sunrise over a blue mountain lake", "Save to catalog");
      await waitFor(() => action("Accept v1"));
      if (action("Upload to Roblox")) throw new Error("An unaccepted draft can upload");
      action("Accept v1").click();
      await waitFor(() => action("Upload to Roblox"));
      action("Revise").click();
      savedPreview = await createVariation("Sunset over a blue mountain lake", "Save revision");
    } else {
      savedPreview = await openCard();
    }
    await waitFor(() => action("Accept v2"));
    const savedImage = () => find(".m5-revision-preview img");
    await waitFor(() => savedImage()?.src && savedImage().src !== savedPreview);
    await savedImage().decode();
    if (savedImage().naturalWidth !== 1280 || savedImage().naturalHeight !== 720)
      throw new Error("The saved revision is not the full thumbnail");
    if (action("Upload to Roblox") || !action("v1")) throw new Error("Revision history or approval isolation failed");
    await openProjectView("Map");
    const mapButton = name => find('[aria-label="Game map"] button[aria-label="' + name + '"]');
    await waitFor(() => mapButton("Tap to count"));
    const details = () => find('[aria-label="Feature details"]');
    mapButton("Tap to count").click();
    await waitFor(() => details()?.innerText.includes("Saved progress"));
    [...details().querySelectorAll("button")].find(button => button.textContent==="Saved progress").click();
    await waitFor(() => details()?.querySelector("h2")?.textContent==="Saved progress");
    mapButton("Fit map").click();
    await waitFor(() => !details());
    const level = () => find('[aria-label="Zoom level"]').textContent;
    const initialZoom = level();
    mapButton("Zoom in").click();
    await waitFor(() => level() !== initialZoom);
    mapButton("Fit map").click();
    await waitFor(() => level() === initialZoom);
    const featureSearch = find('input[aria-label="Search features"]');
    fill(featureSearch,"Animated");
    await afterPaint();
    featureSearch.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
    await waitFor(() => details()?.querySelector("h2")?.textContent==="Animated numbers");
    if (find('section[aria-label="My Game"]')) throw new Error("Map includes My Game");
    projectView("My Game").click();
    await waitFor(() => find('section[aria-label="My Game"]')?.innerText.includes("1 saved"));
    if (find('[aria-label="Game map"]')) throw new Error("My Game includes the map");
    projectView("Threads").click();
    await openHistory();
    await waitFor(() => find(artwork));
    const memory = () => [...document.querySelectorAll(historyNav + " button")].find(node=>node.textContent==="Project memory");
    const enter = (name,value) => fill(find('[name="'+name+'"]'),value);
    await waitFor(memory);
    memory().click();
    await waitFor(()=>!find(historyNav) && buttonWithText("New fact"));
    if(parent){
      buttonWithText("New fact").click();
      await waitFor(()=>find('[name="factTitle"]'));
      enter("factTitle","Counter rules");
      enter("factBody","Increase once per click.");
      buttonWithText("Save fact").click();
    }
    await waitFor(()=>find(modal)?.innerText.includes("Increase once per click."));
    await closeDialog();
    await waitFor(() => prompt()?.checkVisibility());
    if (getComputedStyle(prompt()).fontSize !== "14px" ||
        (parent ? prompt().closest("form").offsetWidth !== 736 : prompt().closest("form").offsetWidth > activePanel().offsetWidth))
      throw new Error("Expected 14 px prompt text in the default 736 px chat column");
    const checkTurnSettings = () => waitFor(() =>
      inPanel('[aria-label="Permission mode"]')?.textContent.includes("Auto-accept edits") &&
      effortIs("Persistent"));
    if(parent) {
      const sendFirst = async (message, title, running = false) => {
        typeMessage(message);
        await afterPaint();
        editorKey("Enter", { shiftKey: true });
        await afterPaint();
        if (promptValue() !== message + "\\n" || !prompt().isContentEditable)
          throw new Error("Shift+Enter did not insert a newline");
        editorKey("Backspace");
        await afterPaint();
        prompt().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        if (running) {
          const allow = () => [...document.querySelectorAll("button")].find(b => b.textContent === "Allow once" && !b.disabled);
          await waitFor(allow, 120000);
          await waitFor(() => agentCount("waiting for permission") && !agentCount("running"));
          allow().click();
          await waitFor(() => agentCount("running") && !agentCount("waiting for permission"));
        }
        await waitFor(() => find('[role="alert"]') ||
          (inPanel('[role="log"]')?.textContent.includes(running ? "Planning counter" : "Counter ready") &&
          !!inPanel('[aria-label="Stop"]') === running &&
          inPanel(".thread-head h2")?.textContent === title), 120000);
        const log = inPanel('[role="log"]');
        await openHistory();
        if (find(historyNav + ' button[aria-current="true"]')?.title !== title)
          throw new Error("Missing active thread in history");
        await closeHistory();
        if (running) {
          await waitFor(() => log.innerText.includes("Running Resolve-Path"));
          const group = log.querySelector("details");
          if (!group || group.open || log.innerText.includes("counter.ts"))
            throw new Error("The running tool should be visible with earlier calls folded");
          const summary = group.querySelector("summary");
          const motion = matchMedia("(prefers-reduced-motion: no-preference) and (forced-colors: none)").matches;
          const shimmers = node => node.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === Infinity);
          if (shimmers(summary).length !== Number(motion))
            throw new Error("The active tool shimmer did not respect motion preferences");
          summary.click();
          await afterPaint();
          if (!group.innerText.includes("counter.ts") || group.innerText.split("Resolve-Path").length !== 2 ||
              shimmers(group).length !== Number(motion))
            throw new Error("Expanding tool activity lost a call");
          const command = [...group.querySelectorAll("li summary")].find(node => node.innerText.includes("Resolve-Path"));
          command?.click();
          if (!group.innerText.includes("Resolve-Path ."))
            throw new Error("The full command should be available on demand");
          summary.click();
          if (group.open || group.innerText.includes("counter.ts")) throw new Error("The tool group did not fold");
        }
        if (find('[role="alert"]') || log?.querySelectorAll("[data-message]").length !== (running ? 4 : 2) ||
            !log.textContent.includes(message) || promptValue() !== "" || inPanel('[aria-label="Provider and model"]'))
          throw new Error("First send failed: " + document.body.innerText.slice(0,400));
      };
      await waitFor(()=>inPanel('[aria-label="Provider and model"]')?.innerText.includes("smoke-claude") && effortIs("Medium"));
      await sendFirst("Plan the counter.", "Project default", true);
      await waitFor(()=>inPanel('[aria-label="Claude Code model"]')?.innerText.includes("smoke-claude"),120000);
      openSettings();
      await waitFor(() => buttonWithText("Providers"));
      buttonWithText("Providers").click();
      await waitFor(textModel);
      await pickModel("Text model", chosenTextModel);
      await choose("Text model effort", "Low");
      await closeDialog();
      inPanel('button[aria-label="Panel actions"]').click();
      await waitFor(() => action("Split right"));
      action("Split right").click();
      await checkDraft();
      const model = () => inPanel('[aria-label="Provider and model"]');
      const search = () => find('[aria-label="Search models"]');
      const press = (element, key) => element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      model().click();
      await waitFor(search);
      await afterPaint();
      const pickerLeft = find('[aria-label="Model picker"]').getBoundingClientRect().left;
      checkGlass(find('[aria-label="Model picker"]'));
      if (Math.abs(pickerLeft - prompt().closest("form").getBoundingClientRect().left) > 1)
        throw new Error("The model picker and composer should share a left edge");
      find('[aria-label="Codex"]').click();
      await waitFor(() => find('[aria-label="Codex"][aria-pressed="true"]'));
      if (buttonWithText("Codex · Default")) throw new Error("Unexpected default model row");
      find('button[aria-label="Add a custom model"]').click();
      await waitFor(() => find('[aria-label="Model ID"]'));
      fill(find('[aria-label="Model ID"]'), "custom-codex");
      await waitFor(() => !find('[aria-label="Add model"]').disabled);
      find('[aria-label="Add model"]').click();
      await waitFor(() => model().innerText.includes("custom-codex") && !find('[aria-label="Model ID"]'));
      if (composerEffort()) throw new Error("Custom model should have no effort meter");
      fill(search(), "smoke-claude");
      const rowEffort = () => find('[aria-label="smoke-claude effort"]');
      await waitFor(rowEffort);
      const favorite = () => find('[aria-label="Favorite smoke-claude"]');
      if (favorite().getAttribute("aria-pressed") !== "true") favorite().click();
      await waitFor(() => favorite()?.getAttribute("aria-pressed") === "true");
      find('[aria-label="Favorites"]').click();
      await waitFor(() => rowEffort() && find('[aria-label="Favorites"][aria-pressed="true"]'));
      press(rowEffort(), "End");
      await waitFor(() => model().innerText.includes("smoke-claude") && effortIs("High"));
      find('[aria-label="Codex"]').click();
      await waitFor(() => buttonWithText("smoke-codex"));
      buttonWithText("smoke-codex").click();
      await waitFor(() => model().innerText.includes("smoke-codex"));
      const levels = [...document.querySelectorAll(".effort-labels button")].map(b => b.textContent);
      if (levels.join() !== "Low,Medium,High,Extra High,Max,Ultra,Persistent" || !effortIs("Medium"))
        throw new Error("Wrong Codex levels or default: " + levels.join());
      model().click();
      await waitFor(() => !search());
      press(composerEffort(), "Home");
      await waitFor(() => effortIs("Low"));
      const meter = composerEffort().getBoundingClientRect();
      composerEffort().dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true, isPrimary: true, clientX: meter.right - 1, clientY: meter.top + meter.height / 2
      }));
      await afterPaint();
      if (!effortIs("Low") || !prompt().closest("form").innerText.includes("Persistent"))
        throw new Error("Hover should preview Persistent while leaving Low selected");
      press(composerEffort(), "End");
      await waitFor(() => effortIs("Persistent"));
      if (search() || promptValue()) throw new Error("Changing composer effort opened the picker or edited the draft");
      inPanel('[aria-label="Permission mode"]').click();
      const permission = label => find('[aria-label="Permissions"] button[aria-label="' + label + '"]');
      await waitFor(() => permission("Supervised")?.getAttribute("aria-pressed") === "true");
      permission("Full access").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      await waitFor(() => find(".permission-preview strong")?.innerText === "Full access");
      if (permission("Supervised").getAttribute("aria-pressed") !== "true")
        throw new Error("Preview changed permissions");
      for (const label of ["Auto", "Full access", "Auto-accept edits"]) {
        permission(label).click();
        await waitFor(() => permission(label)?.getAttribute("aria-pressed") === "true");
      }
      await checkTurnSettings();
      await sendFirst(firstMessage, "Counter updates");
      const hint = "Test the counter.";
      const useHint = () => inPanel('[aria-label="Use suggested prompt"]');
      const offered = () => prompt().getAttribute("aria-placeholder") === hint && useHint()?.innerText === "Tab";
      await waitFor(offered);
      typeMessage(" ");
      await waitFor(() => !useHint() && prompt().getAttribute("aria-placeholder") !== hint);
      if (!press(prompt(), "Tab") || promptValue() !== " ") throw new Error("Tab replaced a draft");
      typeMessage("");
      await waitFor(offered);
      if (promptValue() || press(prompt(), "Tab")) throw new Error("Tab did not accept the hint");
      await waitFor(() => promptValue() === hint && !offered());
      typeMessage("My own draft");
      await afterPaint();
      if (!press(prompt(), "Tab") || promptValue() !== "My own draft" || !prompt().isContentEditable ||
          inPanel('[role="log"]').textContent.includes(hint))
        throw new Error("The hint was sent or overwrote the draft");
      typeMessage("");
      await waitFor(offered);
      useHint().click();
      await waitFor(() => promptValue() === hint && document.activeElement === prompt());
      typeMessage("");
      await waitFor(offered);
      if (press(prompt(), "Escape")) throw new Error("Escape did not dismiss the hint");
      await waitFor(() => !offered() && !promptValue());
      if (!press(prompt(), "Tab")) throw new Error("Dismissed hint captured Tab");
      await waitFor(() => agentCount("running") && agentCount("done this session"));
      await checkMosaic();
    }
    await waitFor(() => inPanel(".thread-head h2")?.textContent === "Counter updates");
    const heading = inPanel(".thread-head h2");
    const rect = heading.getBoundingClientRect();
    heading.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, button: 2, clientX: rect.left, clientY: rect.top
    }));
    await waitFor(() => find(".panel-actions")?.checkVisibility() && find(".panel-actions").innerText.includes("Split right"));
    find(".panel-actions").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await waitFor(() => !find(".panel-actions"));
    const branch = inPanel(".thread-branch");
    if (!branch?.checkVisibility() || branch.innerText !== "rofoundry/counter-updates")
      throw new Error("Expected a branch from the generated title, got " + branch?.innerText);
    if (inPanel('[aria-label="Codex model"]')?.innerText.includes("smoke-claude")) throw new Error("Claude project model leaked into Codex");
    if (!parent && promptValue() !== "Unsent draft") throw new Error("Lost the thread draft");
    if(!inPanel('[aria-label="Codex model"]')||!composerEffort())throw new Error("Missing Codex thread controls");
    await checkTurnSettings();
    if (!parent) {
      await waitFor(()=>inPanel('[aria-label="Thread usage"]')?.textContent === "110 tokens");
    }
    await clickTool("Thread changes");
    await waitFor(()=>find(modal)?.innerText.includes("No changes yet."));
    await closeDialog();
    await clickTool("Map edits");
    await waitFor(()=>find(modal+' [name="partName"]'));
    enter("partName","Pier");
    await waitFor(()=>find(modal+' [name="partName"]').value==="Pier" && find(modal).innerText.includes("Open Studio for this thread first."));
    if(!buttonWithText("Start capture")?.disabled)throw new Error("Map capture needs a connected Studio");
    await closeDialog();
    await clickTool("Review branch");
    await waitFor(()=>buttonWithText("Approve and merge") || find('[role="alert"]'));
    if (!buttonWithText("Approve and merge")?.disabled || !find(modal+' [aria-label="Commit diff"]') || !find(modal+' [aria-label="Playtest evidence"]')?.innerText.includes("No verdicts"))
      throw new Error("An unchanged branch must show missing evidence and disable merging");
    await closeDialog();
    await clickTool("Publish");
    await waitFor(()=>buttonWithText("Review staging"));
    if (!buttonWithText("Promote to live")?.disabled || !find(modal+' [aria-label="Publication history"]')?.innerText.includes("No versions"))
      throw new Error("New games must have empty history and no live promotion");
    buttonWithText("Review staging").click();
    await waitFor(()=>find(modal+' [name="placeId"]') || find('[role="alert"]'));
    const reviewError = find(modal+' [role="alert"]');
    if (reviewError && !find(modal+' [name="placeId"]')) throw new Error("Cannot review the game: " + reviewError.textContent);
    if(!find(modal+' [name="apiKey"][type="password"]') || !/^[a-f0-9]{40,64}$/.test(find(modal+" .font-mono").innerText) || !buttonWithText("Confirm staging…")) throw new Error("The staging review did not show a commit and key field");
    await waitFor(()=>buttonWithText("Decline"));
    buttonWithText("Decline").click();
    await waitFor(()=>buttonWithText("Review staging") && buttonWithText("Promote to live")?.disabled);
    await closeDialog();
    if (parent) {
      const idlePause = 'button[aria-label="Pause thread"]:enabled:not([aria-haspopup])';
      await waitFor(() => inPanel(idlePause));
      await clickTool("Pause thread");
      await checkPaused();
      typeMessage(replyDraft);
      find('button[aria-label="New thread"]').click();
      await checkDraft();
      typeMessage(hiddenDraft);
      await hidePanel();
    }
    find('button[aria-label="New thread"]').click();
    await checkDraft();
    if (parent) {
      typeMessage(visibleDraft);
      const model = () => inPanel('[aria-label="Provider and model"]');
      model().click();
      await waitFor(() => find('[aria-label="Codex"]'));
      find('[aria-label="Codex"]').click();
      await waitFor(() => buttonWithText("smoke-codex"));
      buttonWithText("smoke-codex").click();
      await waitFor(() => model().innerText.includes("smoke-codex"));
      model().click();
      await waitFor(() => !find('[aria-label="Search models"]'));
      const press = async (target, key) => {
        target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        await afterPaint();
      };
      await press(composerEffort(), "End");
      await waitFor(() => effortIs("Persistent"));
      const vertical = find('[role="separator"][aria-orientation="vertical"]');
      await press(vertical, "ArrowLeft");
      await press(vertical, "ArrowLeft");
      await press(find('[role="separator"][aria-orientation="horizontal"]'), "ArrowDown");
      inPanel('button[aria-label="Focus thread"]').click();
      await waitFor(() => inPanel('button[aria-label="Restore panels"]'));
    } else {
      typeMessage("New idea");
      await afterPaint();
      find('button[aria-label="New thread"]').click();
      await checkDraft();
      typeMessage("Another idea");
      await afterPaint();
      projectView("Assets").click();
      await waitFor(() => find('button[aria-label="Create asset"]'));
      projectView("My Game").click();
      await waitFor(() => find('section[aria-label="My Game"]'));
      projectView("Threads").click();
      await waitFor(() => prompt()?.checkVisibility());
      await afterPaint();
      const drafts = [...document.querySelectorAll('.mosaic-panel [aria-label="New thread"] .thread-composer [role="textbox"]')];
      const idea = drafts.find(field => promptValue(field) === "New idea");
      if (drafts.length !== 2 || !idea?.checkVisibility() || promptValue() !== "Another idea")
        throw new Error("Switching project views mixed up the two unsent drafts");
      await hidePanel();
      if (document.querySelectorAll(".mosaic-panel").length !== 3) throw new Error("Hide removed the wrong panels");
      await selectCounter();
      if (promptValue() !== "Unsent draft") throw new Error("Draft leaked between threads");
      idea.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
      idea.focus();
      await waitFor(() => prompt() === idea);
      if (promptValue() !== "New idea") throw new Error("Lost the new thread draft");
      find('button[aria-label="Close Renamed Game"]').click();
      await waitFor(() => !find(active));
      [...document.querySelectorAll("main button")].find(button => button.textContent.includes(game)).click();
      await waitFor(() => prompt()?.checkVisibility());
      await afterPaint();
      if (document.activeElement !== prompt() || promptValue() !== "New idea")
        throw new Error("Reopening a project did not focus its saved draft");
      await selectCounter();
      if (promptValue() !== "Unsent draft") throw new Error("Reopening lost the conversation draft");
      await openHiddenDraft("Another idea");
      await selectCounter();
    }
  }
  const storyMode = ${JSON.stringify(stories)};
  if (storyMode) {
    openSettings();
    await waitFor(() => buttonWithText("Appearance"));
    buttonWithText("Appearance").click();
    await waitFor(() => buttonWithText("Create theme"));
    find('[title="Use Default for light and dark"]').click();
    buttonWithText(storyMode === "light" ? "Light" : "Dark").click();
    await waitFor(() => root.dataset.mode === storyMode && root.dataset.theme === "default");
    await closeDialog();
    if (promptValue() !== "Unsent draft") throw new Error("Missing draft before preview");
    [...document.querySelectorAll('[aria-label="Project views"] [role="tab"]')].find(t=>t.textContent.trim()==="Assets").click();
    await waitFor(()=>action("Catalog") || action("UI"));
    action("Catalog")?.click();
    await waitFor(()=>action("UI"));
    action("UI").click();
    const card=()=>find('button[aria-label="Open story tests/hud.story.luau"]');
    await waitFor(card);
    await waitFor(()=>card().querySelector("img") || card().innerText.includes("unavailable"),480000);
    if (!card().querySelector("img")) throw new Error("Missing HUD thumbnail: " + card().innerText);
    await card().querySelector("img").decode();
    window.openSmokeStory = async () => {
      card().click();
      const preview = () => find('canvas[aria-label="Story preview"][data-ready="true"]');
      const error = () => find('.story-viewer [role="alert"]');
      const ready = async () => {
        await waitFor(() => preview() || error(), 480000);
        if (error()) throw new Error(error().innerText);
        await afterPaint();
      };
      await ready();
      if (!action("Rebuild")) throw new Error("Cannot rebuild an open story");
      if (storyMode === "dark") {
        const previous = preview();
        action("Rebuild").click();
        await waitFor(() => preview() !== previous);
        await ready();
      }
      await choose("Device", "Phone · 390 × 844");
      await ready();
      if (preview().width !== 390 || preview().height !== 844) throw new Error("Phone viewport did not resize");
      await choose("Device", "Desktop · 960 × 540");
      await ready();
      const canvas = preview();
      if (!canvas.getContext("webgl2")) throw new Error("No WebGL2 renderer");
      const point = (element, y, types, x = 480) => {
        const box = element.getBoundingClientRect();
        for (const type of types)
          element.dispatchEvent(new PointerEvent(type, {
            bubbles:true, clientX:box.left+box.width*x/960,clientY:box.top+box.height*y/540,
            pointerId:1,pointerType:"mouse",isPrimary:true,buttons:type==="pointerdown"?1:0
          }));
      };
      const clickAdd = () => point(canvas,292,["pointermove","pointerdown","pointerup"]);
      clickAdd();
      const picker = () => find('[aria-label="Select story element"]');
      const inspect = async () => {
        action("Comment").click();
        await waitFor(()=>picker()||error());
        if(error())throw new Error(error().innerText);
        point(picker(),244,["pointerdown"],550);
        await waitFor(()=>find('[aria-label="Element text"]'));
        return find('[aria-label="Element text"]').innerText;
      };
      const expectCount = async (count) => {
        const deadline = performance.now() + 8000;
        for (;;) {
          await afterPaint();
          const text = await inspect();
          if (text === "Count " + count) return;
          if (performance.now() > deadline) throw new Error("Expected Count " + count + ", got " + text);
          action("Play").click();
          await waitFor(() => !picker());
        }
      };
      await expectCount(1);
      action("Play").click();
      await waitFor(() => !picker());
      const double = find('input[aria-label="Double"]');
      if (!double) throw new Error("No Double control in " + find(".story-viewer").innerText);
      double.click();
      await afterPaint();
      clickAdd();
      await expectCount(3);
      const note = () => find('[aria-label="Comment on selection"]');
      fill(note(), "Use a bolder count.");
      await waitFor(()=>action("Pin comment"));
      action("Pin comment").click();
      await waitFor(()=>!note());
      point(picker(),292,["pointerdown"]);
      await waitFor(note);
      fill(note(), "Make this button wider.");
      await waitFor(() => action("Add to draft"));
      await Promise.all(find(".story-tools").getAnimations({subtree:true}).map(a => a.finished.catch(() => {})));
      await afterPaint();
    };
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
  const mode = process.env["ROFOUNDRY_SMOKE_CREATE"];
  const parent = process.env["ROFOUNDRY_SMOKE_PARENT"] || directory;
  const stories = mode === "reopen" ? (process.env["ROFOUNDRY_SMOKE_STORIES"] ?? "") : "";
  const page = yield* Effect.tryPromise({
    try: () =>
      window.webContents.executeJavaScript(
        readPage(mode === "1" ? parent : undefined, mode === "reopen", stories),
        true,
      ),
    catch: (cause) => new SmokeError({ reason: String(cause) }),
  }).pipe(
    Effect.tapError((error) =>
      fs.writeFileString(path.join(directory, "failure.txt"), error.reason),
    ),
  );
  const report = yield* Schema.decodeUnknownEffect(PageReport)(page).pipe(
    Effect.mapError((error) => new SmokeError({ reason: error.message })),
  );
  if (stories) {
    const gallery = yield* Effect.promise(() => window.webContents.capturePage());
    yield* fs.writeFile(path.join(directory, "gallery.png"), gallery.toPNG());
    yield* Effect.tryPromise({
      try: () => window.webContents.executeJavaScript("window.openSmokeStory()", true),
      catch: (cause) => new SmokeError({ reason: String(cause) }),
    }).pipe(
      Effect.tapError((error) =>
        fs.writeFileString(path.join(directory, "failure.txt"), error.reason),
      ),
    );
  }
  const image = yield* Effect.promise(() => window.webContents.capturePage());

  yield* fs.makeDirectory(directory, { recursive: true });
  yield* fs.writeFile(path.join(directory, "window.png"), image.toPNG());
  if (stories) {
    yield* Effect.tryPromise({
      try: () =>
        window.webContents.executeJavaScript(
          `(async () => {
        [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Add to draft").click();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const draft = (${editorText})(document.querySelector('.mosaic-panel[data-active="true"] .thread-composer [role="textbox"]'));
        for (const part of ["Unsent draft", "hud.story.luau", "Counter.Panel.Count", "Use a bolder count.", "Counter.Panel.Press", "Make this button wider."])
          if (!draft.includes(part)) throw new Error("Story comment lost " + part);
      })()`,
          true,
        ),
      catch: (cause) => new SmokeError({ reason: String(cause) }),
    }).pipe(
      Effect.tapError((error) =>
        fs.writeFileString(path.join(directory, "failure.txt"), error.reason),
      ),
    );
  }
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
