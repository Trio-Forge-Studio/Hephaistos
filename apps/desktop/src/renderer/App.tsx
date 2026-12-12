import { Tabs } from "@base-ui/react/tabs";
import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { NewProject, Project, ProjectId } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  ChartNoAxesColumn,
  Settings,
  ChevronDown,
  FolderClosed,
  PanelLeft,
  Plus,
  X,
  LoaderCircle,
  CircleCheck,
  CircleAlert,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ProjectMark } from "./ProjectMark.tsx";
import { createProjectAtom, projectsAtom } from "./atoms.ts";
import { closeTab, openTab, restoreTabs } from "./projectTabs.ts";
import { StarterBrick } from "./StarterBrick.tsx";

const workspaceModuleAtom = Atom.make(Effect.promise(() => import("./Workspace.tsx"))).pipe(
  Atom.keepAlive,
);
const Dialogs = lazy(() =>
  import("./Dialogs.tsx").then(({ ProjectDialogs }) => ({ default: ProjectDialogs })),
);

const Preferences = lazy(() =>
  import("./Preferences.tsx").then((m) => ({ default: m.Preferences })),
);
const storageKey = "project-tabs";
type DialogName = "projects" | "new" | "settings" | "usage" | "projectSettings";
type Creation =
  | { status: "preparing"; name: string }
  | { status: "failed"; input: NewProject; message: string }
  | { status: "ready"; project: Project };

export function App() {
  const projects = useAtomValue(projectsAtom);
  const refresh = useAtomRefresh(projectsAtom);
  if (AsyncResult.isSuccess(projects)) {
    return <ProjectShell projects={projects.value} refresh={refresh} />;
  }
  if (AsyncResult.isInitial(projects)) return null;
  return (
    <main className="grid h-full place-content-center gap-3 text-center text-sm text-muted">
      <p role="alert">Could not read projects.</p>
      <button className="secondary" onClick={refresh}>
        Try again
      </button>
    </main>
  );
}

