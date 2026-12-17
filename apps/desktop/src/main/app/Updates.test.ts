import { afterEach, expect, it, vi } from "vitest";
import { defaultTrack, startUpdates, updatesEnabled } from "./Updates.ts";

afterEach(() => {
  vi.useRealTimers();
});

const fourHours = 4 * 60 * 60 * 1000;
const current = { isUpdateAvailable: false, updateInfo: { version: "1.0.0" } };
const available = (downloadPromise: Promise<string[]>) => ({
  isUpdateAvailable: true,
  updateInfo: { version: "1.1.0" },
  downloadPromise,
});

it("only checks in packaged Windows sessions outside development and smoke", async () => {
  const installed = { platform: "win32", packaged: true, dev: false, smoke: false } as const;
  expect(updatesEnabled(installed)).toBe(true);
  expect(updatesEnabled({ ...installed, platform: "linux" })).toBe(false);
  expect(updatesEnabled({ ...installed, packaged: false })).toBe(false);
  expect(updatesEnabled({ ...installed, dev: true })).toBe(false);
  expect(updatesEnabled({ ...installed, smoke: true })).toBe(false);
  vi.useFakeTimers();
  const updates = startUpdates(undefined, vi.fn(), "stable", vi.fn());
  updates.check();
  await vi.advanceTimersByTimeAsync(fourHours);
  expect(updates.snapshot()).toEqual({ track: "stable", status: "unavailable" });
});

it("retries offline checks manually and every four hours until stopped", async () => {
  vi.useFakeTimers();
  const checkForUpdates = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(current);
  const updates = startUpdates(
    { allowPrerelease: true, allowDowngrade: true, checkForUpdates, quitAndInstall: vi.fn() },
    vi.fn(),
    "stable",
    vi.fn(),
  );
  expect(updates.snapshot()).toEqual({ track: "stable", status: "checking" });
  updates.check();
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.snapshot()).toEqual({ track: "stable", status: "failed", operation: "check" });
  updates.check();
  await vi.advanceTimersByTimeAsync(fourHours - 1);
  expect(updates.snapshot()).toEqual({ track: "stable", status: "current" });
  expect(checkForUpdates).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(checkForUpdates).toHaveBeenCalledTimes(3);
  updates.stop();
  await vi.advanceTimersByTimeAsync(fourHours);
  expect(checkForUpdates).toHaveBeenCalledTimes(3);
});

it("retries failed downloads and preserves a ready update across later checks and reads", async () => {
  vi.useFakeTimers();
  const download = Promise.withResolvers<string[]>();
  const checkForUpdates = vi
    .fn()
    .mockImplementationOnce(() => Promise.resolve(available(Promise.reject(new Error("offline")))))
    .mockResolvedValue(available(download.promise));
  const notify = vi.fn();
  const quitAndInstall = vi.fn();
  const updates = startUpdates(
    { allowPrerelease: false, allowDowngrade: true, checkForUpdates, quitAndInstall },
    notify,
    "stable",
    vi.fn(),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.snapshot()).toEqual({ track: "stable", status: "failed", operation: "download" });
  updates.check();
  await vi.advanceTimersByTimeAsync(0);
  updates.progress({ percent: 47.8 });
  expect(notify).toHaveBeenLastCalledWith({
    track: "stable",
    status: "downloading",
    version: "1.1.0",
    percent: 47,
  });
  updates.check();
  download.resolve(["setup.exe"]);
  await vi.advanceTimersByTimeAsync(fourHours);
  expect(updates.snapshot()).toEqual({ track: "stable", status: "ready", version: "1.1.0" });
  expect(checkForUpdates).toHaveBeenCalledTimes(2);
  updates.afterShutdown();
  expect(quitAndInstall).not.toHaveBeenCalled();
});

it("allows restart once the update is ready and staging uploads finish, then installs after shutdown", async () => {
  vi.useFakeTimers();
  const quitAndInstall = vi.fn();
  const updates = startUpdates(
    {
      allowPrerelease: false,
      allowDowngrade: true,
      checkForUpdates: () => Promise.resolve(available(Promise.resolve(["setup.exe"]))),
      quitAndInstall,
    },
    vi.fn(),
    "stable",
    vi.fn(),
  );
  expect(updates.requestRestart(0)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.requestRestart(1)).toBe("uploading");
  expect(updates.requestRestart(0)).toBe("restart");
  expect(updates.requestRestart(0)).toBeUndefined();
  expect(quitAndInstall).not.toHaveBeenCalled();
  updates.afterShutdown();
  expect(quitAndInstall).toHaveBeenCalledWith(true, true);
});

it("defaults only canary versions to Canary", () => {
  expect(defaultTrack("1.0.0")).toBe("stable");
  expect(defaultTrack("1.0.0-beta.1")).toBe("stable");
  expect(defaultTrack("1.0.0-canary.20261217.1")).toBe("canary");
});

it("checks each saved track without setting a channel or allowing downgrades", async () => {
  vi.useFakeTimers();
  const driver = {
    allowPrerelease: true,
    allowDowngrade: true,
    checkForUpdates: vi.fn().mockResolvedValue(current),
    quitAndInstall: vi.fn(),
  };
  const save = vi.fn().mockResolvedValue(undefined);
  const updates = startUpdates(driver, vi.fn(), "stable", save);
  expect(updates.setTrack("canary")).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(driver).toMatchObject({ allowPrerelease: false, allowDowngrade: false });
  expect(await updates.setTrack("canary")).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(driver).toMatchObject({ allowPrerelease: true, allowDowngrade: false });
  expect(driver).not.toHaveProperty("channel");
  expect(driver.checkForUpdates).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledWith("canary");
  expect(updates.snapshot()).toEqual({ status: "current", track: "canary" });
  updates.stop();
});

it("keeps the original track during a download and until installation", async () => {
  vi.useFakeTimers();
  const download = Promise.withResolvers<string[]>();
  const driver = {
    allowPrerelease: false,
    allowDowngrade: true,
    checkForUpdates: vi.fn().mockResolvedValue(available(download.promise)),
    quitAndInstall: vi.fn(),
  };
  const save = vi.fn();
  const updates = startUpdates(driver, vi.fn(), "canary", save);
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.setTrack("stable")).toBe(false);
  download.resolve(["setup.exe"]);
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.setTrack("stable")).toBe(false);
  expect(save).not.toHaveBeenCalled();
  expect(updates.snapshot()).toMatchObject({ status: "ready", track: "canary" });
  updates.stop();
});
