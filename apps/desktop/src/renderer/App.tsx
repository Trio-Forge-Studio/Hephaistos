import { useMessages } from "./i18n/runtime.ts";
import { ContextMenu } from "@base-ui/react/context-menu";
import { Tabs } from "@base-ui/react/tabs";
import {
  RegistryContext,
  useAtom,
  useAtomRefresh,
  useAtomSet,
  useAtomValue,
} from "@effect/atom-react";
import type { NewProject, Project, ProjectId } from "@rofoundry/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  ChartNoAxesColumn,
  RefreshCw,
  Search,
  Settings,
  ChevronDown,
  FolderClosed,
  Plus,
  X,
  LoaderCircle,
  Check,
  CircleCheck,
  CirclePause,
  Bot,
  CircleAlert,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useContext,
  useDeferredValue,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Anvil } from "./Anvil.tsx";
import CommandPalette from "./CommandPalette.tsx";
import { useCommands } from "./keybindings/dispatcher.ts";
import { useShortcutLabels } from "./keybindings/store.ts";
import { chime, clearBadge, notificationSettings, defaultNotifications, notify } from "./alerts.ts";
import { openPanel, projectPanels, projectView } from "./drafts.ts";
import { ProjectMark } from "./ProjectMark.tsx";
import {
  engineAtom,
  createProjectAtom,
  projectsAtom,
  threadActivityAtom,
  threadAlertsAtom,
  updateAtom,
} from "./atoms.ts";
import { closeTab, openTab, restoreTabs } from "./projectTabs.ts";
import { StarterBrick } from "./StarterBrick.tsx";
import { dictationControlAtom, voiceSettingsAtom } from "./speech/dictation.ts";
import { bindPushToTalk } from "./speech/pushToTalk.ts";

const workspaceModuleAtom = Atom.make(Effect.promise(() => import("./Workspace.tsx"))).pipe(
  Atom.keepAlive,
);
const FileIconSprite = lazy(() =>
  import("./FileChip.tsx").then((m) => ({ default: m.FileIconSprite })),
);
const Dialogs = lazy(() =>
  import("./Dialogs.tsx").then(({ ProjectDialogs }) => ({ default: ProjectDialogs })),
);

const Preferences = lazy(() =>
  import("./Preferences.tsx").then((m) => ({ default: m.Preferences })),
);

type DialogState =
  | "palette"
  | "projects"
  | "new"
  | "settings"
  | "voice"
  | "usage"
  | { projectSettings: ProjectId };
type Creation =
  | { status: "preparing"; name: string }
  | { status: "failed"; input: NewProject; message: string }
  | { status: "ready"; project: Project };

export function App() {
  const t = useMessages().workspace;

  const engine = useAtomValue(engineAtom);
  const projects = useAtomValue(projectsAtom);
  const refresh = useAtomRefresh(projectsAtom);
  if (AsyncResult.isSuccess(projects) && AsyncResult.isSuccess(engine)) {
    return (
      <ProjectShell
        distro={engine.value.distro}
        engineError={engine.value.engineError}
        projects={projects.value}
        refresh={refresh}
      />
    );
  }
  if (AsyncResult.isInitial(projects) || AsyncResult.isInitial(engine)) return null;
  return (
    <main className="grid h-full place-content-center gap-3 text-center text-sm text-muted">
      <p role="alert">{t.projectsError}</p>
      <button className="secondary" onClick={refresh}>
        {t.tryAgain}
      </button>
    </main>
  );
}

const agentBadges = [
  {
    status: "done",
    dot: "bg-success",
    Icon: Check,
    className: "rounded-full bg-success/10 px-1 text-success inset-ring inset-ring-success/40",
  },
  {
    status: "failed",
    dot: "bg-danger",
    Icon: CircleAlert,
    className: "text-danger",
  },
  { status: "working", dot: "bg-muted", Icon: Bot, className: "opacity-80" },
  {
    status: "waiting",
    dot: "bg-warning",
    Icon: CirclePause,
    className: "text-warning",
  },
] as const;

const urgency = { waiting: 0, failed: 1, done: 2, working: 3 };

