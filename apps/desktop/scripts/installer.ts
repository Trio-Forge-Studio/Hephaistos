import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire, findPackageJSON } from "node:module";
import { basename, dirname, join } from "node:path";
import { updateFeedUrl } from "@rofoundry/contracts/release";
import { Arch, build, Platform } from "electron-builder";
import electron from "electron/package.json" with { type: "json" };
import desktop from "../package.json" with { type: "json" };
import {
  ensureElectron,
  repositoryRoot,
  requireBundles,
  serverBundle,
  windowsOutput,
} from "./electron.ts";
import { parseVersion } from "./release.ts";
import { writeRuntimeManifests } from "./runtime.ts";

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("Build the installer on Windows x64.");
}
const { version, productName } = desktop;
if (!parseVersion(version)) {
  throw new Error("Expected X.Y.Z or X.Y.Z-canary.YYYYMMDD.N in apps/desktop/package.json.");
}

requireBundles();

const projectDir = join(windowsOutput, "manifest");
const iconFile = "apps/desktop/resources/icon.ico";
mkdirSync(projectDir, { recursive: true });
writeFileSync(
  join(projectDir, "package.json"),
  JSON.stringify({
    name: "rofoundry",
    productName,
    version,
    main: `apps/desktop/${desktop.main}`,
    description: "Desktop hub for building Roblox games with coding agents",
    author: "Trio Forge Studio",
  }),
);

async function copyRuntime(app: string) {
  const tracked = execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "--",
      "packages/game-template/template",
      "apps/server/drizzle/*/migration.sql",
    ],
    { cwd: repositoryRoot, encoding: "utf8" },
  );
  for (const file of [
    "apps/desktop/dist",
    "apps/desktop/dist-electron/main.cjs",
    "apps/desktop/dist-electron/preload.cjs",
    iconFile,
    "apps/desktop/resources/icon-dev.ico",
    "apps/server/dist/server.cjs",
    "apps/server/dist/speechWorker.cjs",
    "apps/studio-plugin/Companion.lua",
    ...tracked.split("\0").filter(Boolean),
  ]) {
    cpSync(join(repositoryRoot, file), join(app, file), { recursive: true });
  }
  const renderer = "apps/desktop/dist-electron/rur";
  cpSync(join(repositoryRoot, renderer), join(app, renderer), {
    recursive: true,
    filter: (file) => !["rur-native.exe", "rur-web.gz.wasm"].includes(basename(file)),
  });

  const elevenLabs = createRequire(import.meta.url).resolve("@elevenlabs/cli-win32-x64");
  cpSync(dirname(elevenLabs), join(app, "apps/desktop/node_modules/@elevenlabs/cli-win32-x64"), {
    recursive: true,
  });
  const server = createRequire(serverBundle);
  const sdk = server.resolve("@anthropic-ai/claude-agent-sdk");
  const transcribeManifest = findPackageJSON("transcribe-cpp", serverBundle);
  if (transcribeManifest === undefined)
    throw new Error("transcribe-cpp is missing. Run `vp install` first.");
  const transcribe = realpathSync(transcribeManifest);
  const koffi = createRequire(transcribe).resolve("koffi");
  const packages = {
    "@anthropic-ai/claude-agent-sdk": sdk,
    "transcribe-cpp": transcribe,
    koffi,
    "@koromix/koffi-win32-x64": createRequire(koffi).resolve(
      "@koromix/koffi-win32-x64/package.json",
    ),
  };
  for (const [name, entry] of Object.entries(packages)) {
    cpSync(dirname(entry), join(app, "apps/server/node_modules", name), {
      recursive: true,
      filter: (file) => basename(file) !== "node_modules",
    });
  }
  await writeRuntimeManifests(app, sdk, transcribe);
}

await build({
  projectDir,
  targets: Platform.WINDOWS.createTarget("nsis", Arch.x64),
  publish: "never",
  config: {
    appId: "studio.trioforge.rofoundry",
    // The release workflow uploads the installer and its metadata next to each other.
    publish: { provider: "generic", url: updateFeedUrl },
    // Write latest.yml for every version. The workflow decides which feed file it becomes.
    detectUpdateChannel: false,
    electronDist: dirname(ensureElectron()),
    electronVersion: electron.version,
    electronLanguages: ["en-US"],
    directories: { output: windowsOutput },
    files: ["package.json"],
    asar: false,
    npmRebuild: false,
    win: { icon: join(repositoryRoot, iconFile), signExecutable: false },
    nsis: {
      artifactName: "Rofoundry-Setup-${version}-${arch}.exe",
      perMachine: false,
      differentialPackage: true,
      include: join(repositoryRoot, "apps/desktop/resources/installer.nsh"),
    },
    afterPack: ({ appOutDir }) => copyRuntime(join(appOutDir, "resources/app")),
  },
});
