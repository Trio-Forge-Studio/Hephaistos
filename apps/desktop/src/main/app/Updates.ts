import {
  trackLocked,
  type UpdateState,
  type UpdateSnapshot,
  type UpdateTrack,
} from "../../shared/updates.ts";

type TrackOptions = { channel: string | null; allowDowngrade: boolean };

export const defaultTrack = (version: string): UpdateTrack =>
  /^\d+\.\d+\.\d+-canary\./.test(version) ? "canary" : "stable";

// Each track reads its own feed file. The release workflow keeps canary.yml at the newest
// version of either track. Setting a channel turns on downgrades, so turn them off after.
export function configureTrack(driver: TrackOptions, track: UpdateTrack) {
  driver.channel = track === "canary" ? "canary" : "latest";
  driver.allowDowngrade = false;
}

type Driver = TrackOptions & {
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean;
    updateInfo: { version: string };
    downloadPromise?: Promise<string[]> | null;
  } | null>;
  quitAndInstall(silent: boolean, restart: boolean): void;
};

export const updatesEnabled = (run: {
  platform: NodeJS.Platform;
  packaged: boolean;
  dev: boolean;
  smoke: boolean;
}) => run.platform === "win32" && run.packaged && !run.dev && !run.smoke;

export function startUpdates(
  driver: Driver | undefined,
  notify: (state: UpdateSnapshot) => void,
  initialTrack: UpdateTrack,
  save: (track: UpdateTrack) => Promise<void>,
) {
  let track = initialTrack;
  let saving = false;
  const snapshot = (): UpdateSnapshot => ({ ...state, track });
  let state: UpdateState = { status: "unavailable" };
  const set = (next: UpdateState) => {
    state = next;
    notify(snapshot());
  };
  const check = () => {
    if (!driver || saving || trackLocked(state)) return;
    set({ status: "checking" });
    void Promise.resolve()
      .then(() => driver.checkForUpdates())
      .then((result) => {
        if (!result) return set({ status: "failed", operation: "check" });
        if (!result.isUpdateAvailable) return set({ status: "current" });
        const version = result.updateInfo.version;
        if (!result.downloadPromise) return set({ status: "failed", operation: "download" });
        set({ status: "downloading", version, percent: 0 });
        return result.downloadPromise.then(() => set({ status: "ready", version }));
      })
      .catch(() =>
        set({ status: "failed", operation: state.status === "downloading" ? "download" : "check" }),
      );
  };
  if (driver) configureTrack(driver, track);
  check();
  const timer = driver && setInterval(check, 4 * 60 * 60 * 1000);
  let restartRequested = false;
  return {
    snapshot,
    setTrack: (next: UpdateTrack) => {
      if (saving || trackLocked(state)) return false;
      if (next === track) return true;
      saving = true;
      return save(next).then(
        () => {
          saving = false;
          track = next;
          if (driver) {
            configureTrack(driver, track);
            check();
          } else notify(snapshot());
          return true;
        },
        () => {
          saving = false;
          return false;
        },
      );
    },
    check,
    progress: ({ percent }: { percent: number }) => {
      const whole = Math.floor(percent);
      if (state.status === "downloading" && whole > state.percent)
        set({ ...state, percent: whole });
    },
    stop: () => clearInterval(timer),
    requestRestart: (uploads: number) => {
      if (state.status !== "ready" || restartRequested) return undefined;
      if (uploads > 0) return "uploading";
      restartRequested = true;
      return "restart";
    },
    afterShutdown: () => {
      if (restartRequested) driver?.quitAndInstall(true, true);
    },
  };
}
