import { ThreadId } from "@hephaistos/contracts";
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

it("requires a ready update, idle agents and an allowed close before relaunch after shutdown", async () => {
  vi.useFakeTimers();
  const quitAndInstall = vi.fn();
  const updates = startUpdates(
    {
      checkForUpdates: () => Promise.resolve(available(Promise.resolve(["setup.exe"]))),
      quitAndInstall,
    },
    vi.fn(),
  );
  const close = vi.fn(() => true);
  const idle = () => Promise.resolve({});
  expect(updates.requestRestart(idle, close)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(0);
  const otherProject = ThreadId.make("64144421-6a5d-4c09-9eb3-40331e713230");
  const busy = (status: "waiting" | "working") =>
    updates.requestRestart(() => Promise.resolve({ [otherProject]: status }), close);
  expect(await busy("working")).toBe(false);
  expect(await busy("waiting")).toBe(false);
  expect(await updates.requestRestart(() => Promise.resolve(undefined), close)).toBe(false);
  expect(await updates.requestRestart(() => Promise.reject(new Error("disconnected")), close)).toBe(
    false,
  );
  expect(close).not.toHaveBeenCalled();
  expect(await updates.requestRestart(idle, () => false)).toBe(false);
  const request = updates.requestRestart(idle, close);
  expect(updates.requestRestart(idle, close)).toBeUndefined();
  expect(await request).toBe(true);
  expect(close).toHaveBeenCalledTimes(1);
  expect(quitAndInstall).not.toHaveBeenCalled();
  updates.afterShutdown();
  expect(quitAndInstall).toHaveBeenCalledWith(true, true);
});
