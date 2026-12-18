import { useMessages, type Messages, useLanguage, setLanguage } from "./i18n/runtime.ts";
import { locales, type Language } from "./i18n/locales.ts";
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
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowDown,
  Boxes,
  Keyboard,
  KeyRound,
  FolderClosed,
  Info,
  Check,
  Copy,
  LoaderCircle,
  Mic,
  RefreshCw,
  Settings2,
  Search,
  type LucideIcon,
  Palette,
  Terminal,
  Plug,
  UserRound,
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
import { InstallProvider } from "./InstallProvider.tsx";
import { StudioPluginSettings } from "./StudioPluginSettings.tsx";
import { EnvironmentSettings } from "./EnvironmentSettings.tsx";
import { KeyboardSettings } from "./keybindings/KeyboardSettings.tsx";
import { AppearanceSettings } from "./AppearanceSettings.tsx";
import { VoiceSettings } from "./VoiceSettings.tsx";
import { AccountAvatar, AccountSettings, useAccountUser } from "./Account.tsx";
import { useAppearanceSaveError } from "./appearance.ts";
import { clearBadge, defaultNotifications, notificationSettings } from "./alerts.ts";

type Page = keyof Messages["settings"]["pages"];
type SettingsPage = Exclude<Page, "Usage">;

function searchText(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function settingsGroups(
  { settings: t, appearance: a, models, projects, commands }: Messages,
  query: string,
) {
  const term = searchText(query.trim());
  const entry = (id: SettingsPage, Icon: LucideIcon, ...terms: string[]) => ({
    id,
    Icon,
    title: t.pages[id],
    match: term && [t.pages[id], ...terms].find((value) => searchText(value).includes(term)),
  });
  const groups = [
    {
      label: "",
      items: [
        entry(
          "General",
          Settings2,
          t.notifications,
          t.chime,
          t.desktop,
          t.general.language,
          t.privacyTitle,
          t.diagnostics,
          t.share,
        ),
        entry(
          "Appearance",
          Palette,
          a.scheme,
          a.light,
          a.dark,
          a.themes,
          a.interface,
          a.contrast,
          a.opacity,
          a.width,
          a.spacing,
          a.branch,
          a.typography,
          a.fontSize,
          a.monoSize,
          a.wrap,
        ),
        entry("Keyboard", Keyboard, commands.searchShortcuts),
        entry(
          "Voice",
          Mic,
          a.dictation,
          a.dictionary,
          a.indicator,
          a.clean,
          a.cleanupModel,
          a.downloadLabel,
          a.device,
          a.shortcut,
        ),
      ],
    },
    {
      label: t.agents,
      items: [
        entry(
          "Providers",
          Boxes,
          t.textModel,
          t.scriptModel,
          t.models,
          t.suggest,
          t.resume,
          t.account,
          t.usage,
          t.signIn,
          "Claude",
          "Codex",
        ),
        entry("Connectors", KeyRound, models.defaultKeys, "OpenAI", "ElevenLabs"),
      ],
    },
    {
      label: t.workspace,
      items: [
        entry(
          "Projects",
          FolderClosed,
          projects.name,
          projects.icon,
          projects.artwork,
          projects.model,
          models.assetKeys,
        ),
        entry(
          "Environment",
          Terminal,
          models.threshold,
          models.environment,
          models.linux,
          "WSL2",
          "Windows",
        ),
        entry("Studio Plugin", Plug, models.openPanel, models.installation, models.pluginFile),
      ],
    },
    {
      label: "",
      items: [
        entry(
          "Account",
          UserRound,
          t.accountPage.heading,
          t.accountPage.signIn,
          t.accountPage.signOut,
        ),
        entry(
          "About",
          Info,
          t.track,
          t.check,
          t.copy,
          t.storage,
          t.folder,
          t.database,
          t.stable,
          t.canary,
        ),
      ],
    },
  ];
  if (!term) return groups;
  return groups
    .map(({ label, items }) => ({
      label,
      items: items.filter(({ match }) => match || searchText(label).includes(term)),
    }))
    .filter((group) => group.items.length);
}

const initialPages = {
  settings: "General",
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
  const messages = useMessages();
  const t = messages.settings;
  const [page, setPage] = useState<Page>(initialPages[initial]);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const groups = settingsGroups(messages, query);
  const popup = useRef<HTMLDivElement>(null);
  const openPage = (item: SettingsPage) => {
    setPage(item);
    setQuery("");
  };

  const saveError = useAppearanceSaveError();
  const user = useAccountUser();
  const [selected, select] = useState<Provider>("codex");
  return (
    <Dialog.Root
      open
      onOpenChange={(open, details) => {
        if (details.reason === "escape-key" && query) {
          details.cancel();
          setQuery("");
          return;
        }
        if (!open) dismiss();
      }}
    >
      <Dialog.Portal>
        <Backdrop />
        <Dialog.Popup
          className={page === "Usage" ? "preferences" : "preferences settings"}
          ref={popup}
          initialFocus={page === "Usage" ? false : popup}
          onKeyDown={(event) => {
            if (
              event.key === "/" &&
              !event.defaultPrevented &&
              !event.nativeEvent.isComposing &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey &&
              event.target instanceof Element &&
              event.currentTarget.contains(event.target) &&
              !event.target.closest(
                'input,textarea,select,[contenteditable],[data-keybinding-capture],[aria-expanded="true"],[role="combobox"]',
              ) &&
              search.current
            ) {
              event.preventDefault();
              search.current.focus();
            }
          }}
        >
          <Dialog.Title className="sr-only">
            {page === "Usage" ? t.pages.Usage : t.title}
          </Dialog.Title>
          {page === "Usage" ? (
            <Usage />
          ) : (
            <>
              <aside className="settings-sidebar">
                <div className="relative mx-2 my-2 flex h-8 shrink-0 items-center text-sidebar-muted focus-within:text-sidebar-ink">
                  <Search className="pointer-events-none absolute left-2" size={16} />
                  <input
                    ref={search}
                    type="search"
                    aria-label={t.searchSettings}
                    aria-keyshortcuts="/"
                    placeholder={t.search}
                    className="h-full rounded-lg border-0 bg-transparent py-1 pr-2 pl-8 font-medium text-sidebar-ink placeholder:text-sidebar-muted focus:bg-sidebar-ink/5 focus:outline-offset-0"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      const first = groups[0]?.items[0];
                      if (
                        event.key === "Enter" &&
                        !event.nativeEvent.isComposing &&
                        query.trim() &&
                        first
                      )
                        openPage(first.id);
                    }}
                  />
                  {!query && (
                    <kbd
                      aria-hidden="true"
                      className="pointer-events-none absolute right-2 grid size-5 place-items-center border-0 bg-selection p-0 text-xs"
                    >
                      /
                    </kbd>
                  )}
                </div>
                <nav
                  className="min-h-0 flex-1 scroll-pb-6 space-y-5 overflow-y-auto px-2 pb-6"
                  aria-label={t.title}
                >
                  {groups.map(({ label, items }) => (
                    <div className="space-y-1" key={label || items[0]?.id}>
                      {label && <h3 className="px-2.5 pb-1 text-xs text-sidebar-muted">{label}</h3>}
                      {items.map(({ id, Icon, title, match }) => (
                        <button
                          type="button"
                          className="row"
                          aria-current={page === id ? "page" : undefined}
                          key={id}
                          data-page={id}
                          onClick={() => openPage(id)}
                        >
                          <Icon className="shrink-0" size={16} />
                          <span className="min-w-0">
                            {title}
                            {match && match !== title && (
                              <span className="block truncate text-xs font-normal">{match}</span>
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                  ))}
                  {!groups.length && (
                    <p role="status" className="px-2.5 py-2 text-sidebar-muted">
                      {t.noResults}
                    </p>
                  )}
                </nav>
                <div className="relative shrink-0 px-2 pb-3 pt-1 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-sidebar">
                  <button
                    type="button"
                    className="row"
                    aria-label={t.accountPage.open}
                    onClick={() => openPage("Account")}
                  >
                    <AccountAvatar name={user?.name ?? null} />
                    <span className="min-w-0 truncate">
                      {user ? user.name : t.accountPage.signIn}
                    </span>
                  </button>
                </div>
              </aside>
              <section className="flex min-w-0 flex-1 flex-col">
                <div className="pref-head">
                  <span className="text-muted">{t.title}</span>
                  <span className="text-muted" aria-hidden="true">
                    /
                  </span>
                  <strong className="mr-auto">{t.pages[page]}</strong>
                  <Close />
                </div>
                {saveError && (
                  <p role="alert" className="px-5 py-2 text-danger">
                    {t.appearanceError}
                  </p>
                )}
                <div className="min-h-0 flex-1 overflow-y-auto" key={page}>
                  {page === "General" ? (
                    <General />
                  ) : page === "Appearance" ? (
                    <AppearanceSettings />
                  ) : page === "Keyboard" ? (
                    <KeyboardSettings />
                  ) : page === "Voice" ? (
                    <VoiceSettings openProviders={() => openPage("Providers")} />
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
                  ) : page === "Account" ? (
                    <AccountSettings />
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
function General() {
  const t = useMessages().settings.general;
  const language = useLanguage();
  return (
    <div className="pref-content space-y-7">
      <NotificationSettings />
      <div className="setting-group">
        <div className="pref-line">
          <strong>{t.language}</strong>
          <Select<Language>
            label={t.language}
            value={language}
            items={[
              { value: "system", label: t.system },
              { value: "en", label: locales.en.label },
              { value: "fr", label: locales.fr.label },
            ]}
            onValueChange={setLanguage}
          />
        </div>
      </div>
      <Privacy />
    </div>
  );
}

function NotificationSettings() {
  const t = useMessages().settings;
  const [settings = defaultNotifications, setSettings] = useAtom(notificationSettings);
  return (
    <section>
      <h2 className="mb-3 px-4">{t.notifications}</h2>
      <div className="setting-group">
        <div className="pref-line">
          <div>
            <strong>{t.chime}</strong>
            <p>{t.chimeHint}</p>
          </div>
          <Toggle
            label={t.chime}
            checked={settings.chime}
            set={(enabled) => setSettings({ ...settings, chime: enabled })}
          />
        </div>
        <div className="pref-line">
          <div>
            <strong>{t.desktop}</strong>
            <p>{t.desktopHint}</p>
          </div>
          <Toggle
            label={t.desktop}
            checked={settings.desktop}
            set={(desktop) => {
              setSettings({ ...settings, desktop });
              if (!desktop) clearBadge();
            }}
          />
        </div>
      </div>
    </section>
  );
}

function Privacy() {
  const t = useMessages().settings;
  const setting = useAtomValue(telemetrySettingAtom);
  const refresh = useAtomRefresh(telemetrySettingAtom);
  const save = useAtomSet(setTelemetryAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setSharing = async (enabled: boolean) => {
    setBusy(true);
    setError("");
    const result = await save(enabled);
    if (Exit.isFailure(result)) setError(enabled ? t.enableError : t.saveError);
    refresh();
    setBusy(false);
  };
  return (
    <section>
      <h2 className="mb-3 px-4">{t.privacyTitle}</h2>
      <div className="setting-group">
        <div className="pref-line">
          <div>
            <strong>{t.share}</strong>
            <details className="mt-0.5 text-[0.8125rem] leading-5 text-muted">
              <summary className="cursor-pointer hover:text-ink">{t.sharedData}</summary>
              <p>{t.data}</p>
              <p>{t.privacy}</p>
            </details>
          </div>
          {AsyncResult.isSuccess(setting) && (
            <Toggle
              label={t.share}
              checked={setting.value}
              disabled={busy || setting.waiting}
              set={setSharing}
            />
          )}
        </div>
      </div>
      {AsyncResult.isFailure(setting) && (
        <p role="alert" className="mt-3 text-danger">
          {t.loadError}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
function Providers({ selected, select }: { selected: Provider; select: (id: Provider) => void }) {
  const t = useMessages().settings;
  const prefs = usePreferences();
  return (
    <div className="pref-content flex h-full flex-col !py-5">
      <div className="pref-line mb-3 flex-wrap rounded-xl border border-line bg-panel/40">
        <div className="min-w-0 flex-1 basis-52">
          <strong>{t.textModel}</strong>
          <p>{t.textHint}</p>
        </div>
        <ModelSetting scope="text" value={availableTextModel(prefs)} onChange={setTextModel} />
      </div>
      <div className="pref-line mb-3 flex-wrap rounded-xl border border-line bg-panel/40">
        <div className="min-w-0 flex-1 basis-52">
          <strong>{t.scriptModel}</strong>
          <p>{t.scriptHint}</p>
        </div>
        <ModelSetting
          scope="script"
          value={availableScriptModel(prefs)}
          onChange={setScriptModel}
        />
      </div>
      <div className="pref-line mb-3 rounded-xl border border-line bg-panel/40">
        <div>
          <strong>{t.suggest}</strong>
          <p>{t.suggestHint}</p>
        </div>
        <Toggle
          label={t.suggest}
          checked={prefs.suggestNextPrompt ?? false}
          set={setSuggestNextPrompt}
        />
      </div>
      <div className="pref-line mb-3 rounded-xl border border-line bg-panel/40">
        <div>
          <strong>{t.resume}</strong>
          <p>{t.resumeHint}</p>
        </div>
        <Toggle
          label={t.resume}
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
                      <span className="text-xs text-muted">{t.disabled}</span>
                    </>
                  )}
                </div>
              </button>
              <Toggle
                label={t.enableName(names[id])}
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
            <strong>{t.disabledName(names[selected])}</strong>
            <button className="secondary" onClick={() => change(selected, { enabled: true })}>
              {t.enable}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
function Status({ id }: { id: Provider }) {
  const t = useMessages().settings;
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
          ? [t.connected, info.plan].filter(Boolean).join(" · ")
          : info?.status === "signedOut"
            ? t.signedOut
            : info?.status === "notInstalled"
              ? t.notInstalled
              : AsyncResult.isInitial(result)
                ? t.checking
                : t.unavailable}
      </p>
    </>
  );
}

function ProviderDetail({ id, pref }: { id: Provider; pref: Preference }) {
  const t = useMessages().settings;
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
    if (Exit.isFailure(done)) setError(action === "login" ? t.signInError : t.signOutError);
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
          title={t.refresh}
          aria-label={t.refresh}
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
          {t.models} <ArrowDown size={13} />
        </button>
      </div>
      <div className="pref-line">
        <label className="shrink-0 font-semibold" htmlFor="provider-name">
          {t.displayName}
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
          <strong>{t.usage}</strong>
          <p>{t.usageHint}</p>
        </div>
        <Toggle
          label={t.access(names[id])}
          checked={pref.usage}
          set={(usage) => change(id, { usage })}
        />
      </div>
      <h3 className="px-4 pt-5 pb-1 text-base">{t.setup}</h3>
      <div className="pref-line">
        <strong>{t.cli(names[id])}</strong>
        {info?.status === "notInstalled" ? (
          <InstallProvider provider={id} />
        ) : (
          <span className="text-sm text-muted">
            {info?.version ? "v" + info.version : loading ? t.checking : t.unavailable}
          </span>
        )}
      </div>
      <div className="pref-line flex-wrap">
        <div className="min-w-0">
          <strong>{t.account}</strong>
          {busy ? (
            <p role="status">{busy === "login" ? t.finish : t.signingOut}</p>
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
            {connected ? t.change : t.signIn}
          </button>
          {connected && (
            <button
              className="toolbar"
              disabled={loading || !!busy}
              onClick={() => setConfirm("logout")}
            >
              {t.signOut}
            </button>
          )}
        </div>
        {distro && !connected && info?.runtimePath && (
          <div className="w-full">
            <p>{t.terminal(distro)}</p>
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
              {confirm === "login" ? t.confirmChange(names[id]) : t.confirmLogout(names[id])}
            </strong>
            <p>{t.shared}</p>
            <div className="mt-2 flex justify-end gap-2">
              <button className="toolbar" onClick={() => setConfirm(undefined)}>
                {t.cancel}
              </button>
              <button className="secondary" onClick={() => void accountAction(confirm)}>
                {t.continue}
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
        <summary className="cursor-pointer font-semibold">{t.runtime}</summary>
        <p className="mt-2 font-mono text-xs leading-5 break-all text-muted">
          {info?.runtimePath || t.unavailable}
        </p>
      </details>
      <ProviderModels id={id} pref={pref} filterRef={filter} />
    </div>
  );
}

function updateMessage(t: Messages["settings"], state: UpdateState) {
  switch (state.status) {
    case "unavailable":
      return t.installed;
    case "checking":
      return t.checkingUpdates;
    case "current":
      return t.current;
    case "downloading":
      return t.downloading(state.version, state.percent);
    case "ready":
      return t.ready(state.version);
    default:
      return state.operation === "check" ? t.checkError : t.downloadError;
  }
}

function About() {
  const t = useMessages().settings;
  const update = useAtomValue(updateAtom);
  const result = useAtomValue(appInfoAtom);
  const [saveFailed, setSaveFailed] = useState(false);
  const [copied, copy] = useState(false);
  if (!AsyncResult.isSuccess(result))
    return (
      <p role="status" className="p-6 text-muted">
        {AsyncResult.isFailure(result) ? t.infoError : t.loading}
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
          <h2>{t.app}</h2>
        </div>
        <button
          className="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(runtime.map((pair) => pair.join(" ")).join("\n"));
            copy(true);
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? t.copied : t.copy}
        </button>
      </div>
      <Details rows={runtime} />
      <div className="mt-6 flex items-start justify-between gap-6">
        <div>
          <span className="font-medium">{t.track}</span>
          <p className="mt-1 text-muted">{t.trackHint}</p>
          {saveFailed && <p role="alert">{t.trackError}</p>}
        </div>
        <div className="shrink-0">
          <Select<UpdateTrack>
            label={t.track}
            value={update.track}
            items={[
              { value: "stable", label: t.stable },
              { value: "canary", label: t.canary },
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
          {updateMessage(t, update)}
        </p>
        {update.status !== "unavailable" && update.status !== "ready" && (
          <button
            className="secondary shrink-0"
            disabled={update.status === "checking" || update.status === "downloading"}
            onClick={() => window.rofoundry.checkUpdate()}
          >
            <RefreshCw size={14} /> {update.status === "failed" ? t.retry : t.check}
          </button>
        )}
      </div>
      <h2 className="mt-8 mb-4">{t.storage}</h2>
      <Details
        rows={[
          [t.folder, app.dataDirectory],
          [t.database, app.databasePath],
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
