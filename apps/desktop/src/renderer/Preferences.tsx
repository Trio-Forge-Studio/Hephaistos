import { releaseChannel } from "@rofoundry/contracts/release";
import { Backdrop } from "./ui/backdrop.tsx";
import { Dialog } from "@base-ui/react/dialog";
import { ProviderModels } from "./ProviderModels.tsx";
import { useAtom, useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { ProjectPreferences } from "./ProjectPreferences.tsx";
import { ApiKeys } from "./ApiKeys.tsx";
import { type Project, type ProjectId, type Provider } from "@rofoundry/contracts";
import { type Preference, availableScriptModel, availableTextModel } from "./modelPreferences.ts";
import { ModelSetting } from "./ModelSetting.tsx";
import * as Record from "effect/Record";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Activity,
  Bell,
  ArrowDown,
  Boxes,
  Keyboard,
  KeyRound,
  FolderClosed,
  Info,
  ArrowUpRight,
  Check,
  Copy,
  LoaderCircle,
  Mic,
  RefreshCw,
  Settings2,
  Shield,
  Palette,
  Terminal,
  Plug,
} from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { Select } from "./ui/select.tsx";
import { trackLocked, type UpdateTrack, type UpdateState } from "../shared/updates.ts";
import { appInfoAtom, updateAtom, telemetrySettingAtom, setTelemetryAtom } from "./atoms.ts";
import {
  displayName,
  accountChanged,
  change,
  ids,
  loginAtom,
  names,
  setContinueAfterRestart,
  setSuggestNextPrompt,
  setTextModel,
  setScriptModel,
  useProviderAtom,
  logoutAtom,
  usePreferences,
} from "./providers.ts";

import { Usage } from "./Usage.tsx";

import { Close, ProviderMark, Toggle } from "./ProviderControls.tsx";
import { StudioPluginSettings } from "./StudioPluginSettings.tsx";
import { EnvironmentSettings } from "./EnvironmentSettings.tsx";
import { KeyboardSettings } from "./keybindings/KeyboardSettings.tsx";
import { AppearanceSettings } from "./AppearanceSettings.tsx";
import { VoiceSettings } from "./VoiceSettings.tsx";
import { useAppearanceSaveError } from "./appearance.ts";
import { chime, cues, defaultNotifications, notificationSettings } from "./alerts.ts";

const sections = [
  ["Appearance", Palette],
  ["Keyboard", Keyboard],
  ["Voice", Mic],
  ["Notifications", Bell],
  ["Environment", Terminal],
  ["Providers", Boxes],
  ["Connectors", KeyRound],
  ["Projects", FolderClosed],
  ["Studio Plugin", Plug],
  ["Privacy", Shield],
  ["About", Info],
] as const;
type Page = (typeof sections)[number][0] | "Usage";
const initialPages = {
  settings: "Appearance",
  usage: "Usage",
  projectSettings: "Projects",
  voice: "Voice",
} as const satisfies Record<string, Page>;

