// Starts the built app on an empty data folder and checks what its window shows.
// The app checks itself from the inside (src/main/app/Smoke.ts) and writes a report here.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import { createRequire } from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { pathToFileURL } from "node:url";
import * as Schema from "effect/Schema";
import { Archive, WindowsPackages } from "../../server/src/toolchain/Runtime.ts";
import { profileId, wslExecutable } from "../../server/src/wsl/Setup.ts";
import desktop from "../package.json" with { type: "json" };

import {
  desktopDirectory,
  electronEnvironment,
  ensureElectron,
  killTree,
  requireBundles,
  windowsOutput,
} from "./electron.ts";

const create = process.argv.includes("--create");
const stories = process.argv.find((arg) => arg.startsWith("--stories="))?.slice(10);
if (stories !== undefined && (!create || !["light", "dark"].includes(stories)))
  throw new Error("Use smoke:project --stories=light or --stories=dark.");
const headed = process.argv.includes("--headed");
const target = process.argv.find((arg) => arg.startsWith("--wsl="))?.slice(6);
if (target === "") throw new Error("Specify a WSL distribution, for example --wsl=Debian.");
const WSL_STARTUP_MS = 9 * 60_000;

const installed = process.argv
  .find((arg) => arg.startsWith("--packaged="))
  ?.slice("--packaged=".length);
const packaged = installed !== undefined || process.argv.includes("--packaged");
const TIMEOUT_MS =
  (target ? WSL_STARTUP_MS : 0) +
  (create ? 330_000 : 60_000) +
  (packaged && create ? 3 * 300_000 : 0);
if (!packaged) requireBundles();
const electron = packaged
  ? NodePath.resolve(
      installed ?? NodePath.join(windowsOutput, "win-unpacked", desktop.productName + ".exe"),
    )
  : ensureElectron();
const workDirectory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "rofoundry-smoke-"));
const home = NodePath.join(workDirectory, "home");
const reportPath = NodePath.join(workDirectory, "report.json");

if (packaged) {
  const app = NodePath.join(NodePath.dirname(electron), "resources/app");
  const runtime = createRequire(NodePath.join(app, "apps/desktop", desktop.main));
  const rur = NodePath.join(app, "apps/desktop/dist-electron/rur");
  for (const file of [
    "archive.sha256",
    "native/web/rur-web.js",
    "native/web/host.js",
    "tools/web/bundle.mjs",
  ]) {
    if (!NodeFS.statSync(NodePath.join(rur, file)).size)
      throw new Error("Missing packaged story renderer file " + file);
  }
  const elevenLabs = runtime.resolve("@elevenlabs/cli-win32-x64");
  const version = NodeChildProcess.execFileSync(elevenLabs, ["--version"], {
    cwd: workDirectory,
    windowsHide: true,
    encoding: "utf8",
    timeout: 10000,
  }).trim();
  if (!elevenLabs.startsWith(app + NodePath.sep) || version !== "elevenlabs 1.17.1")
    throw new Error("Missing packaged ElevenLabs CLI 1.17.1");
  const modules = NodePath.join(app, "apps/server/node_modules");
  Schema.decodeSync(Schema.fromJsonString(WindowsPackages))(
    NodeFS.readFileSync(NodePath.join(app, "apps/server/dist/windows.json"), "utf8"),
  );
  Schema.decodeSync(Schema.fromJsonString(Archive))(
    NodeFS.readFileSync(NodePath.join(rur, "download.json"), "utf8"),
  );
  for (const file of [
    NodePath.join(rur, "rur-native.exe"),
    NodePath.join(rur, "native/web/rur-web.gz.wasm"),
    NodePath.join(modules, "@openai/codex-win32-x64"),
    NodePath.join(modules, "@anthropic-ai/claude-agent-sdk-win32-x64"),
    NodePath.join(modules, "@transcribe-cpp/win32-x64-cpu-vulkan"),
  ]) {
    if (NodeFS.existsSync(file)) throw new Error("On-demand tool bundled in installer: " + file);
  }
  const sdk = await import(
    pathToFileURL(NodePath.join(modules, "@anthropic-ai/claude-agent-sdk/sdk.mjs")).href
  );
  if (typeof sdk.query !== "function") throw new Error("Missing Claude SDK query");
}

