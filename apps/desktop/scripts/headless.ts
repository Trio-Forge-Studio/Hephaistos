// Runs the built app offscreen on a throwaway profile, so an agent can look at the UI and drive it
// without a window on the desktop and without touching the real data folder. Development only.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import * as Schema from "effect/Schema";

import {
  desktopDirectory,
  electronEnvironment,
  ensureElectron,
  repositoryRoot,
  requireBundles,
} from "./electron.ts";

const sessionDirectory = NodePath.join(repositoryRoot, ".headless");
const sessionFile = NodePath.join(sessionDirectory, "session.json");
const profileDirectory = NodePath.join(sessionDirectory, "profile");
const logFile = NodePath.join(sessionDirectory, "electron.log");
const READY_TIMEOUT_MS = 60_000;

const usage = `Usage: vp run headless <command>

  start [--size 1280x800] [--profile <home>] [--keep-profile] [--fake-mic <wav>]
                         Start the built app offscreen. --profile copies a data folder, such as the
                         home of a smoke:project run. --keep-profile reuses the last profile.
                         --fake-mic makes the WAV file the only microphone.
  stop                   Stop the app.
  eval <expression>      Evaluate JavaScript in the page and print the result as JSON.
  wait <expression> [--timeout 10000]
                         Wait until the expression is truthy.
  hover <selector>       Move the mouse to the center of an element.
  click <selector>       Click the center of an element.
  type <text>            Insert text into the focused element.
  press <key>            Press a key, such as Escape, Enter or Control+K.
  theme <light|dark>     Use the Default theme in light or dark mode.
  shot [file] [--selector <css>] [--pad 8] [--scale 2]
                         Save a PNG of the window or of one element. The default file is
                         .headless/shot.png.`;

const Session = Schema.Struct({ pid: Schema.Finite, port: Schema.Finite, size: Schema.String });
const Targets = Schema.Array(
  Schema.Struct({ type: Schema.String, url: Schema.String, webSocketDebuggerUrl: Schema.String }),
);
const Reply = Schema.Struct({
  id: Schema.optional(Schema.Finite),
  result: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  error: Schema.optional(Schema.Struct({ message: Schema.String })),
});
const Evaluation = Schema.Struct({
  result: Schema.Struct({ value: Schema.optional(Schema.Unknown) }),
  exceptionDetails: Schema.optional(
    Schema.Struct({
      text: Schema.String,
      exception: Schema.optional(Schema.Struct({ description: Schema.optional(Schema.String) })),
    }),
  ),
});
const Box = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
type Box = typeof Box.Type;
const Screenshot = Schema.Struct({ data: Schema.String });
const Version = Schema.Struct({ "User-Agent": Schema.String, webSocketDebuggerUrl: Schema.String });

const decodeSession = Schema.decodeUnknownSync(Schema.fromJsonString(Session));
const decodeTargets = Schema.decodeUnknownSync(Targets);
const decodeReply = Schema.decodeUnknownSync(Schema.fromJsonString(Reply));
const decodeEvaluation = Schema.decodeUnknownSync(Evaluation);
const decodeBox = Schema.decodeUnknownSync(Schema.NullOr(Box));
const decodeScreenshot = Schema.decodeUnknownSync(Screenshot);
const decodeVersion = Schema.decodeUnknownSync(Version);

function fail(message: string): never {
  process.stderr.write(`headless: ${message}\n`);
  process.exit(1);
}

