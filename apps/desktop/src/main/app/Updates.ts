import type { ThreadActivity } from "@hephaistos/contracts";
import type { UpdateState } from "../../shared/updates.ts";

type Driver = {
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

export function startUpdates(driver: Driver | undefined, notify: (state: UpdateState) => void) {
  let state: UpdateState = { status: "unavailable" };
  const set = (next: UpdateState) => {
    state = next;
    notify(next);
  };
  const check = () => {
    if (
      !driver ||
      state.status === "checking" ||
      state.status === "downloading" ||
      state.status === "ready"
    )
      return;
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
  check();
  const timer = driver && setInterval(check, 4 * 60 * 60 * 1000);
  let restart: "idle" | "checking" | "requested" = "idle";
  return {
    snapshot: () => state,
    check,
    progress: ({ percent }: { percent: number }) => {
      const whole = Math.floor(percent);
      if (state.status === "downloading" && whole > state.percent)
        set({ ...state, percent: whole });
    },
    stop: () => clearInterval(timer),
    requestRestart: (activity: () => Promise<ThreadActivity | undefined>, close: () => boolean) => {
      if (state.status !== "ready" || restart !== "idle") return undefined;
      restart = "checking";
      return activity()
        .then((threads) => {
          const canRestart = threads !== undefined && Object.keys(threads).length === 0;
          restart = canRestart && close() ? "requested" : "idle";
          return restart === "requested";
        })
        .catch(() => {
          restart = "idle";
          return false;
        });
    },
    afterShutdown: () => {
      if (restart === "requested") driver?.quitAndInstall(true, true);
    },
  };
}
