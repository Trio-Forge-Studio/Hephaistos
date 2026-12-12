import { ProjectTools } from "./ProjectTools.tsx";
import { ProjectAssets } from "./assets/ProjectAssets.tsx";
import { MyGame } from "./assets/MyGame.tsx";
import { useAtom, useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  Project,
  TurnInput,
  Thread,
  ThreadId,
  StudioSession,
  Provider,
  ProviderInfo,
  TurnOptions,
} from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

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
  currentThread,
  projectView,
  draftMessage,
  selectedThread,
  draftSetup,
  turnSettings,
  type DraftKey,
} from "./drafts.ts";
import { threadUsage, usageLabel } from "./threadUsage.ts";
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { availableTextModel, visibleModels, threadModel } from "./modelPreferences.ts";
import { ProviderMark } from "./ProviderControls.tsx";
import {
  ArrowUp,
  ChartNoAxesColumn,
  CirclePause,
  CornerDownRight,
  GitBranch,
  LoaderCircle,
  Pause,
  FileDiff,
  RefreshCw,
  Search,
  Settings,
  ShieldQuestionMark,
  Square,
  SquarePen,
  TriangleAlert,
  X,
} from "lucide-react";
import { Modal } from "./Dialogs.tsx";
import { Diff } from "./Diff.tsx";
import { usePreferences, useProviderNames, ids, useProviderAtom } from "./providers.ts";
import { Timeline } from "./Timeline.tsx";
import { ThreadTools } from "./ThreadTools.tsx";

import { ProjectArtwork } from "./ProjectArtwork.tsx";
import { branchLabel, threadAge, threadDays } from "./threadRows.ts";
import "./workspace.css";

const noProfile = Atom.make(AsyncResult.initial<ProviderInfo>());
function describe(cause: Cause.Cause<unknown>) {
  const reason = Cause.squash(cause);
  return reason instanceof Error ? reason.message : "The server did not answer.";
}