export function Preferences({
  creating,
  projects,
  active,
  initial,
  dismiss,
}: {
  creating: boolean;
  projects: readonly Project[];
  active: ProjectId | undefined;
  initial: keyof typeof initialPages;
  dismiss: () => void;
}) {
  const [page, setPage] = useState<Page>(initialPages[initial]);
  const saveError = useAppearanceSaveError();
  const [selected, select] = useState<Provider>("codex");
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <Dialog.Portal>
        <Backdrop />
        <Dialog.Popup className="preferences" initialFocus={false}>
          <Dialog.Title className="sr-only">{page === "Usage" ? page : "Settings"}</Dialog.Title>
          {page === "Usage" ? (
            <Usage />
          ) : (
            <>
              <aside className="flex w-[19%] min-w-44 flex-col border-r border-sidebar-line bg-sidebar text-sidebar-ink">
                <div className="flex h-12 shrink-0 items-center gap-2 border-b border-sidebar-line px-5 font-semibold">
                  <Settings2 size={16} />
                  Settings
                </div>
                <nav
                  className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
                  aria-label="Settings"
                >
                  {sections.map(([item, Icon]) => (
                    <button
                      type="button"
                      className="row"
                      aria-current={page === item ? "page" : undefined}
                      key={item}
                      onClick={() => setPage(item)}
                    >
                      <Icon size={16} />
                      {item}
                    </button>
                  ))}
                  <div className="mt-auto border-t border-sidebar-line pt-3">
                    <button className="row" onClick={() => setPage("Usage")}>
                      <Activity size={16} />
                      Usage
                      <ArrowUpRight size={14} className="ml-auto" />
                    </button>
                  </div>
                </nav>
              </aside>
              <section className="flex min-w-0 flex-1 flex-col">
                <div className="pref-head">
                  <strong className="mr-auto">{page}</strong>
                  <Close />
                </div>
                {saveError && (
                  <p role="alert" className="px-5 py-2 text-danger">
                    Appearance changes apply only to this session. Free up local storage to save
                    them.
                  </p>
                )}
                <div className="min-h-0 flex-1 overflow-y-auto" key={page}>
                  {page === "Appearance" ? (
                    <AppearanceSettings />
                  ) : page === "Keyboard" ? (
                    <KeyboardSettings />
                  ) : page === "Voice" ? (
                    <VoiceSettings openProviders={() => setPage("Providers")} />
                  ) : page === "Notifications" ? (
                    <NotificationSettings />
                  ) : page === "Providers" ? (
                    <Providers selected={selected} select={select} />
                  ) : page === "Projects" ? (
                    <ProjectPreferences projects={projects} active={active} />
                  ) : page === "Connectors" ? (
                    <ApiKeys />
                  ) : page === "Environment" ? (
                    <EnvironmentSettings creating={creating} />
                  ) : page === "Studio Plugin" ? (
                    <StudioPluginSettings />
                  ) : page === "Privacy" ? (
                    <Privacy />
                  ) : (
                    <About />
                  )}
                </div>
              </section>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function NotificationSettings() {
  const [settings = defaultNotifications, setSettings] = useAtom(notificationSettings);
  return (
    <div className="pref-content">
      <div className="setting-group">
        <div className="pref-line">
          <div>
            <strong>Chime</strong>
            <p>Play a sound when a turn finishes, needs approval or fails.</p>
          </div>
          <Toggle
            label="Chime"
            checked={settings.chime}
            set={(enabled) => setSettings({ ...settings, chime: enabled })}
          />
        </div>
        <div className="pref-line">
          <div>
            <strong>Desktop notifications</strong>
            <p>Show alerts when Rofoundry is in the background.</p>
          </div>
          <Toggle
            label="Desktop notifications"
            checked={settings.desktop}
            set={(desktop) => setSettings({ ...settings, desktop })}
          />
        </div>
      </div>
      <h2 className="mt-7 mb-4">Preview chimes</h2>
      <div className="setting-group">
        {Record.keys(cues).map((kind) => (
          <div className="pref-line" key={kind}>
            <strong>{cues[kind].body}</strong>
            <button
              className="secondary"
              aria-label={"Play " + cues[kind].body}
              onClick={() => chime(kind)}
            >
              Play
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function Privacy() {
  const setting = useAtomValue(telemetrySettingAtom);
  const refresh = useAtomRefresh(telemetrySettingAtom);
  const save = useAtomSet(setTelemetryAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setSharing = async (enabled: boolean) => {
    setBusy(true);
    setError("");
    const result = await save(enabled);
    if (Exit.isFailure(result))
      setError(
        enabled
          ? "Could not turn on diagnostics."
          : "Diagnostics are off for this session. Could not save your choice for the next launch.",
      );
    refresh();
    setBusy(false);
  };
  return (
    <div className="pref-content">
      <h2 className="mb-4">Diagnostics</h2>
      <div className="setting-group">
        <div className="pref-line">
          <div>
            <strong>Share performance traces</strong>
            <p>Help us find slow or failed operations in Rofoundry’s local server.</p>
          </div>
          {AsyncResult.isSuccess(setting) && (
            <Toggle
              label="Share performance traces"
              checked={setting.value}
              disabled={busy || setting.waiting}
              set={setSharing}
            />
          )}
        </div>
      </div>
      {AsyncResult.isFailure(setting) && (
        <p role="alert" className="mt-3 text-danger">
          Could not load diagnostics settings.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      )}
      <p className="mt-4 text-muted">
        Rofoundry sends operation names, timing, durations, outcomes, random trace and session IDs,
        your platform, app version and release channel to its cloud service for analysis in Axiom.
      </p>
      <p className="mt-3 text-muted">
        Traces never include prompts, file contents, paths, keys or account details. Turning this
        off discards queued traces immediately.
      </p>
    </div>
  );
}
function Providers({ selected, select }: { selected: Provider; select: (id: Provider) => void }) {
  const prefs = usePreferences();
  return (
    <div className="pref-content flex h-full flex-col !py-5">
      <div className="pref-line mb-3 flex-wrap rounded-xl border border-line bg-panel/40">
        <div className="min-w-0 flex-1 basis-52">
          <strong>Text model</strong>
          <p>Names threads and worktrees across projects.</p>
        </div>
        <ModelSetting scope="text" value={availableTextModel(prefs)} onChange={setTextModel} />
      </div>
      <div className="pref-line mb-3 flex-wrap rounded-xl border border-line bg-panel/40">
        <div className="min-w-0 flex-1 basis-52">
          <strong>3D model</strong>
          <p>
            Threads use this model unless they specify one. Leave it unset for offline Blender
            presets.
          </p>
        </div>
        <ModelSetting
          scope="script"
          value={availableScriptModel(prefs)}
          onChange={setScriptModel}
        />
      </div>
      <div className="pref-line mb-3 rounded-xl border border-line bg-panel/40">
        <div>
          <strong>Suggest next prompt</strong>
          <p>
            Show a prediction in the empty composer after Claude or Codex replies. Press Tab to edit
            it. Each prediction uses an extra request on your plan.
          </p>
        </div>
        <Toggle
          label="Suggest next prompt"
          checked={prefs.suggestNextPrompt ?? false}
          set={setSuggestNextPrompt}
        />
      </div>
      <div className="pref-line mb-3 rounded-xl border border-line bg-panel/40">
        <div>
          <strong>Continue threads after restart</strong>
          <p>Resuming agents can use model credits.</p>
        </div>
        <Toggle
          label="Continue threads after restart"
          checked={prefs.continueAfterRestart ?? true}
          set={setContinueAfterRestart}
        />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(202px,32%)_minmax(0,1fr)] grid-rows-1 overflow-hidden rounded-xl border border-line bg-panel/40">
        <div className="overflow-y-auto border-r border-line">
          {ids.map((id) => (
            <div key={id} className={"provider-tab " + (selected === id ? "chosen" : "")}>
              <button
                className="flex min-w-0 flex-1 items-start gap-2.5 py-4 pl-4 text-left"
                aria-pressed={selected === id}
                onClick={() => select(id)}
              >
                <ProviderMark id={id} size={17} />
                <div className="min-w-0">
                  {prefs[id].enabled ? (
                    <Status id={id} />
                  ) : (
                    <>
                      <h3 className="truncate">{displayName(id, prefs[id])}</h3>
                      <span className="text-xs text-muted">Disabled</span>
                    </>
                  )}
                </div>
              </button>
              <Toggle
                label={"Enable " + names[id]}
                checked={prefs[id].enabled}
                set={(enabled) => change(id, { enabled })}
              />
            </div>
          ))}
        </div>
        {prefs[selected].enabled ? (
          <ProviderDetail key={selected} id={selected} pref={prefs[selected]} />
        ) : (
          <div className="grid place-content-center justify-items-center gap-3 p-5">
            <ProviderMark id={selected} />
            <strong>{names[selected]} is disabled</strong>
            <button className="secondary" onClick={() => change(selected, { enabled: true })}>
              Enable provider
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
function Status({ id }: { id: Provider }) {
  const pref = usePreferences()[id];
  const result = useAtomValue(useProviderAtom(id, pref.usage));
  const info = AsyncResult.isSuccess(result) ? result.value : null;
  useEffect(() => {
    if (info?.models.length && JSON.stringify(info.models) !== JSON.stringify(pref.models))
      change(id, { models: info.models });
  }, [info, pref.models, id]);
  return (
    <>
      <h3 className="truncate">{displayName(id, pref)}</h3>
      <p role="status" className="mt-0.5 text-xs leading-[18px] text-muted">
        {info?.status === "connected"
          ? ["Connected", info.plan].filter(Boolean).join(" · ")
          : info?.status === "signedOut"
            ? "Signed out"
            : AsyncResult.isInitial(result)
              ? "Checking…"
              : "Unavailable"}
      </p>
    </>
  );
}

function ProviderDetail({ id, pref }: { id: Provider; pref: Preference }) {
  const app = useAtomValue(appInfoAtom);
  const distro = AsyncResult.isSuccess(app) ? app.value.distro : null;
  const account = useProviderAtom(id, pref.usage);
  const result = useAtomValue(account);
  const refresh = useAtomRefresh(account);
  const login = useAtomSet(loginAtom(id), { mode: "promiseExit" });
  const logout = useAtomSet(logoutAtom(id), { mode: "promiseExit" });
  const filter = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"login" | "logout">();
  const [confirm, setConfirm] = useState<"login" | "logout">();
  const [error, setError] = useState("");
  const info = AsyncResult.isSuccess(result) ? result.value : null;
  const connected = info?.status === "connected";
  const loading = result.waiting || AsyncResult.isInitial(result);
  const accountAction = async (action: "login" | "logout") => {
    setBusy(action);
    setConfirm(undefined);
    setError("");
    const done = await (action === "login" ? login() : logout());
    if (Exit.isFailure(done))
      setError(
        action === "login"
          ? "Sign-in did not finish. Retry or sign in with the provider CLI."
          : "Could not sign out. Check the provider CLI and try again.",
      );
    setBusy(undefined);
    if (Exit.isSuccess(done)) accountChanged(id);
    else refresh();
  };
  return (
    <div className="provider-detail min-w-0 overflow-y-auto">
      <div className="pref-line">
        <ProviderMark id={id} size={17} />
        <h3 className="truncate text-base">{displayName(id, pref)}</h3>
        <button
          className="icon ml-auto"
          title="Refresh connection"
          aria-label="Refresh connection"
          disabled={loading || !!busy}
          onClick={refresh}
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={14} />
        </button>
        <button
          className="toolbar"
          onClick={() => {
            filter.current?.focus({ preventScroll: true });
            filter.current?.scrollIntoView({ block: "center" });
          }}
        >
          Models <ArrowDown size={13} />
        </button>
      </div>
      <div className="pref-line">
        <label className="shrink-0 font-semibold" htmlFor="provider-name">
          Display name
        </label>
        <input
          id="provider-name"
          className="h-7 max-w-56 px-2 text-[13px]"
          placeholder={names[id]}
          maxLength={36}
          value={pref.displayName ?? ""}
          onChange={(event) => change(id, { displayName: event.target.value })}
        />
      </div>
      <div className="pref-line">
        <div>
          <strong>Usage access</strong>
          <p>Read local session totals and check plan limits.</p>
        </div>
        <Toggle
          label={"Usage access for " + names[id]}
          checked={pref.usage}
          set={(usage) => change(id, { usage })}
        />
      </div>
      <h3 className="px-4 pt-5 pb-1 text-base">Setup</h3>
      <div className="pref-line">
        <strong>{names[id]} CLI</strong>
        <span className="text-sm text-muted">
          {info?.version ? "v" + info.version : loading ? "Checking…" : "Unavailable"}
        </span>
      </div>
      <div className="pref-line flex-wrap">
        <div className="min-w-0">
          <strong>Account</strong>
          {busy ? (
            <p role="status">
              {busy === "login" ? "Finish sign-in in your browser." : "Signing out…"}
            </p>
          ) : connected && info.account ? (
            <p className="break-all">{info.account}</p>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button
            className="secondary"
            disabled={loading || !!busy || !info?.version}
            onClick={() => (connected ? setConfirm("login") : void accountAction("login"))}
          >
            {busy === "login" && <LoaderCircle size={14} className="animate-spin" />}
            {connected ? "Change account" : "Sign in"}
          </button>
          {connected && (
            <button
              className="toolbar"
              disabled={loading || !!busy}
              onClick={() => setConfirm("logout")}
            >
              Sign out
            </button>
          )}
        </div>
        {distro && !connected && info?.runtimePath && (
          <div className="w-full">
            <p>To sign in from a {distro} terminal, run this command and refresh the account.</p>
            <code className="mt-2 block select-text break-all text-xs">
              {"'" +
                info.runtimePath.replaceAll("'", "'\\''") +
                "' " +
                (id === "codex" ? "login --device-auth" : "auth login")}
            </code>
          </div>
        )}
        {confirm && (
          <div className="w-full rounded-lg border border-edge bg-panel p-3">
            <strong>
              {confirm === "login" ? "Change account" : "Sign out"} for {names[id]}?
            </strong>
            <p>This also affects other apps sharing this CLI account.</p>
            <div className="mt-2 flex justify-end gap-2">
              <button className="toolbar" onClick={() => setConfirm(undefined)}>
                Cancel
              </button>
              <button className="secondary" onClick={() => void accountAction(confirm)}>
                Continue
              </button>
            </div>
          </div>
        )}
        {error && (
          <span className="w-full text-xs text-danger" role="alert">
            {error}
          </span>
        )}
      </div>
      <details className="border-b border-line px-4 py-3">
        <summary className="cursor-pointer font-semibold">Runtime path</summary>
        <p className="mt-2 font-mono text-xs leading-5 break-all text-muted">
          {info?.runtimePath || "Unavailable"}
        </p>
      </details>
      <ProviderModels id={id} pref={pref} filterRef={filter} />
    </div>
  );
}

function updateMessage(state: UpdateState) {
  switch (state.status) {
    case "unavailable":
      return "Updates are available in the installed Windows app.";
    case "checking":
      return "Checking for updates…";
    case "current":
      return "Rofoundry is up to date.";
    case "downloading":
      return `Downloading Rofoundry ${state.version}… ${state.percent}%`;
    case "ready":
      return `Version ${state.version} will install when you quit.`;
    default:
      return state.operation === "check"
        ? "Could not check for updates. Try again later."
        : "Download failed. Try again later.";
  }
}

function About() {
  const update = useAtomValue(updateAtom);
  const result = useAtomValue(appInfoAtom);
  const [saveFailed, setSaveFailed] = useState(false);
  const [copied, copy] = useState(false);
  if (!AsyncResult.isSuccess(result))
    return (
      <p role="status" className="p-6 text-muted">
        {AsyncResult.isFailure(result) ? "Could not load app information." : "Loading…"}
      </p>
    );
  const app = result.value;
  const runtime = [
    ["Rofoundry", `${app.appVersion} (${releaseChannel})`],
    ["Electron", app.electronVersion],
    ["Chromium", app.chromeVersion],
    ["Node.js", app.nodeVersion],
    ["SQLite", app.sqliteVersion],
  ];
  return (
    <div className="pref-content">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2>App</h2>
        </div>
        <button
          className="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(runtime.map((pair) => pair.join(" ")).join("\n"));
            copy(true);
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copied" : "Copy versions"}
        </button>
      </div>
      <Details rows={runtime} />
      <div className="mt-6 flex items-start justify-between gap-6">
        <div>
          <span className="font-medium">Update track</span>
          <p className="mt-1 text-muted">
            Canary gets builds from main before release. Switching back to Stable keeps your current
            build until a newer stable version ships.
          </p>
          {saveFailed && <p role="alert">Could not change the update track. Try again later.</p>}
        </div>
        <div className="shrink-0">
          <Select<UpdateTrack>
            label="Update track"
            value={update.track}
            items={[
              { value: "stable", label: "Stable" },
              { value: "canary", label: "Canary" },
            ]}
            disabled={trackLocked(update)}
            onValueChange={async (track) => {
              setSaveFailed(!(await window.rofoundry.setUpdateTrack(track)));
            }}
          />
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between gap-3">
        <p role="status" className="text-muted">
          {updateMessage(update)}
        </p>
        {update.status !== "unavailable" && update.status !== "ready" && (
          <button
            className="secondary shrink-0"
            disabled={update.status === "checking" || update.status === "downloading"}
            onClick={() => window.rofoundry.checkUpdate()}
          >
            <RefreshCw size={14} /> {update.status === "failed" ? "Try again" : "Check for updates"}
          </button>
        )}
      </div>
      <h2 className="mt-8 mb-4">Local storage</h2>
      <Details
        rows={[
          ["Data folder", app.dataDirectory],
          ["Database", app.databasePath],
        ]}
      />
    </div>
  );
}
function Details({ rows }: { rows: string[][] }) {
  return (
    <dl className="divide-y divide-line rounded-xl border border-line bg-panel/60">
      {rows.map(([name, value]) => (
        <div key={name} className="pref-line">
          <dt className="shrink-0 font-medium">{name}</dt>
          <dd className="text-right font-mono text-[13px] break-all text-muted">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
