import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Check, CircleCheck, CircleAlert, Copy, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Anvil } from "./Anvil.tsx";
import {
  installStudioPluginAtom,
  setStudioPanelAtom,
  studioAtom,
  studioPluginAtom,
} from "./atoms.ts";
import { Toggle } from "./ProviderControls.tsx";

const states = {
  current: "Up to date",
  missing: "Not installed",
  update: "Update available",
  repair: "Allow writes to Studio’s content folder before repairing icons.",
  newer: "Update Hephaistos to use this newer plugin.",
  conflict: "Move the unrecognized file out of the Plugins folder, then check again.",
};
const actions = { missing: "Install plugin", update: "Update plugin", repair: "Repair icons" };

export function StudioPluginSettings() {
  const result = useAtomValue(studioPluginAtom);
  const refresh = useAtomRefresh(studioPluginAtom);
  const install = useAtomSet(installStudioPluginAtom, { mode: "promiseExit" });
  const panel = useAtomSet(setStudioPanelAtom, { mode: "promiseExit" });
  const studio = useAtomValue(studioAtom);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const update = async (task: Promise<Exit.Exit<void, unknown>>) => {
    setBusy(true);
    setError("");
    const exit = await task;
    if (Exit.isFailure(exit)) {
      const cause = Cause.squash(exit.cause);
      setError(cause instanceof Error ? cause.message : "Could not update the Studio plugin.");
    }
    refresh();
    setBusy(false);
  };
  const plugin = AsyncResult.isSuccess(result) ? result.value : undefined;
  const status = plugin?.status;
  const action =
    status === "missing" || status === "update" || status === "repair" ? actions[status] : null;
  const ready = AsyncResult.isSuccess(studio)
    ? studio.value.sessions.filter((s) => s.phase === "ready").length
    : undefined;

  return (
    <div className="pref-content">
      <div className="appearance-heading">
        <h2>Installation</h2>
        <button
          className="secondary"
          disabled={busy || result.waiting}
          onClick={() => {
            setError("");
            refresh();
          }}
        >
          <RefreshCw size={14} className={result.waiting ? "animate-spin" : ""} />
          Check again
        </button>
      </div>
      {error && (
        <p role="alert" className="mb-3 text-danger">
          {error}
        </p>
      )}
      {!plugin ? (
        <p role="status" className="text-muted">
          {AsyncResult.isFailure(result)
            ? "Could not read the Studio plugin installation."
            : "Checking installation…"}
        </p>
      ) : (
        <>
          <div className="setting-group">
            <div className="pref-line flex-wrap">
              <div className="flex items-center gap-3">
                <Anvil dev={plugin.isDev} size={32} />
                <div>
                  <strong>
                    Hephaistos{plugin.installedVersion && " v" + plugin.installedVersion}
                  </strong>
                  <div role="status" className="mt-1 flex items-center gap-1.5 text-sm text-muted">
                    {status === "current" ? (
                      <CircleCheck size={14} className="text-success" />
                    ) : (
                      <CircleAlert size={14} className="shrink-0 text-warning" />
                    )}
                    {states[plugin.status]}
                  </div>
                </div>
              </div>
              {action && (
                <button
                  className="secondary"
                  disabled={busy || result.waiting}
                  onClick={() => void update(install())}
                >
                  {action}
                </button>
              )}
            </div>
            <div className="pref-line">
              <div className="min-w-0">
                <strong>Plugin file</strong>
                <p className="select-text font-mono break-all">{plugin.path}</p>
              </div>
              <button
                className="secondary shrink-0"
                onClick={async () => {
                  await navigator.clipboard.writeText(plugin.path);
                  setCopied(true);
                }}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? "Copied" : "Copy path"}
              </button>
            </div>
          </div>
          <div className="appearance-heading mt-7">
            <h2>Studio sessions</h2>
            {ready !== undefined && <span className="text-sm text-muted">{ready} connected</span>}
          </div>
          <div className="setting-group">
            <div className="pref-line">
              <strong>Open panel on connect</strong>
              <Toggle
                label="Open panel on connect"
                checked={plugin.openPanel}
                disabled={busy || result.waiting}
                set={(open) => void update(panel(open))}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
