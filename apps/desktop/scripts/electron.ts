import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

export const desktopDirectory = NodePath.resolve(import.meta.dirname, "..");
export const repositoryRoot = NodePath.resolve(desktopDirectory, "..", "..");
export const windowsOutput = NodePath.join(repositoryRoot, "out/windows");
export const serverDirectory = NodePath.join(repositoryRoot, "apps/server");
export const serverBundle = NodePath.join(serverDirectory, "dist/server.cjs");
export const mainBundle = NodePath.join(desktopDirectory, "dist-electron", "main.cjs");
export const preloadBundle = NodePath.join(desktopDirectory, "dist-electron", "preload.cjs");

/**
 * Returns the Electron binary, downloading it first when it is missing.
 * Electron has had no install script since version 44, so `pnpm install` alone leaves no binary.
 */
export const ensureElectron = (): string => {
  const require = NodeModule.createRequire(import.meta.url);
  const electronDirectory = NodePath.dirname(require.resolve("electron/package.json"));
  const pathFile = NodePath.join(electronDirectory, "path.txt");
  const binary = () =>
    NodeFS.existsSync(pathFile)
      ? NodePath.join(electronDirectory, "dist", NodeFS.readFileSync(pathFile, "utf8").trim())
      : undefined;

  const installed = binary();
  if (installed !== undefined && NodeFS.existsSync(installed)) return installed;

  process.stderr.write("Downloading the Electron runtime…\n");
  NodeChildProcess.execFileSync(
    process.execPath,
    [NodePath.join(electronDirectory, "install.js")],
    {
      stdio: "inherit",
    },
  );
  const downloaded = binary();
  if (downloaded === undefined || !NodeFS.existsSync(downloaded)) {
    throw new Error(`Electron's installer ran but left no binary in ${electronDirectory}.`);
  }
  return downloaded;
};

export const requireBundles = (): void => {
  for (const bundle of [
    mainBundle,
    preloadBundle,
    serverBundle,
    NodePath.join(desktopDirectory, "dist/index.html"),
  ]) {
    if (!NodeFS.existsSync(bundle)) {
      throw new Error(`${bundle} is missing. Run \`vp run build\` first.`);
    }
  }
};

/** Electron refuses to start its GUI when this is inherited from a parent that set it. */
export const electronEnvironment = (extra: Record<string, string>): NodeJS.ProcessEnv => {
  const environment = { ...process.env, ...extra };
  delete environment["ELECTRON_RUN_AS_NODE"];
  return environment;
};

/** Stops a child we started and everything it started. Only ever called with a PID captured at spawn. */
export const killTree = (child: NodeChildProcess.ChildProcess): void => {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    NodeChildProcess.spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  } else {
    child.kill("SIGTERM");
  }
};