const [command = "", ...rest] = process.argv.slice(2);
const valued = new Set([
  "--size",
  "--profile",
  "--fake-mic",
  "--timeout",
  "--selector",
  "--pad",
  "--scale",
]);
const options = new Map<string, string>();
const positional: Array<string> = [];
for (let index = 0; index < rest.length; index++) {
  const arg = rest[index] ?? "";
  if (valued.has(arg)) options.set(arg, rest[++index] ?? fail(`${arg} needs a value`));
  else if (arg.startsWith("--")) options.set(arg, "");
  else positional.push(arg);
}
const argument = (name: string) => positional[0] ?? fail(`${command} needs ${name}\n\n${usage}`);
const numberOption = (name: string, fallback: number) => {
  const value = Number(options.get(name) ?? fallback);
  return Number.isFinite(value) && value >= 0 ? value : fail(`${name} must be a number`);
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The browser endpoint of the session's app, if a Rofoundry app answers on its DevTools port. */
const browserEndpoint = async (port: number) => {
  const response = await fetch(`http://127.0.0.1:${port}/json/version`).catch(() => undefined);
  if (response === undefined) return undefined;
  const version = decodeVersion(await response.json());
  return version["User-Agent"].includes(" Rofoundry/") ? version.webSocketDebuggerUrl : undefined;
};

/** The recorded session, when its app still runs. A PID alone could belong to another process. */
const readSession = async () => {
  if (!NodeFS.existsSync(sessionFile)) return undefined;
  const session = decodeSession(NodeFS.readFileSync(sessionFile, "utf8"));
  return isAlive(session.pid) && (await browserEndpoint(session.port)) !== undefined
    ? session
    : undefined;
};

const waitForExit = async (pid: number, deadline: number): Promise<boolean> => {
  if (!isAlive(pid)) return true;
  if (Date.now() > deadline) return false;
  await sleep(100);
  return waitForExit(pid, deadline);
};

/** Closes the app the way its window would, and kills it only if it is still running 10 s later. */
const stopSession = async () => {
  const session = await readSession();
  NodeFS.rmSync(sessionFile, { force: true });
  if (session === undefined) return false;
  const endpoint = await browserEndpoint(session.port);
  if (endpoint !== undefined) {
    const socket = new WebSocket(endpoint);
    socket.addEventListener("open", () =>
      socket.send(JSON.stringify({ id: 1, method: "Browser.close" })),
    );
  }
  if (await waitForExit(session.pid, Date.now() + 10_000)) return true;
  if (process.platform === "win32")
    NodeChildProcess.spawnSync("taskkill", ["/pid", String(session.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  else process.kill(-session.pid, "SIGKILL");
  if (!(await waitForExit(session.pid, Date.now() + 10_000)))
    fail(`could not stop Electron ${session.pid}`);
  return true;
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address !== null
          ? resolve(address.port)
          : reject(new Error("no free port")),
      );
    });
  });

const pageTarget = async (port: number) => {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  const targets = decodeTargets(await response.json());
  return targets.find((target) => target.type === "page" && target.url.startsWith("file:"));
};

const connect = async (port: number) => {
  const target = (await pageTarget(port)) ?? fail("the app has no page yet");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let next = 0;
  const waiting = new Map<number, (reply: typeof Reply.Type) => void>();
  socket.addEventListener("message", (event) => {
    const reply = decodeReply(String(event.data));
    if (reply.id === undefined) return;
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  });
  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = ++next;
      waiting.set(id, (reply) =>
        reply.error
          ? reject(new Error(`${method}: ${reply.error.message}`))
          : resolve(reply.result ?? {}),
      );
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression: string) => {
    const evaluation = decodeEvaluation(
      await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
    );
    const exception = evaluation.exceptionDetails;
    if (exception) throw new Error(exception.exception?.description ?? exception.text);
    return evaluation.result.value;
  };
  const waitFor = async (expression: string, timeout: number) => {
    const deadline = Date.now() + timeout;
    const poll = async (): Promise<void> => {
      if (await evaluate(`!!(${expression})`)) return;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${expression}`);
      await sleep(100);
      return poll();
    };
    return poll();
  };
  return { send, evaluate, waitFor, close: () => socket.close() };
};

type Page = Awaited<ReturnType<typeof connect>>;

const boxOf = async (page: Page, selector: string) => {
  const box = decodeBox(
    await page.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element || !element.checkVisibility()) return null;
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    })()`),
  );
  return box ?? fail(`no visible element matches ${selector}`);
};

const pointAt = async (page: Page, selector: string) => {
  const box = await boxOf(page, selector);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  return point;
};

const modifierBits: Record<string, number> = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8 };

const press = async (page: Page, chord: string) => {
  const parts = chord.split("+");
  const key = parts.pop() || "+";
  let modifiers = 0;
  for (const part of parts)
    modifiers |= modifierBits[part] ?? fail(`unknown modifier ${part} in ${chord}`);
  const printable = key.length === 1;
  const text = printable && (modifiers & ~8) === 0 ? key : undefined;
  const event = {
    key,
    code: printable ? (/[a-z]/i.test(key) ? "Key" + key.toUpperCase() : "") : key,
    modifiers,
    windowsVirtualKeyCode: printable ? key.toUpperCase().charCodeAt(0) : 0,
  };
  await page.send("Input.dispatchKeyEvent", {
    type: text === undefined ? "rawKeyDown" : "keyDown",
    text,
    ...event,
  });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
};

