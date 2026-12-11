// Development loop: the Vite dev server for the renderer, a watching build of the
// main process and the preload, and an Electron that restarts when that build changes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { createServer } from "vite-plus";

import {
  desktopDirectory,
  electronEnvironment,
  ensureElectron,
  killTree,
  mainBundle,
  preloadBundle,
  repositoryRoot,
} from "./electron.ts";

const electronBinary = ensureElectron();

const server = await createServer({ root: desktopDirectory });
await server.listen();
const devServerUrl = server.resolvedUrls?.local[0];
if (devServerUrl === undefined) throw new Error("The Vite dev server reported no local URL.");
process.stdout.write(`[dev] renderer at ${devServerUrl}\n`);

// Development never touches the real data folder.
const home = NodePath.join(repositoryRoot, ".hephaistos");

// `vp` is a `.cmd` shim on Windows, so it needs a shell.
const sessionStart = Date.now();
const bundler = NodeChildProcess.spawn("vp pack --watch", {
  cwd: desktopDirectory,
  stdio: "inherit",
  shell: true,
});

let electron: NodeChildProcess.ChildProcess | undefined;
let stopping = false;

const stop = (code: number) => {
  if (stopping) return;
  stopping = true;
  for (const bundle of [mainBundle, preloadBundle]) NodeFS.unwatchFile(bundle);
  if (electron !== undefined) killTree(electron);
  killTree(bundler);
  void server.close().finally(() => process.exit(code));
};

const startElectron = () => {
  const child = NodeChildProcess.spawn(electronBinary, [desktopDirectory], {
    cwd: desktopDirectory,
    stdio: "inherit",
    env: electronEnvironment({ HEPHAISTOS_DEV_SERVER_URL: devServerUrl, HEPHAISTOS_HOME: home }),
  });
  electron = child;
  // Closing the window ends the session. A restart replaces `electron` first, so it does not.
  child.on("exit", (code) => {
    if (electron === child) stop(code ?? 0);
  });
};

// A bundle left by an earlier session does not count: Electron waits for this session's first build.
const isBuilt = (bundle: string) =>
  NodeFS.existsSync(bundle) && NodeFS.statSync(bundle).mtimeMs >= sessionStart;

let pending: NodeJS.Timeout | undefined;
const restartElectron = () => {
  clearTimeout(pending);
  // One build writes the two bundles a few hundred milliseconds apart.
  pending = setTimeout(() => {
    if (stopping || !isBuilt(mainBundle) || !isBuilt(preloadBundle)) return;
    const previous = electron;
    electron = undefined;
    if (previous !== undefined) killTree(previous);
    process.stdout.write("[dev] starting Electron\n");
    startElectron();
  }, 500);
};

// Polling survives the bundler deleting and recreating its output folder.
for (const bundle of [mainBundle, preloadBundle]) {
  NodeFS.watchFile(bundle, { interval: 250 }, (current, previous) => {
    if (current.size > 0 && current.mtimeMs !== previous.mtimeMs) restartElectron();
  });
}

bundler.on("exit", (code) => stop(code ?? 1));
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
