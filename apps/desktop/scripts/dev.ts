import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { createServer } from "vite-plus";
import { build } from "vite-plus/pack";

import {
  desktopDirectory,
  electronEnvironment,
  ensureElectron,
  killTree,
  repositoryRoot,
  serverDirectory,
} from "./electron.ts";

import { unpackStories } from "./stories.ts";

const electronBinary = ensureElectron();
const home = NodePath.join(repositoryRoot, ".hephaistos");
const BUNDLE_DEBOUNCE_MS = 500;
const waiting = new Set(["main", "preload", "server", "speechWorker", "renderer"]);

let electron: NodeChildProcess.ChildProcess | undefined;
let pending: NodeJS.Timeout | undefined;
let stopping = false;

const stopElectron = () => {
  const previous = electron;
  electron = undefined;
  if (previous !== undefined) killTree(previous);
};

const stop = (code: number) => {
  if (stopping) return;
  stopping = true;
  clearTimeout(pending);
  stopElectron();
  void Promise.allSettled([server.close(), ...bundlers.map(({ watch }) => watch.close())]).then(
    () => process.exit(code),
  );
};

const startElectron = () => {
  process.stdout.write("[dev] starting Electron\n");
  const child = NodeChildProcess.spawn(electronBinary, [desktopDirectory], {
    cwd: desktopDirectory,
    stdio: "inherit",
    env,
  });
  electron = child;
  // Closing the window ends the session. A restart replaces `electron` first, so it does not.
  child.on("exit", (code) => {
    if (electron === child) stop(code ?? 0);
  });
};

const ready = (name: string) => {
  waiting.delete(name);
  if (stopping || waiting.size > 0) return;
  if (electron === undefined) return startElectron();

  clearTimeout(pending);
  pending = setTimeout(() => {
    stopElectron();
    startElectron();
  }, BUNDLE_DEBOUNCE_MS);
};

const watchBundles = (cwd: string) =>
  build({
    cwd,
    config: NodePath.join(cwd, "pack.config.ts"),
    watch: true,
    minify: "dce-only",
    outputOptions: { charset: "utf8", keepNames: false },
    onSuccess({ entry }, signal) {
      for (const name of Object.keys(entry)) {
        if (name === "main") unpackStories();
        ready(name);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(pending);
            waiting.add(name);
          },
          { once: true },
        );
      }
    },
  });

const [server, ...bundlers] = await Promise.all([
  createServer({ root: desktopDirectory }).then((vite) => vite.listen()),
  watchBundles(desktopDirectory),
  watchBundles(serverDirectory),
]);
const devServerUrl = server.resolvedUrls?.local[0];
if (devServerUrl === undefined) throw new Error("The Vite dev server reported no local URL.");
const env = electronEnvironment({ HEPHAISTOS_DEV_SERVER_URL: devServerUrl, HEPHAISTOS_HOME: home });
process.stdout.write(`[dev] renderer at ${devServerUrl}\n`);

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
process.once("exit", stopElectron);
ready("renderer");
