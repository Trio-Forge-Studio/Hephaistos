import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateFeedUrl } from "@rofoundry/contracts/release";
import { NsisUpdater } from "electron-updater";
import { expect, it, vi } from "vitest";
import { configureTrack } from "./Updates.ts";

const canary = "0.5.0-canary.20261217.1";
const installed = "0.5.0-canary.20261217.3";
const feed = new URL(updateFeedUrl).pathname;

it.each([
  ["0.4.0", "stable", { latest: "0.4.1", canary }, "0.4.1", true],
  ["0.4.0", "canary", { latest: "0.4.1", canary }, canary, true],
  [installed, "stable", { latest: "0.4.1", canary }, "0.4.1", false],
  [installed, "stable", { latest: "0.5.0", canary: "0.5.0" }, "0.5.0", true],
  [installed, "canary", { latest: "0.5.0", canary: "0.5.0" }, "0.5.0", true],
  [installed, "canary", { latest: "0.4.1", canary }, canary, false],
] as const)("checks %s on %s against %j", async (version, track, feeds, expected, available) => {
  const dir = await mkdtemp(join(tmpdir(), "rofoundry-feed-"));
  const updater = new NsisUpdater(null, {
    version,
    name: "Rofoundry",
    isPackaged: true,
    userDataPath: dir,
    baseCachePath: dir,
    appUpdateConfigPath: join(dir, "app-update.yml"),
    whenReady: () => Promise.resolve(),
    relaunch: vi.fn(),
    quit: vi.fn(),
    onQuit: vi.fn(),
  });
  updater.logger = null;
  updater.autoDownload = false;
  const requested: string[] = [];
  const fixtures = new Map(
    Object.entries(feeds).map(([channel, tag]) => [
      `${feed}/${channel}.yml`,
      JSON.stringify({ version: tag, path: `Rofoundry-Setup-${tag}-x64.exe`, sha512: "fixture" }),
    ]),
  );
  Object.assign(updater, {
    // The installer is Windows only. On Linux the updater would ask for latest-linux.yml.
    _testOnlyOptions: { platform: "win32" },
    httpExecutor: {
      request: ({ path }: { path: string }) => {
        const file = path.split("?")[0] ?? path;
        requested.push(file);
        return Promise.resolve(fixtures.get(file));
      },
    },
  });
  updater.setFeedURL({ provider: "generic", url: updateFeedUrl });
  configureTrack(updater, track);
  const result = await updater
    .checkForUpdates()
    .finally(() => rm(dir, { recursive: true, force: true }));
  expect(requested).toEqual([`${feed}/${track === "canary" ? "canary" : "latest"}.yml`]);
  expect(result).toMatchObject({ isUpdateAvailable: available, updateInfo: { version: expected } });
  expect(result?.downloadPromise).toBeFalsy();
});