function prepareSmoke(distro: string) {
  const exec = (args: string[], input?: string) => {
    const result = NodeChildProcess.spawnSync(
      wslExecutable(),
      ["-d", distro, "--cd", "~", "--exec", ...args],
      {
        windowsHide: true,
        env: { ...process.env, WSL_UTF8: "1" },
        encoding: "utf8",
        timeout: 45000,
        input,
      },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`WSL ${args[0]} failed: ${result.stderr || result.stdout || args.join(" ")}`);
    return result.stdout.trim();
  };
  const root = exec(["printenv", "HOME"]) + "/.local/share/rofoundry/profiles";
  const id = profileId(home);
  const profile = root + "/" + id;
  const parent = profile + "/smoke";
  if (!/^\/(?:[^/\r\n]+\/)+\.local\/share\/rofoundry\/profiles\/[a-f0-9]{24}$/.test(profile))
    throw new Error("Invalid smoke profile: " + profile);
  exec([
    "sh",
    "-ec",
    'command -v pgrep >/dev/null; umask 077; mkdir -p -- "$1"; mkdir -- "$2"',
    "smoke",
    root,
    profile,
  ]);
  process.once("exit", () => {
    const stuck = exec([
      "sh",
      "-ec",
      `server="/profiles/$2/app/apps/server/dist/server[.]cjs"
      tries=0
      while pgrep -f "$server" >/dev/null; do
        tries=$((tries + 1))
        if [ "$tries" -gt 200 ]; then pkill -KILL -f "$server" || true; echo stuck; fi
        sleep 0.1
      done
      rm -rf -- "$1"`,
      "smoke",
      profile,
      id,
    ]);
    process.stdout.write(`smoke: removed ${distro} profile ${profile}\n`);
    if (stuck) {
      process.stderr.write("smoke: FAIL, the Linux server was still running after Electron quit\n");
      process.exitCode = 1;
    }
  });
  exec(["sh", "-ec", 'umask 077; mkdir -- "$1"', "smoke", parent]);
  return { distro, profile, parent, exec };
}

let active: NodeChildProcess.ChildProcess | undefined;
process.once("SIGINT", () => {
  if (active) killTree(active);
  process.exit(130);
});

const linux = target ? prepareSmoke(target) : undefined;
const path = linux ? NodePath.posix : NodePath;
const database = path.join(linux?.profile ?? home, "rofoundry.sqlite");
const folder = path.join(linux?.parent ?? workDirectory, "Smoke Game");

function addHistory() {
  const script = NodePath.join(import.meta.dirname, "smoke-history.ts");
  if (linux) {
    const modules = linux.exec(["readlink", "-f", linux.profile + "/app/node_modules"]);
    const node = path.join(path.dirname(modules), "node");
    linux.exec(
      [node, "--input-type=module-typescript", "-", database],
      NodeFS.readFileSync(script, "utf8"),
    );
  } else {
    NodeChildProcess.execFileSync(process.execPath, [script, database], { stdio: "inherit" });
  }
}

function isFile(file: string) {
  if (!linux) return NodeFS.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
  const found = linux.exec(["sh", "-c", 'test -f "$1" && echo found', "smoke", file]);
  return found === "found";
}