const isInside = (path: string, folder: string) => {
  const relative = NodePath.relative(NodePath.resolve(folder), NodePath.resolve(path));
  return !relative.startsWith("..") && !NodePath.isAbsolute(relative);
};

const checkProfile = (source: string) => {
  const appData = process.env["APPDATA"];
  const protectedFolders = [
    NodePath.join(repositoryRoot, ".rofoundry"),
    ...(appData === undefined ? [] : [NodePath.join(appData, "Rofoundry")]),
  ];
  if (protectedFolders.some((folder) => isInside(source, folder)))
    fail("--profile cannot copy the real or dev data folder: its threads point at your projects");
  if (isInside(source, sessionDirectory)) fail("--profile cannot copy the headless profile");
  if (!NodeFS.existsSync(NodePath.join(source, "rofoundry.sqlite")))
    fail(`${source} holds no rofoundry.sqlite`);
};

const isReady = async (port: number) => {
  if ((await pageTarget(port).catch(() => undefined)) === undefined) return false;
  const page = await connect(port);
  const ready = await page.evaluate(
    `document.readyState === "complete" && !!document.querySelector("#root")?.childElementCount`,
  );
  page.close();
  return ready === true;
};

// `vp run` keeps its commands in a Windows job that ends every process in it when the command
// exits, and a detached child stays in that job. WMI starts the app outside it.
const launchOutsideJob = `
$startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{
  ShowWindow = [uint16]0
  EnvironmentVariables = [string[]]($env:HEADLESS_ENVIRONMENT -split "\`n")
}
$created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CommandLine = $env:HEADLESS_COMMAND
  CurrentDirectory = $env:HEADLESS_DIRECTORY
  ProcessStartupInformation = $startup
}
if ($created.ReturnValue -ne 0) { exit $created.ReturnValue }
$created.ProcessId`;

/** Starts the app in the background with its output in the log, and returns the PID to stop. */
const launch = (commandLine: ReadonlyArray<string>, environment: NodeJS.ProcessEnv) => {
  if (process.platform !== "win32") {
    const log = NodeFS.openSync(logFile, "w");
    const child = NodeChildProcess.spawn(commandLine[0] ?? "", commandLine.slice(1), {
      cwd: desktopDirectory,
      detached: true,
      stdio: ["ignore", log, log],
      env: environment,
    });
    child.unref();
    return child.pid ?? fail("Electron did not start");
  }
  const quoted = commandLine.map((part) => `"${part}"`).join(" ");
  const result = NodeChildProcess.spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", launchOutsideJob],
    {
      encoding: "utf8",
      windowsHide: true,
      env: {
        ...process.env,
        HEADLESS_COMMAND: `cmd.exe /d /s /c "${quoted} > "${logFile}" 2>&1"`,
        HEADLESS_DIRECTORY: desktopDirectory,
        HEADLESS_ENVIRONMENT: Object.entries(environment)
          .filter(([name, value]) => value !== undefined && !name.startsWith("="))
          .map(([name, value]) => `${name}=${value}`)
          .join("\n"),
      },
    },
  );
  const pid = Number(result.stdout.trim());
  return result.status === 0 && Number.isInteger(pid) && pid > 0
    ? pid
    : fail(`Electron did not start: ${result.stderr.trim() || result.stdout.trim()}`);
};

const start = async () => {
  requireBundles();
  const size = options.get("--size") ?? "1280x800";
  if (!/^\d+x\d+$/.test(size)) fail("--size must be <width>x<height>");
  const source = options.get("--profile");
  if (source !== undefined) checkProfile(source);
  const fakeMic = options.get("--fake-mic");
  const microphone =
    fakeMic === undefined
      ? []
      : [
          "--use-fake-device-for-media-stream",
          `--use-file-for-fake-audio-capture=${NodePath.resolve(fakeMic)}`,
        ];
  if (fakeMic !== undefined && !NodeFS.statSync(fakeMic, { throwIfNoEntry: false })?.isFile())
    fail(`--fake-mic needs a WAV file, ${fakeMic} is not one`);
  if (await stopSession()) process.stdout.write("headless: stopped the previous session\n");
  if (!options.has("--keep-profile")) {
    NodeFS.rmSync(profileDirectory, { recursive: true, force: true, maxRetries: 5 });
    if (source !== undefined) NodeFS.cpSync(source, profileDirectory, { recursive: true });
  }
  NodeFS.mkdirSync(profileDirectory, { recursive: true });

  const port = await freePort();
  const pid = launch(
    [ensureElectron(), desktopDirectory, `--remote-debugging-port=${port}`, ...microphone],
    electronEnvironment({ ROFOUNDRY_HOME: profileDirectory, ROFOUNDRY_HEADLESS: size }),
  );
  NodeFS.writeFileSync(sessionFile, JSON.stringify({ pid, port, size }));

  const deadline = Date.now() + READY_TIMEOUT_MS;
  const poll = async (): Promise<void> => {
    if (!isAlive(pid)) {
      NodeFS.rmSync(sessionFile, { force: true });
      fail(`Electron exited, see ${logFile}`);
    }
    if (Date.now() > deadline) {
      await stopSession();
      fail(`the app was not ready within ${READY_TIMEOUT_MS / 1000} s, see ${logFile}`);
    }
    if (await isReady(port)) return;
    await sleep(250);
    return poll();
  };
  await poll();
  process.stdout.write(
    `headless: ready, ${size} offscreen, DevTools port ${port}, profile ${profileDirectory}\n`,
  );
};