export function Workspace({
  project,
  sidebarOpen,
  onSettings,
  onUsage,
  onProjects,
}: {
  readonly project: Project;
  readonly sidebarOpen: boolean;
  readonly onSettings: () => void;
  readonly onUsage: () => void;
  readonly onProjects: () => void;
}) {
  const list = threadsAtom(project.id);
  const threads = useAtomValue(list);
  const refresh = useAtomRefresh(list);
  const [selected, select] = useAtom(selectedThread(project.id));
  useLayoutEffect(() => {
    if (selected === undefined && AsyncResult.isSuccess(threads)) {
      const latest = threads.value.at(-1);
      if (latest) select(latest);
    }
  }, [selected, threads, select]);
  const [view, setView] = useAtom(projectView(project.id));
  const prompt = useRef<HTMLTextAreaElement>(null);
  const starting = useAtomValue(startThreadAtom(project.id), (request) => request.waiting);
  const drafted = useAtomValue(draftMessage(`draft:${project.id}`), (text) => !!text?.trim());
  function createThread() {
    setView("agents");
    select("draft");
    window.requestAnimationFrame(() => prompt.current?.focus());
  }
  const toolbar = (
    <ProjectAssets
      project={project}
      view={view}
      onView={setView}
      onCreateThread={createThread}
      onThread={(id) => {
        if (!AsyncResult.isSuccess(threads)) return;
        const thread = threads.value.find((item) => item.id === id);
        if (thread) {
          select(thread);
          setView("agents");
        }
      }}
    />
  );
  if (view === "assets") return toolbar;
  if (view === "game")
    return (
      <>
        {toolbar}
        <MyGame project={project} />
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
  if (!AsyncResult.isSuccess(threads))
    return (
      <>
        {toolbar}
        <p className="p-5 text-muted">Loading threads…</p>
      </>
    );
  const current = currentThread(threads.value, selected);
  return (
    <>
      {toolbar}
      <div className="flex min-h-0 flex-1">
        {sidebarOpen && (
          <nav className="thread-sidebar" aria-label="Threads">
            <ThreadList
              threads={threads.value}
              current={current}
              onSelect={select}
              onCreate={createThread}
              draftStatus={starting ? "starting" : drafted ? "unsent" : undefined}
            />
            <div className="shrink-0 px-2 py-1.5">
              <ProjectTools projectId={project.id} threads={threads.value} />
            </div>
            <ProjectArtwork projectId={project.id} onEdit={onProjects} />
            <div className="thread-utilities">
              <button
                onClick={onUsage}
                aria-label="Usage"
                aria-keyshortcuts="Control+Shift+U"
                aria-haspopup="dialog"
                title="Usage (Ctrl+Shift+U)"
              >
                <ChartNoAxesColumn size={15} /> Usage
              </button>
              <button
                onClick={onSettings}
                aria-label="Settings"
                aria-keyshortcuts="Control+,"
                aria-haspopup="dialog"
                title="Settings (Ctrl+,)"
              >
                <Settings size={15} /> Settings
              </button>
            </div>
          </nav>
        )}
        {current ? (
          <Chat
            key={current.id}
            thread={current}
            parent={threads.value.find((t) => t.id === current.parentThreadId)}
            onSelect={select}
          />
        ) : (
          <NewThread project={project} promptRef={prompt} />
        )}
      </div>
    </>
  );
}

function NewThread({
  project,
  promptRef,
}: {
  readonly project: Project;
  readonly promptRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [setup, setSetup] = useAtom(draftSetup(project.id));
  const [request, start] = useAtom(startThreadAtom(project.id));
  const prefs = usePreferences();
  const fallback = ids.find((id) => prefs[id].enabled);
  const provider = prefs[setup.provider].enabled ? setup.provider : (fallback ?? setup.provider);
  const busy = request.waiting;
  return (
    <section className="thread-chat overflow-y-auto" aria-label="New thread">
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
            draftKey={`draft:${project.id}`}
            promptRef={promptRef}
            provider={provider}
            defaultModel={provider === "claude" ? project.defaultModel : null}
            settings={provider === setup.provider ? (setup.settings ?? {}) : {}}
            configure={(settings) => setSetup({ provider, settings })}
            onProviderChange={(id, settings) => setSetup({ provider: id, settings })}
            pending={busy}
            onSend={(message) =>
              start({ ...message, provider, textModel: availableTextModel(prefs) })
            }
          />
          <div className="flex items-center gap-1 px-1 text-xs text-muted">
            <GitBranch size={14} />
            New Git worktree
          </div>
          {AsyncResult.isFailure(request) && !request.waiting ? (
            <p role="alert" className="px-3 text-danger wrap-anywhere">
              {describe(request.cause)}
            </p>
          ) : (
            busy && (
              <p role="status" className="flex items-center gap-2 px-1 text-xs text-muted">
                <LoaderCircle size={14} className="motion-safe:animate-spin" />
                Preparing worktree…
              </p>
            )
          )}
        </div>
      </div>
    </section>
  );
}

function ThreadUsage({ threadId }: { threadId: ThreadId }) {
  const result = useAtomValue(conversationAtom(threadId));
  if (!AsyncResult.isSuccess(result)) return null;
  const usage = threadUsage(result.value.messages, result.value.earlierUsage);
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

function ThreadIcon({ thread }: { readonly thread: Thread }) {
  const status = useAtomValue(threadActivityAtom, (state) =>
    AsyncResult.isSuccess(state) ? state.value.threads[thread.id] : undefined,
  );
  if (status === "waiting") return <CirclePause size={14} aria-label="Waiting for permission" />;
  if (status === "working")
    return <LoaderCircle size={14} className="motion-safe:animate-spin" aria-label="Working" />;
  return <ProviderMark id={thread.provider} size={14} />;
}

function StudioIndicator({ session }: { readonly session: StudioSession }) {
  if (session.phase === "unresponsive")
    return <TriangleAlert className="shrink-0" size={14} aria-label="Studio is not responding" />;
  if (session.phase === "starting")
    return (
      <LoaderCircle size={14} className="motion-safe:animate-spin" aria-label="Opening Studio" />
    );
  return <span className="studio-ready shrink-0" title="Studio active" />;
}

function ThreadList({
  threads,
  current,
  onSelect,
  onCreate,
  draftStatus,
}: {
  readonly threads: readonly Thread[];
  readonly current: Thread | undefined;
  readonly draftStatus: "starting" | "unsent" | undefined;
  readonly onSelect: (thread: Thread) => void;
  readonly onCreate: () => void;
}) {
  const host = useAtomValue(studioAtom);
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const days = threadDays(threads, query, now);
  const search = useRef<HTMLInputElement>(null);
  const closeSearch = () => {
    setQuery("");
    search.current?.focus();
  };
  return (
    <>
      <div className="thread-search">
        <Search size={15} />
        <input
          ref={search}
          aria-label="Search threads"
          placeholder="Find a thread"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") closeSearch();
          }}
        />
        {query && (
          <button aria-label="Clear search" onClick={closeSearch}>
            <X size={15} />
          </button>
        )}
      </div>
      <div className="thread-list">
        {current && draftStatus && !query && (
          <button onClick={onCreate}>
            {draftStatus === "unsent" ? (
              <SquarePen size={14} />
            ) : (
              <LoaderCircle size={14} className="motion-safe:animate-spin" />
            )}
            {draftStatus === "starting" ? "Preparing worktree…" : "Unsent draft"}
          </button>
        )}
        {Array.from(days, ([day, group]) => (
          <div key={day}>
            <h3>{day}</h3>
            {group.map((thread) => {
              const session =
                AsyncResult.isSuccess(host) &&
                host.value.sessions.find((entry) => entry.threadId === thread.id);
              return (
                <button
                  key={thread.id}
                  title={thread.title}
                  aria-current={thread === current}
                  onClick={() => onSelect(thread)}
                >
                  {thread.parentThreadId && (
                    <CornerDownRight className="shrink-0" size={13} aria-label="Subagent" />
                  )}
                  {thread.paused ? (
                    <Pause size={14} aria-label="Paused" />
                  ) : (
                    <ThreadIcon thread={thread} />
                  )}
                  <span className="truncate">{thread.title}</span>
                  {session && <StudioIndicator session={session} />}
                  <time
                    dateTime={thread.createdAt}
                    title={new Date(thread.createdAt).toLocaleString()}
                  >
                    {threadAge(thread.createdAt, now)}
                  </time>
                </button>
              );
            })}
          </div>
        ))}
        {!days.size && <p>{threads.length ? "No matching threads" : "No threads yet."}</p>}
      </div>
    </>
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

function Prompt({
  name,
  draftKey,
  pending,
  promptRef,
}: {
  name: string;
  readonly draftKey: DraftKey;
  readonly pending: boolean;
  readonly promptRef: RefObject<HTMLTextAreaElement | null> | undefined;
}) {
  const [draft, setDraft] = useAtom(draftMessage(draftKey));
  const chatRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = (promptRef ?? chatRef).current;
    if (!field || (!promptRef && document.activeElement !== document.body)) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, [promptRef]);
  return (
    <textarea
      ref={promptRef ?? chatRef}
      rows={1}
      name="prompt"
      aria-label={"Message " + name}
      value={draft ?? ""}
      readOnly={pending}
      onChange={(event) => setDraft(event.target.value || undefined)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }
      }}
      placeholder={promptRef ? "Describe what to build or change…" : "Message " + name + "…"}
    />
  );
}