function ProjectActivity({ id, folded }: { readonly id: ProjectId; readonly folded: boolean }) {
  const messages = useMessages();
  const t = messages.workspace;

  const counts = useAtomValue(threadActivityAtom, (state) =>
    AsyncResult.isSuccess(state) ? state.value.projects[id] : undefined,
  );
  if (!counts) return null;
  const badges = agentBadges.flatMap((badge) => {
    const count = counts[badge.status];
    if (!count) return [];
    const description = t.activity[badge.status](count);
    return [{ ...badge, count, description }];
  });
  if (folded) badges.sort((a, b) => urgency[a.status] - urgency[b.status]);
  const first = badges[0];
  if (!first) return null;
  if (folded) {
    const description = badges.map((badge) => badge.description).join(", ");
    return (
      <span
        role="img"
        aria-label={description}
        title={description}
        className={`absolute top-0.5 right-0.5 size-1.5 rounded-full ring-2 ring-chrome ${first.dot}`}
      />
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-1.5 leading-5 tabular-nums">
      {badges.map(({ status, description, count, Icon, className }) => {
        return (
          <span
            key={status}
            role="img"
            aria-label={description}
            title={description}
            className={`flex h-4.5 items-center gap-0.5 ${className}`}
          >
            <Icon aria-hidden size={14} />
            {count.toLocaleString(messages.tag)}
          </span>
        );
      })}
    </span>
  );
}

function ProjectShell({
  distro,
  engineError,
  projects,
  refresh,
}: {
  readonly distro: string | null;
  readonly engineError: string | null;
  readonly projects: readonly Project[];
  readonly refresh: () => void;
}) {
  const t = useMessages().workspace;

  const update = useAtomValue(updateAtom);
  const storageKey = distro ? "project-tabs:wsl:" + distro : "project-tabs";
  const [notice, setNotice] = useState(engineError);
  const [tabs, setTabs] = useState(() => restoreTabs(projects, localStorage.getItem(storageKey)));
  const [dialog, setDialog] = useState<DialogState>();
  const [creation, setCreation] = useState<Creation>();
  const create = useAtomSet(createProjectAtom, { mode: "promiseExit" });
  const newProject = creation?.status === "preparing" ? undefined : () => setDialog("new");
  const autoOpen = useRef(false);
  const deferredDialog = useDeferredValue(dialog);
  const picker = useRef<HTMLButtonElement>(null);
  const selectedTab = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const initialTabs = useRef(tabs);
  const byId = new Map(projects.map((game) => [game.id, game]));
  const current = tabs.active ? byId.get(tabs.active) : undefined;
  const [view, setView] = useAtom(projectView(current?.id));
  const hasCurrent = Boolean(current);
  const dismiss = () => setDialog(undefined);
  const open = (id: ProjectId) => {
    dismiss();
    if (creation?.status === "ready" && creation.project.id === id) setCreation(undefined);
    setTabs((previous) => openTab(previous, id));
  };
  const close = (id: ProjectId) => setTabs((previous) => closeTab(previous, id));

  useLayoutEffect(() => {
    if (tabs.active || dialog) autoOpen.current = false;
  }, [tabs.active, dialog]);

  const dictation = useAtomValue(dictationControlAtom);
  useLayoutEffect(() => bindPushToTalk(dictation), [dictation]);
  const registry = useContext(RegistryContext);
  useLayoutEffect(
    () =>
      registry.subscribe(voiceSettingsAtom, (requested) => {
        if (!requested) return;
        registry.set(voiceSettingsAtom, false);
        setDialog("voice");
      }),
    [registry],
  );

  useLayoutEffect(() => {
    window.addEventListener("focus", clearBadge);
    return () => window.removeEventListener("focus", clearBadge);
  }, []);

  useLayoutEffect(
    () =>
      registry.subscribe(threadAlertsAtom, (result) => {
        if (!AsyncResult.isSuccess(result)) return;
        const alert = result.value;
        const settings = registry.get(notificationSettings) ?? defaultNotifications;
        if (settings.chime) chime(alert.kind);
        if (settings.desktop)
          notify(alert, () => {
            const { projectId, threadId } = alert;
            window.focus();
            setDialog(undefined);
            setTabs((previous) => openTab(previous, projectId));
            registry.set(projectView(projectId), "agents");
            registry.update(
              projectPanels(projectId),
              (state) => state && openPanel(state, threadId),
            );
          });
      }),
    [registry],
  );

  const submit = async (input: NewProject) => {
    if (creation?.status === "preparing") return;
    autoOpen.current = !tabs.active;
    dismiss();
    setCreation({ status: "preparing", name: input.name });
    const result = await create(input);
    if (Exit.isFailure(result)) {
      const reason = Cause.squash(result.cause);
      setCreation({
        status: "failed",
        input,
        message: reason instanceof Error ? reason.message : t.createError,
      });
      return;
    }
    if (autoOpen.current) {
      setCreation(undefined);
      open(result.value.id);
    } else {
      setCreation({ status: "ready", project: result.value });
    }
    refresh();
  };

  useLayoutEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(tabs));
    const target = hasCurrent ? selectedTab.current : picker.current;
    if (!target || (tabs.active && !hasCurrent)) return undefined;
    const reveal = () => target.scrollIntoView({ block: "nearest", inline: "nearest" });
    const resize = new ResizeObserver(reveal);
    if (strip.current) resize.observe(strip.current);
    // Let Base UI register a newly added tab before moving keyboard focus to it.
    const frame = requestAnimationFrame(() => {
      if (initialTabs.current !== tabs && !panel.current?.contains(document.activeElement))
        target.focus({ preventScroll: true });
      reveal();
    });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, [tabs, hasCurrent, storageKey]);

  const cycle = (step: number) => {
    if (!tabs.active) return;
    const index = tabs.open.indexOf(tabs.active) + step;
    const next = tabs.open.at(index % tabs.open.length);
    if (next) open(next);
  };
  useCommands(
    {
      "commandPalette.toggle": () => (dialog === "palette" ? dismiss() : setDialog("palette")),
      "settings.open": () => setDialog("settings"),
      "usage.open": () => setDialog("usage"),
      "projects.switch": () => setDialog("projects"),
      "project.new": () => newProject?.(),
      "project.settings": () => {
        if (current) setDialog({ projectSettings: current.id });
      },
      "tab.close": () => {
        if (tabs.active) close(tabs.active);
      },
      "tab.next": () => cycle(1),
      "tab.previous": () => cycle(-1),
      "view.agents": () => {
        if (current) setView("agents");
      },
      "view.map": () => {
        if (current) setView("map");
      },
      "view.assets": () => {
        if (current) setView("assets");
      },
      "view.game": () => {
        if (current) setView("game");
      },
    },
    {
      // Lazy dialogs can be pending before their DOM role is mounted.
      ...(dialog && { dialogOpen: true }),
      paletteOpen: dialog === "palette",
      projectOpen: Boolean(tabs.active),
    },
  );

  const labels = useShortcutLabels();
  const palette = labels("commandPalette.toggle");
  const switcher = labels("projects.switch");
  const createProject = labels("project.new");
  const closeTabLabel = labels("tab.close");
  const usage = labels("usage.open");
  const settings = labels("settings.open");

  return (
    <Tabs.Root value={tabs.active} onValueChange={open} className="flex h-full flex-col text-sm">
      <Suspense fallback={null}>
        <FileIconSprite />
      </Suspense>
      <header className="titlebar">
        <div className="brand">
          <Anvil dev={import.meta.env.DEV} size={20} />
          <span>Rofoundry</span>
        </div>
        <button
          ref={picker}
          className="toolbar"
          aria-haspopup="dialog"
          aria-keyshortcuts={switcher.aria}
          title={switcher.title(t.switchProject)}
          onClick={() => setDialog("projects")}
        >
          <FolderClosed size={16} />{" "}
          <span className={current ? "sr-only" : undefined}>{t.projects}</span>{" "}
          <ChevronDown size={13} />
        </button>
        {tabs.open.length > 0 && (
          <Tabs.List
            ref={strip}
            activateOnFocus
            aria-label={t.openProjects}
            className="tabs flex min-w-0 gap-1 overflow-x-auto"
            onWheel={(event) => {
              if (!event.deltaX && !event.shiftKey && !event.ctrlKey) {
                event.currentTarget.scrollLeft += event.deltaY;
              }
            }}
          >
            {tabs.open.map((id) => {
              const project = byId.get(id);
              if (!project) return null;
              const active = id === tabs.active;
              const folded = !active;
              return (
                <ContextMenu.Root key={id}>
                  <ContextMenu.Trigger
                    role="presentation"
                    className={`group relative flex shrink-0 items-center ${folded ? "" : "min-w-32"}`}
                    onMouseDown={(event) => {
                      if (event.button === 2) event.preventDefault();
                    }}
                    onAuxClick={(event) => {
                      if (event.button === 1) close(id);
                    }}
                  >
                    <Tabs.Tab
                      ref={active ? selectedTab : null}
                      value={id}
                      className="project-tab"
                      title={folded ? project.name : project.folder}
                      aria-keyshortcuts={
                        closeTabLabel.aria ? "Delete " + closeTabLabel.aria : "Delete"
                      }
                      onKeyDown={(event) => {
                        if (event.key === "Delete") close(id);
                      }}
                    >
                      <ProjectMark project={project} active={active} />
                      <span className={folded ? "sr-only" : "max-w-30 truncate"}>
                        {project.name}
                      </span>
                      <ProjectActivity id={id} folded={folded} />
                    </Tabs.Tab>
                    {!folded && (
                      <button
                        tabIndex={-1}
                        aria-label={t.closeName(project.name)}
                        title={closeTabLabel.title(t.closeProject)}
                        className="icon absolute right-1.5 size-6"
                        onClick={() => close(id)}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </ContextMenu.Trigger>
                  <ContextMenu.Portal>
                    <ContextMenu.Positioner className="isolate z-50">
                      <ContextMenu.Popup className="dropdown-glass min-w-40 rounded-lg p-1 text-[13px] outline-none">
                        <ContextMenu.Item
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none select-none data-highlighted:bg-raised data-highlighted:text-raised-ink"
                          onClick={() => setDialog({ projectSettings: id })}
                        >
                          <Settings size={14} />
                          {t.settings}
                        </ContextMenu.Item>
                      </ContextMenu.Popup>
                    </ContextMenu.Positioner>
                  </ContextMenu.Portal>
                </ContextMenu.Root>
              );
            })}
          </Tabs.List>
        )}
        <button
          className="toolbar"
          aria-label={t.newProject}
          aria-haspopup="dialog"
          aria-keyshortcuts={createProject.aria}
          title={createProject.title(t.newProject)}
          disabled={!newProject}
          onClick={newProject}
        >
          <Plus size={17} /> {!current && <span>{t.newProject}</span>}
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-1 pl-3">
          <button
            className="toolbar gap-1"
            aria-label={t.palette}
            aria-keyshortcuts={palette.aria}
            aria-haspopup="dialog"
            title={palette.title(t.palette)}
            onClick={() => setDialog("palette")}
          >
            <Search size={15} />
            {palette.kbd && <kbd>{palette.kbd}</kbd>}
          </button>
          {update.status === "ready" && (
            <button
              className="toolbar text-ember"
              disabled={creation?.status === "preparing"}
              title={t.install(update.version)}
              onClick={() => window.rofoundry.restartUpdate()}
            >
              <RefreshCw size={15} /> {t.restart}
            </button>
          )}
          <button
            className="icon"
            aria-label={t.usage}
            title={usage.title(t.usage)}
            aria-keyshortcuts={usage.aria}
            aria-haspopup="dialog"
            onClick={() => setDialog("usage")}
          >
            <ChartNoAxesColumn size={17} />
          </button>
          <button
            className="icon"
            aria-label={t.settings}
            title={settings.title(t.settings)}
            aria-keyshortcuts={settings.aria}
            aria-haspopup="dialog"
            onClick={() => setDialog("settings")}
          >
            <Settings size={16} />
          </button>
        </div>
      </header>
      {notice && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 py-2 text-danger">
          {notice}
          <button className="secondary" onClick={() => setNotice(null)}>
            {t.dismiss}
          </button>
        </div>
      )}
      {creation && (
        <div
          role={creation.status === "failed" ? "alert" : "status"}
          className="flex min-h-10 shrink-0 items-center gap-2 border-b border-line bg-panel px-4 py-1 text-[13px]"
        >
          {creation.status === "preparing" ? (
            <>
              <LoaderCircle size={15} className="shrink-0 text-ember motion-safe:animate-spin" />
              <span className="truncate">{t.preparing(creation.name)}</span>
            </>
          ) : (
            <>
              {creation.status === "ready" ? (
                <>
                  <CircleCheck size={15} className="shrink-0 text-ember" />
                  <span className="truncate">{t.ready(creation.project.name)}</span>
                  <button className="toolbar text-ember" onClick={() => open(creation.project.id)}>
                    {t.open}
                  </button>
                </>
              ) : (
                <>
                  <CircleAlert size={15} className="shrink-0 text-danger" />
                  <span className="max-h-20 overflow-y-auto wrap-anywhere">
                    {t.creationFailed(creation.input.name)} {creation.message}
                  </span>
                  <button className="toolbar text-ember" onClick={newProject}>
                    {t.edit}
                  </button>
                </>
              )}
              <button
                className="icon ml-auto"
                aria-label={t.dismiss}
                onClick={() => setCreation(undefined)}
              >
                <X size={15} />
              </button>
            </>
          )}
        </div>
      )}
      <main ref={panel} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {current ? (
          <Tabs.Panel value={current.id} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <WorkspaceSlot
              key={current.id}
              project={current}
              onProjects={() => setDialog({ projectSettings: current.id })}
            />
          </Tabs.Panel>
        ) : !tabs.active ? (
          <Home
            projects={projects}
            open={open}
            create={newProject}
            browse={() => setDialog("projects")}
          />
        ) : (
          <p className="m-auto text-muted" role="status">
            {t.openingProject}
          </p>
        )}
      </main>
      {dialog === "palette" && (
        <CommandPalette
          dismiss={dismiss}
          navigate={setDialog}
          projects={projects}
          open={open}
          active={
            current
              ? {
                  project: current,
                  view,
                  switchView: (next) => {
                    setView(next);
                    dismiss();
                  },
                  settings: () => setDialog({ projectSettings: current.id }),
                }
              : undefined
          }
          create={newProject}
        />
      )}
      <Suspense fallback={null}>
        {dialog &&
          dialog !== "palette" &&
          dialog === deferredDialog &&
          (dialog === "usage" ||
          dialog === "settings" ||
          dialog === "voice" ||
          typeof dialog === "object" ? (
            <Preferences
              creating={creation?.status === "preparing"}
              projects={projects}
              active={typeof dialog === "object" ? dialog.projectSettings : current?.id}
              initial={typeof dialog === "object" ? "projectSettings" : dialog}
              dismiss={dismiss}
            />
          ) : (
            <Dialogs
              dialog={dialog}
              dismiss={dismiss}
              projects={projects}
              tabs={tabs}
              open={open}
              initial={creation?.status === "failed" ? creation.input : undefined}
              submit={submit}
              create={newProject}
            />
          ))}
      </Suspense>
    </Tabs.Root>
  );
}

