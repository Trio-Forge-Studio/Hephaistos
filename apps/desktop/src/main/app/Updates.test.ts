import { afterEach, expect, it, vi } from "vitest";
import { startUpdates, updatesEnabled } from "./Updates.ts";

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
  const updates = startUpdates(undefined, vi.fn());
  updates.check();
  await vi.advanceTimersByTimeAsync(fourHours);
  expect(updates.snapshot()).toEqual({ status: "unavailable" });
});

it("retries offline checks manually and every four hours until stopped", async () => {
  vi.useFakeTimers();
  const checkForUpdates = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(current);
  const updates = startUpdates({ checkForUpdates, quitAndInstall: vi.fn() }, vi.fn());
  expect(updates.snapshot()).toEqual({ status: "checking" });
  updates.check();
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.snapshot()).toEqual({ status: "failed", operation: "check" });
  updates.check();
  await vi.advanceTimersByTimeAsync(fourHours - 1);
  expect(updates.snapshot()).toEqual({ status: "current" });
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
  const updates = startUpdates({ checkForUpdates, quitAndInstall }, notify);
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.snapshot()).toEqual({ status: "failed", operation: "download" });
  updates.check();
  await vi.advanceTimersByTimeAsync(0);
  updates.progress({ percent: 47.8 });
  expect(notify).toHaveBeenLastCalledWith({ status: "downloading", version: "1.1.0", percent: 47 });
  updates.check();
  download.resolve(["setup.exe"]);
  await vi.advanceTimersByTimeAsync(fourHours);
  expect(updates.snapshot()).toEqual({ status: "ready", version: "1.1.0" });
  expect(checkForUpdates).toHaveBeenCalledTimes(2);
  updates.afterShutdown();
  expect(quitAndInstall).not.toHaveBeenCalled();
});

it("allows restart once the update is ready and staging uploads finish, then installs after shutdown", async () => {
  vi.useFakeTimers();
  const quitAndInstall = vi.fn();
  const updates = startUpdates(
    {
      checkForUpdates: () => Promise.resolve(available(Promise.resolve(["setup.exe"]))),
      quitAndInstall,
    },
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
