import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NsisUpdater } from "electron-updater";
import { expect, it, vi } from "vitest";
import { configureTrack } from "./Updates.ts";

const canary = "0.5.0-canary.20261217.1";
const installed = "0.5.0-canary.20261217.3";
const base = "/Trio-Forge-Studio/rofoundry/releases";

it.each([
  ["0.4.0", "stable", [canary, "0.4.1"], "0.4.1", true],
  ["0.4.0", "canary", [canary, "0.4.1"], canary, true],
  [installed, "stable", ["0.4.1"], "0.4.1", false],
  [installed, "stable", ["0.5.0", canary, "0.4.1"], "0.5.0", true],
] as const)("checks %s on %s against %j", async (version, track, releases, expected, available) => {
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
  const fixtures = new Map([
    [
      base + ".atom",
      "<feed>" +
        releases
          .map(
            (tag) =>
              `<entry><title>${tag}</title><link href="https://github.com${base}/tag/v${tag}"/><content>notes</content></entry>`,
          )
          .join("") +
        "</feed>",
    ],
    [
      base + "/latest",
      JSON.stringify({ tag_name: "v" + releases.find((tag) => !tag.includes("-")) }),
    ],
  ]);
  for (const tag of releases) {
    const metadata = JSON.stringify({ version: tag, path: "setup.exe", sha512: "fixture" });
    fixtures.set(`${base}/download/v${tag}/latest.yml`, metadata);
    if (tag.includes("-")) fixtures.set(`${base}/download/v${tag}/canary.yml`, metadata);
  }
  Object.assign(updater, {
    // The installer is Windows only. On Linux the updater would ask for latest-linux.yml.
    _testOnlyOptions: { platform: "win32" },
    httpExecutor: {
      request: ({ path }: { path: string }) => Promise.resolve(fixtures.get(path)),
    },
  });
  updater.setFeedURL({ provider: "github", owner: "Trio-Forge-Studio", repo: "rofoundry" });
  configureTrack(updater, track);
  const result = await updater
    .checkForUpdates()
    .finally(() => rm(dir, { recursive: true, force: true }));
  expect(result).toMatchObject({ isUpdateAvailable: available, updateInfo: { version: expected } });
  expect(result?.downloadPromise).toBeFalsy();
});