const setTheme = async (page: Page, mode: string) => {
  if (mode !== "light" && mode !== "dark") fail("theme takes light or dark");
  const dialog = '[role="dialog"]';
  const useDefault = '[data-theme-id="default"]';
  await page.evaluate(
    `window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: true }))`,
  );
  const appearance = '[data-page="Appearance"]';
  await page.waitFor(`document.querySelector('${appearance}')`, 10_000);
  await page.evaluate(`document.querySelector('${appearance}').click()`);
  await page.waitFor(`document.querySelector('${useDefault}')`, 10_000);
  await page.evaluate(`(() => {
    document.querySelector('${useDefault}').click();
    document.querySelector('[data-scheme="${mode}"]').click();
  })()`);
  await page.waitFor(
    `document.documentElement.dataset.mode === "${mode}" && document.documentElement.dataset.theme === "default"`,
    10_000,
  );
  await page.evaluate(`document.querySelector('${dialog} button[data-action="close"]').click()`);
  await page.waitFor(`!document.querySelector('${dialog}')`, 10_000);
};

const screenshot = async (page: Page) => {
  const file = NodePath.resolve(positional[0] ?? NodePath.join(sessionDirectory, "shot.png"));
  const selector = options.get("--selector");
  let clip: Box;
  if (selector === undefined) {
    clip =
      decodeBox(await page.evaluate(`({ x: 0, y: 0, width: innerWidth, height: innerHeight })`)) ??
      fail("the page has no size");
  } else {
    const box = await boxOf(page, selector);
    const pad = numberOption("--pad", 8);
    const x = Math.max(0, box.x - pad);
    const y = Math.max(0, box.y - pad);
    clip = { x, y, width: box.x + box.width + pad - x, height: box.y + box.height + pad - y };
  }
  const shot = decodeScreenshot(
    await page.send("Page.captureScreenshot", {
      format: "png",
      clip: { ...clip, scale: numberOption("--scale", 1) },
    }),
  );
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, Buffer.from(shot.data, "base64"));
  process.stdout.write(file + "\n");
};

const drive = async (page: Page) => {
  switch (command) {
    case "eval":
      process.stdout.write(
        JSON.stringify(await page.evaluate(argument("an expression")), null, 2) + "\n",
      );
      return;
    case "wait":
      return page.waitFor(argument("an expression"), numberOption("--timeout", 10_000));
    case "hover":
      await pointAt(page, argument("a selector"));
      return;
    case "click": {
      const point = await pointAt(page, argument("a selector"));
      const click = { ...point, button: "left", clickCount: 1 };
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...click });
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...click });
      return;
    }
    case "type":
      await page.send("Input.insertText", { text: argument("text") });
      return;
    case "press":
      return press(page, argument("a key"));
    case "theme":
      return setTheme(page, argument("light or dark"));
    case "shot":
      return screenshot(page);
    default:
      fail(usage);
  }
};

const run = async () => {
  if (command === "start") return start();
  if (command === "stop") {
    process.stdout.write((await stopSession()) ? "headless: stopped\n" : "headless: not running\n");
    return;
  }
  if (!["eval", "wait", "hover", "click", "type", "press", "theme", "shot"].includes(command))
    fail(usage);
  const session = (await readSession()) ?? fail("not running, start it with vp run headless start");
  const page = await connect(session.port);
  try {
    await drive(page);
  } finally {
    page.close();
  }
};

await run().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
