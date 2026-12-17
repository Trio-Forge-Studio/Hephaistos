import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { defaultStudioMemoryThresholdGiB, StudioMemoryThresholdGiB } from "@rofoundry/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { RefreshCw } from "lucide-react";
import * as Atom from "effect/reactivity/Atom";
import * as Effect from "effect/Effect";
import { useState } from "react";
import {
  engineAtom,
  setStudioMemoryThresholdAtom,
  studioAtom,
  threadActivityAtom,
} from "./atoms.ts";

const distributions = Atom.make(Effect.promise(() => window.rofoundry.listWsl().catch(() => [])));

function StudioMemorySetting({ saved }: { saved: number }) {
  const save = useAtomSet(setStudioMemoryThresholdAtom, { mode: "promiseExit" });
  const [draft, setDraft] = useState(String(saved));
  const [status, setStatus] = useState<"idle" | "saving" | "failed">("idle");
  const value = Number(draft);
  const valid = Schema.is(StudioMemoryThresholdGiB)(value);
  const disabled = !valid || value === saved || status === "saving";
  return (
    <form
      className="mt-6"
      onSubmit={async (event) => {
        event.preventDefault();
        if (disabled) return;
        setStatus("saving");
        setStatus(Exit.isFailure(await save(value)) ? "failed" : "idle");
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Studio memory threshold</h2>
        <div className="flex items-center gap-2">
          <input
            aria-label="Studio memory threshold"
            aria-describedby="studio-memory-help"
            aria-invalid={!valid}
            className="w-24 flex-none py-1"
            type="number"
            step="any"
            value={draft}
            disabled={status === "saving"}
            onChange={(event) => {
              setDraft(event.target.value);
              setStatus("idle");
            }}
          />
          GiB
          <button type="submit" className="secondary" disabled={disabled}>
            Save
          </button>
        </div>
      </div>
      <p className="mt-2 text-muted" id="studio-memory-help">
        Below this much free memory, automatic Studio launches and two-player tests pause. You can
        still open Studio manually. The default is {defaultStudioMemoryThresholdGiB} GiB.
      </p>
      {!valid && (
        <p className="mt-2 text-danger" role="alert">
          Enter a number greater than zero.
        </p>
      )}
      {status === "failed" && (
        <p className="mt-2 text-danger" role="alert">
          Could not save the threshold. Try again.
        </p>
      )}
    </form>
  );
}

export function EnvironmentSettings({ creating }: { creating: boolean }) {
  const engine = useAtomValue(engineAtom);
  const studio = useAtomValue(studioAtom);
  const activity = useAtomValue(threadActivityAtom);
  const result = useAtomValue(distributions);
  const distros = AsyncResult.isSuccess(result) ? result.value : undefined;
  const refresh = useAtomRefresh(distributions);
  const [pending, setPending] = useState("");
  const [failure, setFailure] = useState("");
  if (!AsyncResult.isSuccess(engine)) return null;
  const { distro } = engine.value;
  const loaded = AsyncResult.isSuccess(studio) && AsyncResult.isSuccess(activity);
  const busy =
    loaded &&
    (studio.value.sessions.length > 0 ||
      Object.values(activity.value.threads).some(
        (status) => status === "working" || status === "waiting",
      ));
  const select = async (target: string | null) => {
    setPending(target ?? "Windows");
    setFailure("");
    if (!(await window.rofoundry.switchEngine(target).catch(() => false))) {
      setPending("");
      setFailure("Could not switch. Finish any uploads and refresh the list.");
    }
  };
  return (
    <div className="pref-content">
      <div className="appearance-heading">
        <h2>Agent environment</h2>
        <button className="secondary" disabled={!distros || !!pending} onClick={refresh}>
          <RefreshCw size={14} className={!distros ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>
      <p className="mb-4 text-muted">
        Switching reloads Rofoundry. Each environment keeps its own projects, threads and provider
        sign-ins. Studio always runs on Windows.
      </p>
      {[null, ...new Set([...(distro ? [distro] : []), ...(distros ?? [])])].map((target) => (
        <div
          key={target ?? "native:windows"}
          className="flex items-center justify-between gap-4 border-b border-sidebar-line py-3"
        >
          <span className="truncate font-medium">{target ? "WSL2 · " + target : "Windows"}</span>
          {target === distro ? (
            <span className="text-muted">Current</span>
          ) : (
            <button
              className="secondary"
              disabled={!loaded || busy || creating || !!pending}
              onClick={() => void select(target)}
            >
              Use {target ?? "Windows"}
            </button>
          )}
        </div>
      ))}
      {creating && (
        <p className="mt-4" role="status">
          Wait for project creation to finish before switching.
        </p>
      )}
      {busy && (
        <p className="mt-4" role="status">
          Stop active agents and close Studio sessions before switching.
        </p>
      )}
      {pending && (
        <p className="mt-4" role="status">
          Starting {pending}…
        </p>
      )}
      {failure && (
        <p className="mt-4 text-danger" role="alert">
          {failure}
        </p>
      )}
      {AsyncResult.isSuccess(studio) && (
        <StudioMemorySetting
          key={studio.value.memoryThresholdGiB}
          saved={studio.value.memoryThresholdGiB}
        />
      )}
      <h2 className="mt-6 mb-2">Linux setup</h2>
      {distros?.length === 0 && (
        <p className="mb-2">
          No WSL2 distribution found. Install Debian with <code>wsl --install -d Debian</code>,
          finish setup in a terminal and refresh.
        </p>
      )}
      <p className="text-muted">
        Choose a trusted x64 distribution with a regular Linux user. The server and agents run there
        and can receive keys for requested operations. The first launch downloads the tools and may
        take a few minutes.
      </p>
      <p className="mt-3 text-muted">For Debian 13, install the prerequisites in Linux.</p>
      <code className="mt-2 block select-text break-words">
        sudo apt install git curl ca-certificates tar xz-utils unzip openssl
      </code>
    </div>
  );
}
