import {
  generationProviders,
  type ApiKeyStatus,
  type GenerationProvider,
  type KeySource,
  type ProjectId,
} from "@hephaistos/contracts/ipc";
import { Check, KeyRound, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const providers = {
  openai: ["OpenAI", "Thumbnails, icons and images"],
  elevenlabs: ["ElevenLabs", "Sound effects and music"],
  meshy: ["Meshy", "3D models"],
} as const;
const changes = new EventTarget();

export function useApiKeyStatus(projectId: ProjectId | null, enabled = true) {
  const [status, setStatus] = useState<ApiKeyStatus>();
  useEffect(() => {
    if (!enabled) return undefined;
    let version = 0;
    function refresh() {
      const current = ++version;
      void window.hephaistos.apiKeySettings({ projectId }).then(
        (result) => {
          if (current === version) setStatus(result);
        },
        () => {
          if (current === version) setStatus({ ok: false });
        },
      );
    }
    refresh();
    changes.addEventListener("change", refresh);
    return () => {
      version++;
      changes.removeEventListener("change", refresh);
    };
  }, [projectId, enabled]);
  return status;
}

function KeyRow({
  provider,
  projectId,
  source,
}: {
  provider: GenerationProvider;
  projectId: ProjectId | null;
  source: KeySource;
}) {
  const [name, description] = providers[provider];
  const [mode, setMode] = useState<"edit" | "remove" | "idle">("idle");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const saved = source === (projectId ? "override" : "default");
  const action = saved ? "Replace" : projectId ? "Override" : "Add key";
  const label =
    source === "missing"
      ? "No key"
      : source === "override"
        ? "Project key"
        : projectId
          ? "Using default"
          : "Default saved";
  const close = () => {
    setMode("idle");
    setError("");
  };
  async function save(apiKey: string | null) {
    if (saving) return;
    if (apiKey !== null && !/^[!-~]{1,4096}$/.test(apiKey)) {
      setError("Enter a key without spaces.");
      return;
    }
    setSaving(true);
    const result = await window.hephaistos
      .apiKeySettings({ projectId, change: { provider, apiKey } })
      .catch(() => ({ ok: false }));
    setSaving(false);
    if (!result.ok) {
      setError("Could not update the key. Check secure storage on this device.");
      return;
    }
    close();
    changes.dispatchEvent(new Event("change"));
  }

  return (
    <div className="px-4 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h4 className="font-semibold">{name}</h4>
          <p className="mt-1 text-xs text-muted">{description}</p>
        </div>
        <span
          className="flex items-center gap-1 text-xs text-muted"
          role="status"
          aria-label={name + " key status"}
        >
          {source !== "missing" && <Check size={13} />}
          {label}
        </span>
        {mode === "idle" && (
          <div className="flex items-center gap-1">
            {saved && (
              <button
                className="toolbar"
                aria-label={"Remove " + name + " key"}
                onClick={() => setMode("remove")}
              >
                Remove
              </button>
            )}
            <button
              className="secondary"
              aria-label={action + " for " + name}
              onClick={() => setMode("edit")}
            >
              {action}
            </button>
          </div>
        )}
      </div>
      {mode !== "idle" && (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save(mode === "remove" ? null : (input.current?.value.trim() ?? ""));
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !saving) {
              event.stopPropagation();
              close();
            }
          }}
        >
          {mode === "edit" ? (
            <input
              ref={input}
              autoFocus
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              className="h-8 min-w-40 flex-1 px-2 text-[13px]"
              aria-label={name + " API key"}
              disabled={saving}
              placeholder={"Paste " + name + " API key"}
            />
          ) : (
            <p className="min-w-40 flex-1 text-sm">
              {projectId
                ? "Remove this override? The project will use the default key if available."
                : "Remove this default? Projects with their own key will keep using it."}
            </p>
          )}
          <button type="button" className="toolbar" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            className={mode === "edit" ? "primary" : "secondary text-danger"}
            disabled={saving}
          >
            {saving && <LoaderCircle className="animate-spin" size={14} />}
            {mode === "edit" ? "Save key" : "Confirm removal"}
          </button>
          {error && (
            <p role="alert" className="w-full text-xs text-danger">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

export function ApiKeys({ projectId = null }: { projectId?: ProjectId | null }) {
  const status = useApiKeyStatus(projectId);
  return (
    <section className={projectId ? "mt-7" : "pref-content max-w-[calc(740px+4rem)]"}>
      <div className="mx-4 mb-4">
        <div className="flex items-center gap-2">
          <KeyRound size={16} className="text-muted" />
          <h3 className="text-base font-semibold">
            {projectId ? "Asset API keys" : "Default API keys"}
          </h3>
        </div>
        <p className="mt-1 text-sm text-muted">
          {projectId
            ? "Overrides apply only to this project. Manage defaults in Settings → API keys."
            : "These keys apply to all projects on this device. Override individual providers in Settings → Projects."}
        </p>
      </div>
      <div className="divide-y divide-line rounded-xl border border-line bg-panel/40">
        {!status ? (
          <p className="p-4 text-muted">Checking keys…</p>
        ) : status.ok ? (
          generationProviders.map((provider) => (
            <KeyRow
              key={provider}
              provider={provider}
              projectId={projectId}
              source={status.sources[provider]}
            />
          ))
        ) : (
          <p className="p-4 text-danger" role="alert">
            Could not read the API key settings.
          </p>
        )}
      </div>
      <p className="mx-4 mt-3 text-xs text-muted">
        Keys are encrypted on this device. The ChatGPT plan uses your Codex sign-in.
      </p>
    </section>
  );
}