function useModelCatalog(id: Provider, active: boolean) {
  const pref = usePreferences()[id];
  const source = useProviderAtom(id, false);
  const profile = useAtomValue(active && pref.enabled ? source : noProfile);
  const models = AsyncResult.isSuccess(profile) ? profile.value.models : [];
  const preference = models.length ? { ...pref, models } : pref;
  return { preference, models: visibleModels(preference) };
}

function Composer({
  draftKey,
  provider,
  defaultModel,
  settings,
  configure,
  pending,
  paused = false,
  onProviderChange,
  onSend,
  onStop,
  promptRef,
}: {
  onProviderChange?: ((provider: Provider, settings: TurnOptions) => void) | undefined;
  draftKey: DraftKey;
  provider: Provider;
  defaultModel: string | null;
  settings: TurnOptions;
  configure: (options: TurnOptions) => void;
  pending: boolean;
  paused?: boolean;
  onSend: (input: TurnInput) => void;
  onStop?: (() => void) | undefined;
  promptRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const prefs = usePreferences();
  const names = useProviderNames();
  const pref = prefs[provider];
  const name = names[provider];
  const running = !!onStop;
  const mode = settings.mode ?? "ask";
  const hasDraft = useAtomValue(draftMessage(draftKey), (value) => !!value?.trim());
  const catalogs = {
    claude: useModelCatalog("claude", provider === "claude" || !!onProviderChange),
    codex: useModelCatalog("codex", provider === "codex" || !!onProviderChange),
  };
  const options = catalogs[provider].models;
  const model = settings.model ?? threadModel(options, pref.preferred, defaultModel);
  const selected = options.find((m) => m.id === model);
  const unavailable = !!settings.model && !selected;
  const fast = !!selected?.fast && !!settings.fast;

  const providers = onProviderChange ? ids.filter((id) => prefs[id].enabled) : [provider];
  const composer = useRef<HTMLDivElement>(null);
  const canSend = pref.enabled && !unavailable && !pending && !running && !paused && hasDraft;
  return (
    <form
      className="flex flex-col gap-3"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSend) return;
        const prompt = new FormData(event.currentTarget).get("prompt");
        if (typeof prompt === "string" && prompt.trim())
          onSend({
            prompt,
            mode,
            fast,
            ...(settings.effort ? { effort: settings.effort } : {}),
            ...(model ? { model } : {}),
          });
      }}
    >
      {pref.enabled && unavailable && (
        <p role="status" className="text-xs text-warning">
          The saved model is unavailable. Choose a different model or enable it in Settings.
        </p>
      )}
      <div
        ref={composer}
        className="thread-composer grid min-w-0 gap-2 border bg-glass text-glass-ink backdrop-blur-md"
      >
        <Prompt draftKey={draftKey} name={name} pending={pending} promptRef={promptRef} />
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
              settings={{ ...settings, mode, model, fast }}
              configure={(id, next) => {
                if (id === provider) configure(next);
                else onProviderChange?.(id, next);
              }}
            />
          ) : (
            <span className="text-xs text-muted">Enable {name} in Settings to send a message.</span>
          )}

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
  parent,
  onSelect,
}: {
  readonly thread: Thread;
  readonly parent: Thread | undefined;
  readonly onSelect: (thread: Thread) => void;
}) {
  const threadId = thread.id;
  const name = useProviderNames()[thread.provider];
  const [configured, configure] = useAtom(turnSettings(thread.id));
  const settings: TurnOptions = configured ?? thread.initialOptions ?? {};
  const mode = settings.mode ?? "ask";
  const [showChanges, setShowChanges] = useState(false);
  const source = conversationAtom(threadId);
  const state = useAtomValue(source, (result) =>
    AsyncResult.isSuccess(result) ? undefined : result,
  );
  const running = useAtomValue(
    source,
    (result) => AsyncResult.isSuccess(result) && result.value.running,
  );
  const permission = useAtomValue(source, (result) =>
    AsyncResult.isSuccess(result) ? result.value.permission : null,
  );

  const send = useAtomSet(sendMessageAtom, { mode: "promiseExit" });
  const respond = useAtomSet(respondAtom, { mode: "promiseExit" });
  const stop = useAtomSet(interruptAtom, { mode: "promiseExit" });
  const [pauseRequest, pause] = useAtom(pauseThreadAtom(threadId));
  const pauseFailed = AsyncResult.isFailure(pauseRequest) && !pauseRequest.waiting;
  const resume = useAtomSet(resumeThreadAtom, { mode: "promiseExit" });
  const studio = useAtomValue(studioAtom);
  const host = AsyncResult.isSuccess(studio) ? studio.value : null;
  const frozen = host?.sessions.some(
    (session) => session.threadId === threadId && session.phase === "unresponsive",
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
      <div className="thread-head flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-1.5">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold tracking-tight" title={thread.title}>
            {thread.title}
          </h2>
          <div className="flex items-center gap-3 text-xs text-muted">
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
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            className="icon"
            title="Thread changes"
            aria-label="Thread changes"
            onClick={() => setShowChanges(true)}
          >
            <FileDiff size={16} />
          </button>
          <ThreadTools
            thread={thread}
            host={host}
            running={state ? undefined : running}
            pending={pending}
            cleanupFailed={pauseFailed}
            onPause={() => {
              setError("");
              pause(undefined);
            }}
            onResume={async () => {
              if (await handle(resume(threadId))) pause(Atom.Reset);
            }}
            onError={setError}
          />
        </div>
        {showChanges && <Changes thread={thread} dismiss={() => setShowChanges(false)} />}
      </div>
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
          provider={thread.provider}
          name={name}
          working={running && !permission && !thread.paused}
          pinnedRef={pinned}
          mode={mode}
        />
      )}
      <div className="thread-dock">
        {thread.paused ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted">
            <Pause size={15} className="shrink-0" />
            {pauseFailed
              ? "Thread paused. Retry cleanup to release its resources."
              : "Thread paused. Resume to send a message or open Studio."}
          </p>
        ) : (
          frozen && (
            <p role="alert" className="flex items-center gap-2 text-sm text-warning">
              <TriangleAlert size={15} className="shrink-0" />
              Studio is not responding. Choose Close Studio, then Open Studio to reconnect.
            </p>
          )
        )}
        {permission && !thread.paused && (
          <div className="thread-permission">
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
                  onClick={() =>
                    void handle(respond({ threadId, requestId: permission.id, allow }))
                  }
                >
                  {allow ? "Allow once" : "Deny"}
                </button>
              ))}
            </div>
          </div>
        )}
        {pauseFailed && (
          <p className="text-danger" role="alert">
            {describe(pauseRequest.cause)}
          </p>
        )}
        {error && (
          <p className="text-danger" role="alert">
            {error}
          </p>
        )}
        <Composer
          draftKey={threadId}
          provider={thread.provider}
          defaultModel={thread.defaultModel}
          settings={settings}
          configure={configure}
          pending={pending || !!state}
          paused={!!thread.paused}
          onStop={running && !thread.paused ? () => void handle(stop(threadId)) : undefined}
          onSend={async (message) => {
            pinned.current = true;
            if (await handle(send({ threadId, ...message })))
              setDraft((current) => (current === message.prompt ? undefined : current));
          }}
        />
      </div>
    </section>
  );
}
