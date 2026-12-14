// Starts the built app on an empty data folder and checks what its window shows.
// The app checks itself from the inside (src/main/app/Smoke.ts) and writes a report here.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import { createRequire } from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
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
const distro = process.argv.find((arg) => arg.startsWith("--wsl="))?.slice(6);
if (distro && create) throw new Error("Run the WSL switch and project smoke checks separately.");
const TIMEOUT_MS = distro ? 600_000 : create ? 330_000 : 60_000;

const installed = process.argv
  .find((arg) => arg.startsWith("--packaged="))
  ?.slice("--packaged=".length);
const packaged = installed !== undefined || process.argv.includes("--packaged");
if (!packaged) requireBundles();
const electron = packaged
  ? NodePath.resolve(
      installed ?? NodePath.join(windowsOutput, "win-unpacked", desktop.productName + ".exe"),
    )
  : ensureElectron();
const workDirectory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hephaistos-smoke-"));
const home = NodePath.join(workDirectory, "home");
const reportPath = NodePath.join(workDirectory, "report.json");

if (packaged) {
  const app = NodePath.join(NodePath.dirname(electron), "resources/app");
  const runtime = createRequire(NodePath.join(app, "apps/desktop", desktop.main));
  const rur = NodePath.join(app, "apps/desktop/dist-electron/rur");
  for (const file of [
    "rur-native.exe",
    "archive.sha256",
    "native/web/rur-web.js",
    "native/web/rur-web.gz.wasm",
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
  const sdk = await import(
    pathToFileURL(NodePath.join(modules, "@anthropic-ai/claude-agent-sdk/sdk.mjs")).href
  );
  if (typeof sdk.query !== "function") throw new Error("Missing Claude SDK query");
}

function addHistory() {
  const db = new DatabaseSync(NodePath.join(home, "hephaistos.sqlite"));
  const saved = db
    .prepare(
      "SELECT provider, title, (SELECT count(*) FROM turns WHERE threadId = threads.id) AS turns FROM threads ORDER BY provider",
    )
    .all();
  if (
    saved.length !== 2 ||
    saved[0]?.provider !== "claude" ||
    saved[0].title !== "Project default" ||
    saved[1]?.provider !== "codex" ||
    saved[1].title !== "Counter updates" ||
    saved.some((thread) => thread.turns !== 1)
  )
    throw new Error("Expected one titled thread per provider with exactly one turn each");
  const insert = db.prepare(
    "INSERT INTO turns (id, threadId, prompt, createdAt, result) SELECT ?, id, ?, ?, ? FROM threads WHERE title = 'Counter updates'",
  );
  db.exec("BEGIN");
  db.exec(`UPDATE threads SET parentThreadId = (SELECT id FROM threads WHERE provider = 'claude')
    WHERE provider = 'codex'`);
  db.exec(`UPDATE turns SET senderThreadId = (SELECT id FROM threads WHERE provider = 'claude')
    WHERE threadId = (SELECT id FROM threads WHERE provider = 'codex')`);
  for (let index = 0; index < 120; index++) {
    insert.run(
      "turn-" + index,
      index === 0
        ? "First prompt"
        : index === 119
          ? "Compare with @Project default"
          : "Prompt " + index,
      new Date(index).toISOString(),
      JSON.stringify([
        {
          id: String(index),
          kind: "assistant",
          text:
            index === 119
              ? "**Saved reply 119**\n\n~~~luau\nlocal counter = 1\n~~~\n\n" +
                "For \\(n\\) samples, the mean is\n\n$$\\bar{x} = \\frac{1}{n} \\sum_{i=1}^{n} x_i$$\n\n" +
                '~~~mermaid\nflowchart LR\nA[Samples] --> B["$$\\frac{x}{n}$$"]\nclick A "https://example.org"\n~~~\n\n' +
                "~~~mermaid\nerDiagram\nPLAYER ||--o{ ITEM : owns\n~~~\n\n" +
                "~~~mermaid\nflowchart LR\nA[Missing bracket\n~~~\n\n**Still readable**"
              : "Saved reply " + index,
        },
        ...(index === 0 || index === 119
          ? [
              {
                id: "usage-" + index,
                kind: "usage",
                text: "Turn usage",
                usage: { input: index === 0 ? 30 : 50, cached: 10, written: 0, output: 5 },
              },
            ]
          : []),
      ]),
    );
  }
  db.exec("COMMIT");
  db.close();
}

function launch(first: boolean) {
  const startedAt = Date.now();
  const args = packaged ? [] : [desktopDirectory];
  if (headed) args.push("--headed");
  const child = NodeChildProcess.spawn(electron, args, {
    cwd: packaged ? workDirectory : desktopDirectory,
    stdio: "inherit",
    env: electronEnvironment({
      HEPHAISTOS_HOME: home,
      HEPHAISTOS_SMOKE_WSL: distro ?? "",
      HEPHAISTOS_SMOKE_DIR: workDirectory,
      HEPHAISTOS_SMOKE_STORIES: stories ?? "",
      HEPHAISTOS_SMOKE_CREATE: create ? (first ? "1" : "reopen") : "0",
    }),
  });
  const timeout = setTimeout(() => {
    process.stderr.write(`smoke: FAIL, the app did not finish within ${TIMEOUT_MS / 1000} s\n`);
    killTree(child);
  }, TIMEOUT_MS);

  child.on("exit", (code) => {
    clearTimeout(timeout);
    const failures: Array<string> = [];
    if (code !== 0) failures.push(`the app exited with code ${code}`);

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
        `smoke: ${report.offscreen ? "offscreen" : "headed"} window "${report.title}", Hephaistos ${info.appVersion}, Electron ${info.electronVersion}, Node ${info.nodeVersion}, ` +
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
      if (distro) {
        if (
          !info.dataDirectory.startsWith("/") ||
          NodeFS.readFileSync(NodePath.join(home, "wsl-distro"), "utf8") !== distro ||
          NodeChildProcess.spawnSync(
            "wsl.exe",
            ["-d", distro, "--exec", "test", "-f", info.databasePath],
            { windowsHide: true },
          ).status !== 0
        )
          failures.push("the window did not switch to the Linux database");
      } else {
        if (info.dataDirectory !== home) failures.push(`data folder is ${info.dataDirectory}`);
        if (!NodeFS.existsSync(info.databasePath))
          failures.push("the database file was not created");
      }
      if (create) {
        const folder = NodePath.join(workDirectory, "Smoke Game");
        if (
          report.projectCount !== 1 ||
          !report.text.includes("Renamed Game") ||
          !report.text.includes("Counter updates") ||
          !NodeFS.existsSync(NodePath.join(folder, ".git", "HEAD"))
        )
          failures.push("game was not created or reopened");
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