function ProjectShell({
  projects,
  refresh,
}: {
  readonly projects: readonly Project[];
  readonly refresh: () => void;
}) {
  const [tabs, setTabs] = useState(() => restoreTabs(projects, localStorage.getItem(storageKey)));
  const [dialog, setDialog] = useState<DialogName>();
  const [creation, setCreation] = useState<Creation>();
  const create = useAtomSet(createProjectAtom, { mode: "promiseExit" });
  const newProject = creation?.status === "preparing" ? undefined : () => setDialog("new");
  const autoOpen = useRef(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const deferredDialog = useDeferredValue(dialog);
  const picker = useRef<HTMLButtonElement>(null);
  const selectedTab = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const initialTabs = useRef(tabs);
  const byId = new Map(projects.map((game) => [game.id, game]));
  const current = tabs.active ? byId.get(tabs.active) : undefined;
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
        message:
          reason instanceof Error ? reason.message : "The server could not create the project.",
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
  }, [tabs, hasCurrent]);

  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      !event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    const key = event.key.toLowerCase();
    if (document.querySelector('[role="dialog"]')) {
      if (key === "w") event.preventDefault();
      return;
    }
    if (key === "w" && !event.shiftKey) {
      event.preventDefault();
      if (!dialog && tabs.active && !event.repeat) close(tabs.active);
      return;
    }
    if (dialog) return;
    if (key === "," && !event.shiftKey) {
      event.preventDefault();
      setDialog("settings");
    } else if (key === "u" && event.shiftKey) {
      event.preventDefault();
      setDialog("usage");
    } else if (key === "tab" && tabs.active) {
      event.preventDefault();
      const index = tabs.open.indexOf(tabs.active) + (event.shiftKey ? -1 : 1);
      const next = tabs.open.at(index % tabs.open.length);
      if (next) open(next);
    } else if (!event.shiftKey && (key === "p" || key === "n")) {
      event.preventDefault();
      if (key === "p") setDialog("projects");
      else newProject?.();
    }
  });
  useLayoutEffect(() => {
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  return (
    <Tabs.Root value={tabs.active} onValueChange={open} className="flex h-full flex-col text-sm">
      <header className="titlebar">
        <div className="brand" data-sidebar={!!current && sidebarOpen}>
          <svg
            viewBox="0 0 32 32"
            width="20"
            fill="currentColor"
            className={import.meta.env.DEV ? "text-[#3061d9]" : "text-brand"}
            aria-hidden
          >
            <path d="M1 10h11V7h19v7l-6 2c-5 2-5 6-1 8l4 2v3H8v-3l4-2c3-2 3-5 1-7C8 17 4 15 1 10Z" />
            <path d="m6 2 4 4-1 1-5-3zm9-2-2 5h-1V0z" />
          </svg>
          <span>Hephaistos</span>
          {current && (
            <button
              className="icon ml-auto"
              title="Toggle sidebar"
              aria-label="Toggle sidebar"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen(!sidebarOpen)}
            >
              <PanelLeft size={16} />
            </button>
          )}
        </div>
        <button
          ref={picker}
          className="toolbar"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+P"
          title="Switch project (Ctrl+P)"
          onClick={() => setDialog("projects")}
        >
          <FolderClosed size={16} />{" "}
          <span className={current ? "sr-only" : undefined}>Projects</span>{" "}
          <ChevronDown size={13} />
        </button>
        {tabs.open.length > 0 && (
          <Tabs.List
            ref={strip}
            activateOnFocus
            aria-label="Open projects"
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
              return (
                <div
                  key={id}
                  role="presentation"
                  className="group relative flex max-w-48 min-w-32 shrink-0 items-center"
                  onAuxClick={(event) => {
                    if (event.button === 1) close(id);
                  }}
                >
                  <Tabs.Tab
                    ref={active ? selectedTab : null}
                    value={id}
                    className="project-tab"
                    title={project.folder}
                    aria-keyshortcuts="Delete Control+W"
                    onKeyDown={(event) => {
                      if (event.key === "Delete") close(id);
                    }}
                  >
                    <ProjectMark project={project} active={active} />
                    <span className="truncate">{project.name}</span>
                  </Tabs.Tab>
                  <button
                    tabIndex={-1}
                    aria-label={`Close ${project.name}`}
                    title={active ? "Close project (Ctrl+W)" : "Close project"}
                    className="icon absolute right-1.5 size-6"
                    onClick={() => close(id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              );
            })}
          </Tabs.List>
        )}
        <button
          className="toolbar"
          aria-label="New project"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+N"
          title="New project (Ctrl+N)"
          disabled={!newProject}
          onClick={newProject}
        >
          <Plus size={17} /> {!current && <span>New project</span>}
        </button>
        {(!current || !sidebarOpen) && (
          <div className="ml-auto flex shrink-0 items-center gap-1 pl-3">
            <button
              className="icon"
              aria-label="Usage"
              title="Usage (Ctrl+Shift+U)"
              aria-keyshortcuts="Control+Shift+U"
              aria-haspopup="dialog"
              onClick={() => setDialog("usage")}
            >
              <ChartNoAxesColumn size={17} />
            </button>
            <button
              className="icon"
              aria-label="Settings"
              title="Settings (Ctrl+,)"
              aria-keyshortcuts="Control+,"
              aria-haspopup="dialog"
              onClick={() => setDialog("settings")}
            >
              <Settings size={16} />
            </button>
          </div>
        )}
      </header>
      {creation && (
        <div
          role={creation.status === "failed" ? "alert" : "status"}
          className="flex min-h-10 shrink-0 items-center gap-2 border-b border-line bg-panel px-4 py-1 text-[13px]"
        >
          {creation.status === "preparing" ? (
            <>
              <LoaderCircle size={15} className="shrink-0 text-ember motion-safe:animate-spin" />
              <span className="truncate">Preparing {creation.name}…</span>
            </>
          ) : (
            <>
              {creation.status === "ready" ? (
                <>
                  <CircleCheck size={15} className="shrink-0 text-ember" />
                  <span className="truncate">{creation.project.name} is ready</span>
                  <button className="toolbar text-ember" onClick={() => open(creation.project.id)}>
                    Open
                  </button>
                </>
              ) : (
                <>
                  <CircleAlert size={15} className="shrink-0 text-danger" />
                  <span className="max-h-20 overflow-y-auto wrap-anywhere">
                    Could not create {creation.input.name}. {creation.message}
                  </span>
                  <button className="toolbar text-ember" onClick={newProject}>
                    Edit and retry
                  </button>
                </>
              )}
              <button
                className="icon ml-auto"
                aria-label="Dismiss"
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
              sidebarOpen={sidebarOpen}
              onUsage={() => setDialog("usage")}
              onSettings={() => setDialog("settings")}
              onProjects={() => setDialog("projectSettings")}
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
            Opening project…
          </p>
        )}
      </main>
      <Suspense fallback={null}>
        {dialog &&
          dialog === deferredDialog &&
          (dialog === "usage" || dialog === "settings" || dialog === "projectSettings" ? (
            <Preferences
              projects={projects}
              active={current?.id}
              initial={dialog}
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
  const result = useAtomValue(workspaceModuleAtom);
  if (AsyncResult.isSuccess(result)) return <result.value.Workspace {...props} />;
  return AsyncResult.isFailure(result) ? (
    <p className="p-5 text-muted" role="alert">
      Could not load the workspace. Restart Hephaistos to try again.
    </p>
  ) : (
    <p className="p-5 text-muted" role="status">
      Opening workspace…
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
  return (
    <section className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-8 text-center">
      <div className="my-auto flex w-full max-w-lg flex-col items-center pb-10 [@media(max-height:640px)]:pb-0">
        <StarterBrick />
        <h1 className="mb-2 text-[28px] leading-tight font-semibold tracking-tight">
          {projects.length ? "Open a project" : "Create your first game"}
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
          <p className="mb-6 text-[15px] text-muted">
            Start a Roblox project with TypeScript, Rojo and Git.
          </p>
        )}
        <div className="flex gap-2">
          {projects.length > 0 && (
            <button className="secondary" onClick={browse}>
              All projects <kbd>Ctrl P</kbd>
            </button>
          )}
          <button className="primary" disabled={!create} onClick={create}>
            <Plus size={16} />
            New project <kbd>Ctrl N</kbd>
          </button>
        </div>
      </div>
    </section>
  );
}
