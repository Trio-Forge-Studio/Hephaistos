import { useMessages } from "./i18n/runtime.ts";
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
  const { models: t, tag } = useMessages();
  const save = useAtomSet(setStudioMemoryThresholdAtom, { mode: "promiseExit" });
  const [draft, setDraft] = useState(String(saved));
  const [status, setStatus] = useState<"idle" | "saving" | "failed">("idle");
  const value = Number(draft);
  const valid = Schema.is(StudioMemoryThresholdGiB)(value);
  const disabled = !valid || value === saved || status === "saving";
  return (
    <form
      className="setting-group mt-6"
      onSubmit={async (event) => {
        event.preventDefault();
        if (disabled) return;
        setStatus("saving");
        setStatus(Exit.isFailure(await save(value)) ? "failed" : "idle");
      }}
    >
      <div className="pref-line flex-wrap gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <strong>{t.threshold}</strong>
          <p id="studio-memory-help">
            {t.memoryHelp(defaultStudioMemoryThresholdGiB.toLocaleString(tag))}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            aria-label={t.threshold}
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
          {t.gib}
          <button type="submit" className="secondary" disabled={disabled}>
            {t.save}
          </button>
        </div>
      </div>
      {!valid && (
        <p className="px-4 py-2 text-danger" role="alert">
          {t.positiveNumber}
        </p>
      )}
      {status === "failed" && (
        <p className="px-4 py-2 text-danger" role="alert">
          {t.thresholdError}
        </p>
      )}
    </form>
  );
}

export function EnvironmentSettings({ creating }: { creating: boolean }) {
  const t = useMessages().models;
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
    loaded && (studio.value.sessions.length > 0 || Object.keys(activity.value.threads).length > 0);
  const select = async (target: string | null) => {
    setPending(target ?? "Windows");
    setFailure("");
    if (!(await window.rofoundry.switchEngine(target).catch(() => false))) {
      setPending("");
      setFailure(t.switchError);
    }
  };
  return (
    <div className="pref-content">
      <div className="appearance-heading">
        <h2>{t.environment}</h2>
        <button className="secondary" disabled={!distros || !!pending} onClick={refresh}>
          <RefreshCw size={14} className={!distros ? "animate-spin" : ""} />
          {t.refresh}
        </button>
      </div>
      <p className="mb-3 text-[0.8125rem] text-muted">{t.switchHint}</p>
      <div className="setting-group">
        {[null, ...new Set([...(distro ? [distro] : []), ...(distros ?? [])])].map((target) => (
          <div key={target ?? "native:windows"} className="pref-line">
            <span className="truncate font-medium">{target ? "WSL2 · " + target : "Windows"}</span>
            {target === distro ? (
              <span className="text-muted">{t.current}</span>
            ) : (
              <button
                className="secondary"
                disabled={!loaded || busy || creating || !!pending}
                onClick={() => void select(target)}
              >
                {t.switchTo(target ?? "Windows")}
              </button>
            )}
          </div>
        ))}
      </div>
      {creating && (
        <p className="mt-4" role="status">
          {t.waitProject}
        </p>
      )}
      {busy && (
        <p className="mt-4" role="status">
          {t.stopAgents}
        </p>
      )}
      {pending && (
        <p className="mt-4" role="status">
          {t.starting(pending)}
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
      <details className="mt-6 text-[0.8125rem] leading-5 text-muted">
        <summary className="cursor-pointer font-medium text-ink">{t.linux}</summary>
        <p className="mt-2">{t.distribution}</p>
        {distros?.length === 0 && (
          <p className="mt-2">
            {t.installDebian} <code>wsl --install -d Debian</code>
            {t.finishSetup}
          </p>
        )}
        <p className="mt-2">{t.debian}</p>
        <code className="mt-1 block select-text break-words text-ink">
          sudo apt install git curl ca-certificates tar xz-utils unzip openssl
        </code>
      </details>
    </div>
  );
}