function WorkspaceSlot(props: React.ComponentProps<typeof import("./Workspace.tsx").Workspace>) {
  const t = useMessages().workspace;

  const result = useAtomValue(workspaceModuleAtom);
  if (AsyncResult.isSuccess(result)) return <result.value.Workspace {...props} />;
  return AsyncResult.isFailure(result) ? (
    <p className="p-5 text-muted" role="alert">
      {t.loadError}
    </p>
  ) : (
    <p className="p-5 text-muted" role="status">
      {t.opening}
    </p>
  );
}

function Home({
  projects,
  open,
  create,
  browse,
}: {
  readonly projects: readonly Project[];
  readonly open: (id: ProjectId) => void;
  readonly create: (() => void) | undefined;
  readonly browse: () => void;
}) {
  const t = useMessages().workspace;

  const labels = useShortcutLabels();
  const browseKey = labels("projects.switch").kbd;
  const createKey = labels("project.new").kbd;
  return (
    <section className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-8 text-center">
      <div className="my-auto flex w-full max-w-lg flex-col items-center pb-10 [@media(max-height:640px)]:pb-0">
        <StarterBrick />
        <h1 className="mb-2 text-[28px] leading-tight font-semibold tracking-tight">
          {projects.length ? t.openProject : t.firstGame}
        </h1>
        {projects.length ? (
          <div className="mt-4 mb-5 w-full">
            {projects
              .slice(-3)
              .toReversed()
              .map((project) => (
                <button
                  key={project.id}
                  className="row gap-3 text-left"
                  title={project.folder}
                  onClick={() => open(project.id)}
                >
                  <ProjectMark project={project} />
                  <span className="max-w-1/2 truncate font-medium text-ink">{project.name}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">
                    {project.folder}
                  </span>
                </button>
              ))}
          </div>
        ) : (
          <p className="mb-6 text-[15px] text-muted">{t.start}</p>
        )}
        <div className="flex gap-2">
          {projects.length > 0 && (
            <button className="secondary" onClick={browse}>
              {t.allProjects} {browseKey && <kbd>{browseKey}</kbd>}
            </button>
          )}
          <button className="primary" disabled={!create} onClick={create}>
            <Plus size={16} />
            {t.newProject} {createKey && <kbd>{createKey}</kbd>}
          </button>
        </div>
      </div>
    </section>
  );
}
