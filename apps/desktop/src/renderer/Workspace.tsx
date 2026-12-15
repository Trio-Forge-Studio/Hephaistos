import { Popover } from "@base-ui/react/popover";
import { Mosaic } from "./Mosaic.tsx";
import { panelIds } from "./mosaic.ts";
import { ThreadHistory } from "./ThreadHistory.tsx";
import { workspaceSaveFailed } from "./workspaceStorage.ts";
import { ProjectAssets } from "./assets/ProjectAssets.tsx";
import { ProjectMap } from "./assets/ProjectMap.tsx";
import { MyGame } from "./assets/MyGame.tsx";
import {
  RegistryContext,
  useAtom,
  useAtomRefresh,
  useAtomSet,
  useAtomValue,
} from "@effect/atom-react";
import type {
  Project,
  ProjectId,
  TurnInput,
  Conversation,
  Thread,
  ThreadId,
  Provider,
  TurnOptions,
} from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useContext, useLayoutEffect, useRef, useState } from "react";

import {
  changesAtom,
  studioAtom,
  conversationAtom,
  startThreadAtom,
  interruptAtom,
  pauseThreadAtom,
  resumeThreadAtom,
  respondAtom,
  sendMessageAtom,
  threadActivityAtom,
  threadsAtom,
} from "./atoms.ts";
import {
  initialPanels,
  projectPanels,
  openPanel,
  hidePanel,
  isDraft,
  type DraftId,
  projectView,
  draftMessage,
  draftSetup,
  turnSettings,
  type DraftKey,
} from "./drafts.ts";
import { usageLabel } from "./threadUsage.ts";
import { Hint, Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { availableTextModel, threadModel } from "./modelPreferences.ts";
import { useModelCatalog } from "./useModelCatalog.ts";
import { projectModel } from "@hephaistos/contracts";
import {
  ArrowUp,
  Columns2,
  Rows2,
  GripVertical,
  Maximize,
  Minimize,
  Ellipsis,
  Wrench,
  CirclePause,
  CircleCheck,
  GitBranch,
  LoaderCircle,
  Mic,
  MicOff,
  Pause,
  FileDiff,
  RefreshCw,
  ShieldQuestionMark,
  Square,
  SquarePen,
  TriangleAlert,
  X,
} from "lucide-react";
import { Modal } from "./Dialogs.tsx";
import { Diff } from "./Diff.tsx";
import { PromptEditor } from "./PromptEditor.tsx";
import { dictationAtom, dictationControlAtom, voiceSettingsAtom } from "./speech/dictation.ts";
import { usePreferences, useProviderNames, ids } from "./providers.ts";
import { Timeline } from "./Timeline.tsx";
import { ThreadTools } from "./ThreadTools.tsx";

import { branchLabel } from "./threadRows.ts";
import "./workspace.css";

function describe(cause: Cause.Cause<unknown>) {
  const reason = Cause.squash(cause);
  return reason instanceof Error ? reason.message : "The server did not answer.";
}

export function Workspace({
  project,
  onProjects,
}: {
  readonly project: Project;
  readonly onProjects: () => void;
}) {
  const list = threadsAtom(project.id);
  const threads = useAtomValue(list);
  const refresh = useAtomRefresh(list);
  const [panels, setPanels] = useAtom(projectPanels(project.id));
  const saveFailed = useAtomValue(workspaceSaveFailed);
  const [view, setView] = useAtom(projectView(project.id));
  const workspace = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!panels && AsyncResult.isSuccess(threads))
      setPanels(initialPanels(project.id, threads.value));
  }, [panels, threads, project.id, setPanels]);

  function open(id: DraftKey, axis?: "x" | "y") {
    setView("agents");
    setPanels((state) => state && openPanel(state, id, axis));
    window.requestAnimationFrame(() => {
      const field = workspace.current?.querySelector<HTMLElement>(
        '.mosaic-panel[data-active="true"] .thread-composer [role="textbox"]',
      );
      field?.focus();
    });
  }
  function createThread(axis?: "x" | "y") {
    open(`draft:${project.id}:${crypto.randomUUID()}`, axis);
  }

  const available = AsyncResult.isSuccess(threads) ? threads.value : [];
  const find = (id: string) => available.find((thread) => thread.id === id);
  const select = (thread: Thread) => open(thread.id);
  const toolbar = (
    <ProjectAssets
      project={project}
      threads={available}
      activeThread={panels && find(panels.active)?.id}
      view={view}
      onView={setView}
      onCreateThread={() => createThread()}
      onThread={(id) => open(id)}
      agentTools={
        panels && (
          <ThreadHistory
            project={project}
            threads={available}
            current={find(panels.active)}
            onSelect={select}
            onProjects={onProjects}
            drafts={panels.hiddenDrafts.map((id) => (
              <HiddenDraft key={id} id={id} onOpen={() => open(id)} />
            ))}
          />
        )
      }
    />
  );
  if (view === "assets") return toolbar;
  if (view === "game" || view === "map")
    return (
      <>
        {toolbar}
        {view === "map" ? <ProjectMap project={project} /> : <MyGame project={project} />}
      </>
    );
  if (AsyncResult.isFailure(threads))
    return (
      <>
        {toolbar}
        <div className="flex items-center gap-3 p-5">
          <p className="text-danger" role="alert">
            {describe(threads.cause)}
          </p>
          <button className="secondary" onClick={refresh}>
            Retry
          </button>
        </div>
      </>
    );
  if (!panels || !AsyncResult.isSuccess(threads))
    return (
      <>
        {toolbar}
        <p className="p-5 text-muted">Loading threads…</p>
      </>
    );

  const openIds = panelIds(panels.layout);
  function focus(id: string) {
    setPanels((state) => state && { ...state, active: id, focused: !state.focused });
  }
  return (
    <>
      {toolbar}
      {saveFailed && (
        <p role="alert" className="px-4 py-2 text-warning">
          Could not save all layout and draft changes on this device. Copy unsent messages before
          closing the app.
        </p>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" ref={workspace}>
        {panels.focused && (
          <nav className="focus-tabs" aria-label="Open threads">
            {openIds.map((id) => (
              <button
                key={id}
                aria-current={id === panels.active}
                onClick={() => setPanels((state) => state && { ...state, active: id })}
              >
                <PanelActivity thread={find(id)} />
                <span className="truncate">{find(id)?.title ?? "New thread"}</span>
              </button>
            ))}
          </nav>
        )}
        <Mosaic
          layout={panels.layout}
          active={panels.active}
          focused={panels.focused}
          onLayout={(layout) => setPanels((state) => state && { ...state, layout })}
          onActivate={(id) =>
            setPanels((state) => (state && state.active !== id ? { ...state, active: id } : state))
          }
          onFocus={focus}
          renderPanel={(id) => {
            const controls: PanelControls = {
              focused: panels.focused,
              onFocus: () => focus(id),
              onSplit: createThread,
              onHide:
                openIds.length > 1
                  ? (keep) => setPanels((state) => state && hidePanel(state, id, keep))
                  : undefined,
            };
            if (isDraft(id)) return <NewThread project={project} id={id} controls={controls} />;
            const thread = find(id);
            if (!thread)
              return (
                <p role="status" className="p-5 text-muted">
                  Opening thread…
                </p>
              );
            return (
              <Chat
                thread={thread}
                controls={controls}
                parent={available.find((t) => t.id === thread.parentThreadId)}
                onSelect={select}
              />
            );
          }}
        />
      </div>
    </>
  );
}

function HiddenDraft({ id, onOpen }: { id: DraftId; onOpen: () => void }) {
  const text = useAtomValue(draftMessage(id));
  return (
    <button onClick={onOpen}>
      <SquarePen size={14} />
      <span className="truncate">Draft · {text}</span>
    </button>
  );
}

type PanelControls = {
  focused: boolean;
  onFocus: () => void;
  onSplit: (axis: "x" | "y") => void;
  onHide: ((keep: boolean) => void) | undefined;
};

type MenuAnchor = "trigger" | { x: number; y: number };

function PanelHead({
  children,
  controls,
  draft,
  busy,
}: {
  children: ReactNode;
  controls: PanelControls;
  draft?: DraftId;
  busy: boolean;
}) {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const point = anchor && anchor !== "trigger" ? anchor : null;
  const label = controls.focused ? "Restore panels" : "Focus thread";
  const registry = useContext(RegistryContext);
  return (
    <div
      className="thread-head"
      onContextMenu={(event) => {
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        setAnchor({ x: event.clientX, y: event.clientY });
      }}
    >
      <GripVertical size={15} />
      {children}
      <div className="flex shrink-0 items-center">
        <Hint label={label}>
          <button className="icon" aria-label={label} onClick={controls.onFocus}>
            {controls.focused ? <Minimize size={15} /> : <Maximize size={15} />}
          </button>
        </Hint>
        <Popover.Root
          open={anchor !== null}
          onOpenChange={(open) => setAnchor(open ? "trigger" : null)}
        >
          <Hint label="Panel actions">
            <Popover.Trigger className="icon" aria-label="Panel actions">
              <Ellipsis size={16} />
            </Popover.Trigger>
          </Hint>
          <Popover.Portal>
            <Popover.Positioner
              anchor={
                point ? { getBoundingClientRect: () => new DOMRect(point.x, point.y) } : undefined
              }
              align={point ? "start" : "end"}
              sideOffset={point ? 0 : 4}
              className="z-50"
            >
              <Popover.Popup
                className="panel-actions dropdown-glass"
                aria-label="Panel actions"
                finalFocus={false}
              >
                <Popover.Close onClick={() => controls.onSplit("x")}>
                  <Columns2 size={15} />
                  Split right
                </Popover.Close>
                <Popover.Close onClick={() => controls.onSplit("y")}>
                  <Rows2 size={15} />
                  Split below
                </Popover.Close>
                {controls.onHide && (
                  <Popover.Close
                    disabled={busy}
                    onClick={() => {
                      const keep = !!draft && !!registry.get(draftMessage(draft));
                      if (draft && !keep) registry.set(draftSetup(draft), undefined);
                      controls.onHide?.(keep);
                    }}
                  >
                    <X size={15} />
                    Hide panel
                  </Popover.Close>
                )}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </div>
  );
}

function PanelActivity({ thread }: { thread: Thread | undefined }) {
  const activity = useAtomValue(threadActivityAtom, (result) =>
    thread && AsyncResult.isSuccess(result) ? result.value.threads[thread.id] : undefined,
  );
  if (thread?.paused)
    return (
      <span className="panel-status" title="Paused">
        <Pause size={14} />
        <span>Paused</span>
      </span>
    );
  if (activity === "waiting")
    return (
      <span className="panel-status text-warning" title="Approval">
        <CirclePause size={14} />
        <span>Approval</span>
      </span>
    );
  if (activity === "working")
    return (
      <span className="panel-status text-ember" title="Working">
        <LoaderCircle size={14} className="motion-safe:animate-spin" />
        <span>Working</span>
      </span>
    );
  if (activity === "done")
    return (
      <span className="panel-status text-success" title="Done">
        <CircleCheck size={14} />
        <span>Done</span>
      </span>
    );
  return null;
}

function NewThread({
  project,
  id,
  controls,
}: {
  readonly project: Project;
  readonly id: DraftId;
  readonly controls: PanelControls;
}) {
  const [setup = { provider: "claude" }, setSetup] = useAtom(draftSetup(id));
  const [request, start] = useAtom(startThreadAtom(id));
  const prefs = usePreferences();
  const fallback = ids.find((candidate) => prefs[candidate].enabled);
  const choice = projectModel(project);
  const preferred = choice && !setup.settings ? choice.provider : setup.provider;
  const provider = prefs[preferred].enabled ? preferred : (fallback ?? preferred);
  const busy = request.waiting;
  return (
    <section className="thread-chat" aria-label="New thread">
      <PanelHead controls={controls} draft={id} busy={busy}>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">New thread</h2>
      </PanelHead>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <h1 className="my-auto flex flex-wrap items-baseline justify-center gap-x-1.5 text-center text-2xl tracking-tight">
          <span>What should we build in</span>
          <span className="flex min-w-0 max-w-full">
            <span className="truncate font-semibold" title={project.name}>
              {project.name}
            </span>
            ?
          </span>
        </h1>
        <div className="thread-dock">
          <div className="space-y-3">
            <Composer
              projectId={project.id}
              draftKey={id}
              provider={provider}
              defaults={provider === choice?.provider ? choice : undefined}
              settings={provider === setup.provider ? (setup.settings ?? {}) : {}}
              configure={(settings) => setSetup({ provider, settings })}
              onProviderChange={(next, settings) => setSetup({ provider: next, settings })}
              pending={busy}
              onSend={(message) =>
                start({
                  ...message,
                  projectId: project.id,
                  provider,
                  textModel: availableTextModel(prefs),
                })
              }
            />
            {AsyncResult.isFailure(request) && !request.waiting && (
              <p role="alert" className="px-3 text-danger wrap-anywhere">
                {describe(request.cause)}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function ThreadUsage({ threadId }: { threadId: ThreadId }) {
  const usage = useAtomValue(conversationAtom(threadId), (result) =>
    AsyncResult.isSuccess(result) ? result.value.usage : undefined,
  );
  if (!usage) return null;
  const turns = (n: number) => n + (n === 1 ? " turn" : " turns");
  return (
    <Tooltip>
      <TooltipTrigger
        delay={150}
        className="shrink-0 tabular-nums hover:text-ink"
        aria-label="Thread usage"
      >
        {usageLabel(usage, usage.tokenTurns > 0)}
      </TooltipTrigger>
      <TooltipContent>
        <div className="font-medium">Thread usage</div>
        {usage.tokenTurns > 0 && (
          <>
            <div className="text-muted">Tokens reported for {turns(usage.tokenTurns)}</div>
            <dl className="my-1 grid grid-cols-2 gap-x-5 tabular-nums">
              <dt>Fresh input</dt>
              <dd className="text-right">{usage.input.toLocaleString()}</dd>
              <dt>Cache read</dt>
              <dd className="text-right">{usage.cached.toLocaleString()}</dd>
              <dt>Cache write</dt>
              <dd className="text-right">{usage.written.toLocaleString()}</dd>
              <dt>Output</dt>
              <dd className="text-right">{usage.output.toLocaleString()}</dd>
            </dl>
          </>
        )}
        <div className="text-muted">
          {usage.usd === undefined
            ? "Provider did not report a cost."
            : "Cost reported for " + turns(usage.costTurns) + " · $" + usage.usd.toFixed(4)}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function Changes({ thread, dismiss }: { thread: Thread; dismiss: () => void }) {
  const changes = useAtomValue(changesAtom(thread.id));
  const refresh = useAtomRefresh(changesAtom(thread.id));
  return (
    <Modal open wide dismiss={dismiss} title="Thread changes" icon={<FileDiff size={17} />}>
      <div className="flex items-center justify-between gap-2 px-5 py-3 text-xs text-muted">
        <span className="truncate">
          {thread.title} · since {thread.baseCommit.slice(0, 8)}
        </span>
        <button className="icon" aria-label="Refresh changes" onClick={refresh}>
          <RefreshCw size={14} />
        </button>
      </div>
      <div className="max-h-[55vh] overflow-auto border-t border-line bg-canvas p-4 font-mono text-xs leading-5">
        {AsyncResult.isSuccess(changes) ? (
          changes.value ? (
            <Diff text={changes.value} />
          ) : (
            "No changes yet."
          )
        ) : AsyncResult.isFailure(changes) ? (
          describe(changes.cause)
        ) : (
          "Reading changes…"
        )}
      </div>
    </Modal>
  );
}

function DictationButton({ draftKey, disabled }: { draftKey: DraftKey; disabled: boolean }) {
  const dictation = useAtomValue(dictationControlAtom);
  const phase = useAtomValue(dictationAtom, (view) =>
    view.phase !== "idle" && view.target === draftKey ? view.phase : "idle",
  );
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = button.current;
    if (phase !== "recording" || !element) return undefined;
    let frame = requestAnimationFrame(function meter() {
      element.style.setProperty("--level", String(dictation.level()));
      frame = requestAnimationFrame(meter);
    });
    return () => {
      cancelAnimationFrame(frame);
      element.style.removeProperty("--level");
    };
  }, [phase, dictation]);
  const active = phase !== "idle";
  return (
    <Hint side="top" label={active ? "Stop dictation" : "Dictate (hold Right Alt)"}>
      <button
        ref={button}
        type="button"
        className="thread-mic"
        data-phase={phase}
        aria-label="Dictate"
        aria-pressed={active}
        disabled={disabled && !active}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => dictation.toggle(draftKey)}
      >
        {phase === "finishing" ? (
          <LoaderCircle size={17} className="motion-safe:animate-spin" />
        ) : (
          <Mic size={17} />
        )}
      </button>
    </Hint>
  );
}

function DictationFailure({ draftKey }: { draftKey: DraftKey }) {
  const dictation = useAtomValue(dictationControlAtom);
  const failure = useAtomValue(dictationAtom, (view) =>
    view.phase === "idle" && view.failure?.target === draftKey ? view.failure : null,
  );
  const openVoiceSettings = useAtomSet(voiceSettingsAtom);
  if (!failure) return null;
  return (
    <div role="alert" className="surface-glass flex items-center gap-2 text-sm text-danger">
      <MicOff size={15} className="shrink-0" />
      <span className="min-w-0 flex-1 wrap-anywhere">{failure.message}</span>
      {(failure.reason === "model" || failure.reason === "cleanup") && (
        <button type="button" className="secondary" onClick={() => openVoiceSettings(true)}>
          Voice settings
        </button>
      )}
      <button
        type="button"
        className="icon"
        aria-label="Dismiss dictation error"
        onClick={() => dictation.dismiss()}
      >
        <X size={14} />
      </button>
    </div>
  );
}

function Composer({
  projectId,
  draftKey,
  provider,
  defaults,
  settings,
  configure,
  pending,
  paused = false,
  suggestion,
  delegated = false,
  onProviderChange,
  onSend,
  onStop,
}: {
  onProviderChange?: ((provider: Provider, settings: TurnOptions) => void) | undefined;
  projectId: ProjectId;
  draftKey: DraftKey;
  provider: Provider;
  defaults: TurnOptions | undefined;
  settings: TurnOptions;
  configure: (options: TurnOptions) => void;
  pending: boolean;
  paused?: boolean;
  suggestion?: Conversation["suggestion"];
  delegated?: boolean;
  onSend: (input: TurnInput) => void;
  onStop?: (() => void) | undefined;
}) {
  const prefs = usePreferences();
  const names = useProviderNames();
  const pref = prefs[provider];
  const name = names[provider];
  const running = !!onStop;
  const mode = settings.mode ?? "ask";
  const hasDraft = useAtomValue(draftMessage(draftKey), (value) => !!value?.trim());
  const registry = useContext(RegistryContext);
  const dictation = useAtomValue(dictationControlAtom);
  const catalogs = {
    claude: useModelCatalog("claude", provider === "claude" || !!onProviderChange),
    codex: useModelCatalog("codex", provider === "codex" || !!onProviderChange),
  };
  const options = catalogs[provider].models;
  const { model, effort } = threadModel(options, pref, defaults, settings);
  const selected = options.find((m) => m.id === model);
  const unavailable = !!settings.model && !selected;
  const fast = !!selected?.fast && !!settings.fast;

  const providers = onProviderChange ? ids.filter((id) => prefs[id].enabled) : [provider];
  const composer = useRef<HTMLDivElement>(null);
  const idle = pref.enabled && !unavailable && !pending && !running && !paused;
  const suggest = prefs.suggestNextPrompt && !delegated;
  const canSend = idle && hasDraft;
  return (
    <form
      className="flex flex-col gap-3"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        if (dictation.submit(draftKey, () => form.requestSubmit())) return;
        const prompt = registry.get(draftMessage(draftKey));
        if (idle && prompt?.trim())
          onSend({
            prompt,
            ...(suggest && { suggestNextPrompt: true }),
            mode,
            fast,
            ...(effort && { effort }),
            ...(model ? { model } : {}),
          });
      }}
    >
      {pref.enabled && unavailable && (
        <p role="status" className="surface-glass text-xs text-warning">
          The saved model is unavailable. Choose a different model or enable it in Settings.
        </p>
      )}
      <DictationFailure draftKey={draftKey} />
      <div ref={composer} className="thread-composer composer-glass grid min-w-0 gap-2">
        <PromptEditor
          suggestion={idle && suggest ? suggestion : undefined}
          projectId={projectId}
          draftKey={draftKey}
          name={name}
          pending={pending}
        />
        <div className="composer-controls flex items-center gap-1">
          {pref.enabled ? (
            <ModelPicker
              anchor={composer}
              label={onProviderChange ? "Provider and model" : name + " model"}
              disabled={running || pending}
              providers={providers}
              catalogs={catalogs}
              selected={selected}
              provider={provider}
              settings={{ mode, model, fast, ...(effort && { effort }) }}
              configure={(id, next) => {
                if (id === provider) configure(next);
                else onProviderChange?.(id, next);
              }}
            />
          ) : (
            <span className="text-xs text-muted">Enable {name} in Settings to send a message.</span>
          )}

          <DictationButton draftKey={draftKey} disabled={pending} />
          {onStop ? (
            <button
              type="button"
              className="thread-send stop"
              title="Stop"
              aria-label="Stop"
              disabled={pending}
              onClick={onStop}
            >
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              className="thread-send"
              aria-label="Send"
              aria-keyshortcuts="Enter"
              title={paused ? "Resume the thread to send" : "Send (Enter)"}
              disabled={!canSend}
            >
              <ArrowUp size={19} strokeWidth={2.25} />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

function Chat({
  thread,
  controls,
  parent,
  onSelect,
}: {
  readonly thread: Thread;
  readonly controls: PanelControls;
  readonly parent: Thread | undefined;
  readonly onSelect: (thread: Thread) => void;
}) {
  const threadId = thread.id;
  const name = useProviderNames()[thread.provider];
  const [configured, configure] = useAtom(turnSettings(thread.id));
  const settings: TurnOptions = configured ?? thread.initialOptions ?? {};
  const mode = settings.mode ?? "ask";
  const [showChanges, setShowChanges] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const source = conversationAtom(threadId);
  const state = useAtomValue(source, (result) =>
    AsyncResult.isSuccess(result) ? undefined : result,
  );
  const running = useAtomValue(
    source,
    (result) => AsyncResult.isSuccess(result) && result.value.running,
  );
  const suggestion = useAtomValue(source, (result) =>
    AsyncResult.isSuccess(result) ? result.value.suggestion : undefined,
  );
  const permission = useAtomValue(source, (result) =>
    AsyncResult.isSuccess(result) ? result.value.permission : null,
  );

  const send = useAtomSet(sendMessageAtom(threadId), { mode: "promiseExit" });
  const respond = useAtomSet(respondAtom(threadId), { mode: "promiseExit" });
  const stop = useAtomSet(interruptAtom(threadId), { mode: "promiseExit" });
  const [pauseRequest, pause] = useAtom(pauseThreadAtom(threadId));
  const pauseFailed = AsyncResult.isFailure(pauseRequest) && !pauseRequest.waiting;
  const resume = useAtomSet(resumeThreadAtom(threadId), { mode: "promiseExit" });
  const frozen = useAtomValue(
    studioAtom,
    (result) =>
      AsyncResult.isSuccess(result) &&
      result.value.sessions.some(
        (session) => session.threadId === threadId && session.phase === "unresponsive",
      ),
  );
  const draft = draftMessage(threadId);
  const setDraft = useAtomSet(draft);
  const [error, setError] = useState("");
  const [sending, setPending] = useState(false);
  const pending = sending || pauseRequest.waiting;
  const pinned = useRef(true);
  const handle = async (action: Promise<Exit.Exit<void, unknown>>) => {
    setPending(true);
    setError("");
    const result = await action;
    setPending(false);
    if (Exit.isFailure(result)) setError(describe(result.cause));
    return Exit.isSuccess(result);
  };
  return (
    <section className="thread-chat" aria-label="Conversation">
      <PanelHead controls={controls} busy={pending}>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold tracking-tight" title={thread.title}>
            {thread.title}
          </h2>
          <div className="thread-meta flex items-center gap-3 text-xs text-muted">
            {parent && (
              <button
                type="button"
                className="max-w-64 truncate hover:text-ink hover:underline"
                title={"Open parent thread · " + parent.title}
                onClick={() => onSelect(parent)}
              >
                Subagent of {parent.title}
              </button>
            )}
            <div className="thread-branch min-w-0" title={thread.branch + "\n" + thread.folder}>
              <GitBranch size={13} />
              <span className="truncate">{branchLabel(thread)}</span>
            </div>
            <ThreadUsage threadId={threadId} />
          </div>
        </div>
        <PanelActivity thread={thread} />
        <div
          className="thread-toolbox"
          data-open={toolsOpen}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setToolsOpen(false);
          }}
          onKeyDown={(event) => {
            if (toolsOpen && event.key === "Escape") {
              event.stopPropagation();
              setToolsOpen(false);
            }
          }}
        >
          <Hint label="Thread tools">
            <button
              className="icon thread-tools-trigger"
              aria-label="Thread tools"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen(!toolsOpen)}
            >
              <Wrench size={15} />
            </button>
          </Hint>
          <div className="thread-tool-row" onClick={() => setToolsOpen(false)}>
            <Hint label="Thread changes">
              <button
                className="icon"
                aria-label="Thread changes"
                onClick={() => setShowChanges(true)}
              >
                <FileDiff size={16} />
              </button>
            </Hint>
            <ThreadTools
              thread={thread}
              running={state ? undefined : running}
              pending={pending}
              cleanupFailed={pauseFailed}
              onPause={() => {
                setError("");
                pause(undefined);
              }}
              onResume={async () => {
                if (await handle(resume(undefined))) pause(Atom.Reset);
              }}
              onError={setError}
            />
          </div>
        </div>
        {showChanges && <Changes thread={thread} dismiss={() => setShowChanges(false)} />}
      </PanelHead>
      {state && AsyncResult.isFailure(state) ? (
        <p role="alert" className="flex-1 p-5 text-danger">
          {describe(state.cause)}
        </p>
      ) : state ? (
        <p className="flex-1 p-5 text-muted" role="status">
          Opening thread…
        </p>
      ) : (
        <Timeline
          threadId={threadId}
          projectId={thread.projectId}
          working={running && !permission && !thread.paused}
          pinnedRef={pinned}
          mode={mode}
        />
      )}
      <div className="thread-dock">
        {thread.paused ? (
          <p role="status" className="surface-glass flex items-center gap-2 text-sm text-muted">
            <Pause size={15} className="shrink-0" />
            {pauseFailed
              ? "Thread paused. Retry cleanup to release its resources."
              : "Thread paused. Resume to send a message or open Studio."}
          </p>
        ) : (
          frozen && (
            <p role="alert" className="surface-glass flex items-center gap-2 text-sm text-warning">
              <TriangleAlert size={15} className="shrink-0" />
              Studio is not responding. Choose Close Studio, then Open Studio to reconnect.
            </p>
          )
        )}
        {permission && !thread.paused && (
          <div className="thread-permission dropdown-glass">
            <h3 className="flex items-center gap-2 font-medium">
              <ShieldQuestionMark size={17} className="text-ember" />
              Allow {name} to use {permission.tool}?
            </h3>
            <pre>{permission.description}</pre>
            <div className="flex justify-end gap-2">
              {[false, true].map((allow) => (
                <button
                  key={String(allow)}
                  type="button"
                  className={allow ? "primary" : "secondary"}
                  disabled={pending}
                  onClick={() => void handle(respond({ requestId: permission.id, allow }))}
                >
                  {allow ? "Allow once" : "Deny"}
                </button>
              ))}
            </div>
          </div>
        )}
        {pauseFailed && (
          <p className="surface-glass text-danger" role="alert">
            {describe(pauseRequest.cause)}
          </p>
        )}
        {error && (
          <p className="surface-glass text-danger" role="alert">
            {error}
          </p>
        )}
        <Composer
          projectId={thread.projectId}
          draftKey={threadId}
          provider={thread.provider}
          defaults={thread.defaultModel ? { model: thread.defaultModel } : undefined}
          settings={settings}
          configure={configure}
          pending={pending || !!state}
          paused={!!thread.paused}
          delegated={!!thread.parentThreadId}
          suggestion={suggestion}
          onStop={running && !thread.paused ? () => void handle(stop(undefined)) : undefined}
          onSend={async (message) => {
            pinned.current = true;
            if (await handle(send(message)))
              setDraft((current) => (current === message.prompt ? undefined : current));
          }}
        />
      </div>
    </section>
  );
}