function launch(first: boolean) {
  const startedAt = Date.now();
  const args = packaged ? [] : [desktopDirectory];
  if (headed) args.push("--headed");
  const child = NodeChildProcess.spawn(electron, args, {
    cwd: packaged ? workDirectory : desktopDirectory,
    stdio: "inherit",
    env: electronEnvironment({
      ROFOUNDRY_HOME: home,
      ROFOUNDRY_SMOKE_WSL: linux?.distro ?? "",
      ROFOUNDRY_SMOKE_PARENT: linux?.parent ?? workDirectory,
      ROFOUNDRY_SMOKE_DIR: workDirectory,
      ROFOUNDRY_SMOKE_STORIES: stories ?? "",
      ROFOUNDRY_SMOKE_CREATE: create ? (first ? "1" : "reopen") : "0",
    }),
  });
  active = child;
  const timeout = setTimeout(() => {
    process.stderr.write(`smoke: FAIL, the app did not finish within ${TIMEOUT_MS / 1000} s\n`);
    killTree(child);
  }, TIMEOUT_MS);

  child.on("exit", (code) => {
    active = undefined;
    clearTimeout(timeout);
    const failures: Array<string> = [];
    if (code !== 0) failures.push(`the app exited with code ${code}`);
    if (packaged && !linux && !create) {
      for (const tool of ["claude", "codex", "speech", "rur"]) {
        if (NodeFS.existsSync(NodePath.join(home, "toolchain", tool)))
          failures.push("downloaded " + tool + " on an empty launch");
      }
    }

    if (NodeFS.existsSync(reportPath)) {
      const report = JSON.parse(NodeFS.readFileSync(reportPath, "utf8"));
      const info = report.appInfo;
      if (info.appVersion !== desktop.version)
        failures.push(`unexpected app version ${info.appVersion}`);
      if (
        report.visible !== headed ||
        report.offscreen !== !headed ||
        (!headed && report.focused)
      ) {
        failures.push(
          `expected a ${headed ? "visible" : "hidden offscreen"} window, got visible=${report.visible}, offscreen=${report.offscreen}, focused=${report.focused}`,
        );
      }
      if (
        !Number.isInteger(report.serverPid) ||
        report.serverPid <= 0 ||
        report.serverPid === child.pid
      ) {
        failures.push("the server did not run in a separate process");
      } else {
        try {
          process.kill(report.serverPid, 0);
          failures.push("the server was still running after Electron quit");
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
        }
      }
      process.stdout.write(
        `smoke: ${report.offscreen ? "offscreen" : "headed"} window "${report.title}", Rofoundry ${info.appVersion}, Electron ${info.electronVersion}, Node ${info.nodeVersion}, ` +
          `SQLite ${info.sqliteVersion}, ${report.projectCount} projects, ` +
          `${first ? "home" : "thread"} ready in ${report.readyAt - startedAt} ms, ` +
          `Settings ${report.settingsMs} ms, Projects ${report.projectsMs} ms\n`,
      );
      // A unit test proves nothing about the app if it ran on another Node.
      if (info.nodeVersion !== process.versions.node) {
        failures.push(
          `Electron embeds Node ${info.nodeVersion} but the tooling runs on Node ${process.versions.node}: ` +
            "set .node-version and engines.node to the Node inside Electron",
        );
      }
      if (linux && NodeFS.readFileSync(NodePath.join(home, "wsl-distro"), "utf8") !== linux.distro)
        failures.push("the window did not save the selected distribution");
      if (info.dataDirectory !== (linux?.profile ?? home) || info.databasePath !== database)
        failures.push(`unexpected database ${info.databasePath} in ${info.dataDirectory}`);
      if (!isFile(database)) failures.push("the database file was not created");
      process.stdout.write(
        `smoke: ${linux ? "WSL2 " + linux.distro : "Windows"} database ${database}\n`,
      );
      if (create) {
        if (
          report.projectCount !== 1 ||
          !report.text.includes("Renamed Game") ||
          !report.text.includes("Counter updates") ||
          !isFile(path.join(folder, ".git", "HEAD"))
        )
          failures.push("game was not created or reopened");
        else
          process.stdout.write(
            `smoke: ${first ? "created" : "reopened"} thread "Counter updates" in ${folder}\n`,
          );
        if (stories && !first)
          process.stdout.write(`smoke: ${stories} story opened from its gallery thumbnail\n`);
      } else if (report.projectCount !== 0 || !report.text.includes("Create your first game"))
        failures.push("the empty project list is not shown");
    } else {
      const failure = NodePath.join(workDirectory, "failure.txt");
      failures.push(
        NodeFS.existsSync(failure)
          ? NodeFS.readFileSync(failure, "utf8")
          : "the app wrote no report",
      );
    }

    if (failures.length > 0) {
      process.stderr.write(`smoke: FAIL, ${failures.join("; ")}\n`);
      process.exit(1);
    }
    if (create && first) {
      NodeFS.renameSync(reportPath, NodePath.join(workDirectory, "created.json"));
      NodeFS.renameSync(
        NodePath.join(workDirectory, "window.png"),
        NodePath.join(workDirectory, "draft.png"),
      );
      addHistory();
      launch(false);
      return;
    }
    process.stdout.write(
      `smoke: PASS, screenshot at ${NodePath.join(workDirectory, "window.png")}\n`,
    );
  });
}
launch(true);
