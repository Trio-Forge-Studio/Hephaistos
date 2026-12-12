import { ProjectTools, modes, efforts } from "./ProjectTools.tsx";
import { useAtom, useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  Project,
  TurnInput,
  Thread,
  ThreadId,
  Provider,
  ProviderInfo,
  TurnOptions,
} from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  presetsAtom,
  changesAtom,
  studioAtom,
  conversationAtom,
  startThreadAtom,
  interruptAtom,
  respondAtom,
  sendMessageAtom,
  threadsAtom,
} from "./atoms.ts";
import {
  currentThread,
  draftMessage,
  selectedThread,
  draftSetup,
  turnSettings,
  type DraftKey,
} from "./drafts.ts";
import { threadUsage, usageLabel } from "./threadUsage.ts";
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip.tsx";
import { Select } from "./ui/select.tsx";
import { visibleModels, threadModel } from "./modelPreferences.ts";
import { ProviderMark } from "./ProviderControls.tsx";
import {
  ArrowUp,
  ChartNoAxesColumn,
  CirclePause,
  GitBranch,
  LoaderCircle,
  FileDiff,
  RefreshCw,
  Zap,
  Search,
  Settings,
  ShieldQuestionMark,
  Square,
  SquarePen,
  X,
} from "lucide-react";
import { Modal } from "./Dialogs.tsx";
import { usePreferences, useProviderNames, ids, useProviderAtom } from "./providers.ts";
import { Timeline } from "./Timeline.tsx";
import { ThreadTools } from "./ThreadTools.tsx";

import { ProjectArtwork } from "./ProjectArtwork.tsx";
import { threadAge, threadDays } from "./threadRows.ts";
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
  const prompt = useRef<HTMLTextAreaElement>(null);
  const starting = useAtomValue(startThreadAtom(project.id), (request) => request.waiting);
  const drafted = useAtomValue(draftMessage(`draft:${project.id}`), (text) => !!text?.trim());
  if (AsyncResult.isFailure(threads))
    return (
      <div className="flex items-center gap-3 p-5">
        <p className="text-danger" role="alert">
          {describe(threads.cause)}
        </p>
        <button className="secondary" onClick={refresh}>
          Retry
        </button>
      </div>
    );
  if (!AsyncResult.isSuccess(threads)) return <p className="p-5 text-muted">Loading threads…</p>;
  const current = currentThread(threads.value, selected);
  return (
    <div className="flex min-h-0 flex-1">
      {sidebarOpen && (
        <nav className="thread-sidebar" aria-label="Threads">
          <ThreadList
            threads={threads.value}
            current={current}
            onSelect={select}
            onCreate={() => {
              select("draft");
              prompt.current?.focus();
            }}
            draftStatus={starting ? "starting" : drafted ? "unsent" : undefined}
          />
          <div className="shrink-0 px-3 py-2">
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
        <Chat key={current.id} thread={current} />
      ) : (
        <NewThread project={project} promptRef={prompt} />
      )}
    </div>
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
  const setups = useAtomValue(presetsAtom(project.id));
  const presets = AsyncResult.isSuccess(setups)
    ? setups.value.presets.filter((p) => prefs[p.provider].enabled)
    : [];
  const presetName = setup.presetName ?? "";
  const preset = presets.find((p) => p.name === presetName);
  const provider =
    preset?.provider ??
    (prefs[setup.provider].enabled ? setup.provider : (fallback ?? setup.provider));
  const busy = request.waiting;
  const missingPreset = !!presetName && !preset;
  return (
    <section className="thread-chat overflow-y-auto" aria-label="New thread">
      <div className="thread-dock my-auto">
        <h1 className="mb-3 flex flex-wrap items-baseline justify-center gap-x-2 text-center text-3xl tracking-tight">
          <span>What should we build in</span>
          <span className="flex min-w-0 max-w-full">
            <span className="truncate font-semibold" title={project.name}>
              {project.name}
            </span>
            ?
          </span>
        </h1>
        <div className="space-y-3">
          <Composer
            draftKey={`draft:${project.id}`}
            promptRef={promptRef}
            provider={provider}
            defaultModel={provider === "claude" ? project.defaultModel : null}
            initial={preset?.prompt ?? ""}
            settings={
              provider === setup.provider ? (setup.settings ?? preset ?? {}) : (preset ?? {})
            }
            configure={(settings) => setSetup({ ...setup, provider, settings })}
            onProviderChange={
              preset ? undefined : (id, settings) => setSetup({ provider: id, settings })
            }
            pending={busy || missingPreset}
            onSend={(message) =>
              start({ ...message, provider, ...(preset ? { presetName: preset.name } : {}) })
            }
          >
            {(presets.length > 0 || missingPreset) && (
              <Select
                label="Thread preset"
                variant="ghost"
                disabled={busy}
                value={presetName}
                onValueChange={(name) => {
                  const picked = presets.find((p) => p.name === name);
                  setSetup(
                    picked ? { provider: picked.provider, presetName: picked.name } : { provider },
                  );
                }}
                items={[
                  { value: "", label: presetName ? "No preset" : "Preset" },
                  ...(missingPreset ? [{ value: presetName, label: presetName }] : []),
                  ...presets.map((p) => ({ value: p.name, label: p.name })),
                ]}
              />
            )}
          </Composer>
          <div className="flex flex-wrap items-center gap-x-3 px-1 text-xs text-muted">
            <div className="flex items-center gap-1">
              <GitBranch size={14} />
              New Git worktree
            </div>
            {preset && preset.skills.length > 0 && (
              <span title={preset.skills.join(", ")}>
                {preset.skills.length} {preset.skills.length === 1 ? "skill" : "skills"}
              </span>
            )}
          </div>
          {missingPreset && !AsyncResult.isInitial(setups) && (
            <p className="text-warning" role="alert">
              This preset is unavailable. Choose another preset or select No preset.
            </p>
          )}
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

function ActiveThreadIcon({ thread }: { readonly thread: Thread }) {
  const status = useAtomValue(conversationAtom(thread.id), (state) => {
    if (!AsyncResult.isSuccess(state)) return "idle";
    if (state.value.permission) return "waiting";
    return state.value.running ? "working" : "idle";
  });
  if (status === "waiting") return <CirclePause size={14} aria-label="Waiting for permission" />;
  if (status === "working")
    return <LoaderCircle size={14} className="motion-safe:animate-spin" aria-label="Working" />;
  return <ProviderMark id={thread.provider} size={14} />;
}

function focusSearch(node: HTMLInputElement | null) {
  node?.focus();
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
  const [query, setQuery] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const days = threadDays(threads, query ?? "", now);
  const search = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    setQuery(null);
    window.requestAnimationFrame(() => search.current?.focus());
  };
  return (
    <>
      {query === null ? (
        <div className="thread-actions">
          <button className="new-thread" aria-label="New thread" onClick={onCreate}>
            <SquarePen size={16} /> New thread
          </button>
          <button
            ref={search}
            aria-label="Search threads"
            title="Search threads"
            onClick={() => setQuery("")}
          >
            <Search size={16} />
          </button>
        </div>
      ) : (
        <div className="thread-search">
          <Search size={15} />
          <input
            ref={focusSearch}
            aria-label="Search threads"
            placeholder="Find a thread"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") closeSearch();
            }}
          />
          <button aria-label="Close search" onClick={closeSearch}>
            <X size={15} />
          </button>
        </div>
      )}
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
            {group.map((thread) => (
              <button
                key={thread.id}
                title={thread.title}
                aria-current={thread === current}
                onClick={() => onSelect(thread)}
              >
                {thread === current ? (
                  <ActiveThreadIcon thread={thread} />
                ) : (
                  <ProviderMark id={thread.provider} size={14} />
                )}
                <span className="truncate">{thread.title}</span>
                {AsyncResult.isSuccess(host) &&
                  host.value.sessions.some((s) => s.threadId === thread.id) && (
                    <span className="studio-ready shrink-0" title="Studio active" />
                  )}
                <time
                  dateTime={thread.createdAt}
                  title={new Date(thread.createdAt).toLocaleString()}
                >
                  {threadAge(thread.createdAt, now)}
                </time>
              </button>
            ))}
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
            <pre>
              {Array.from(changes.value.matchAll(/^.+$/gm), ({ 0: line, index: offset }) => (
                <div
                  key={offset}
                  className={
                    line.startsWith("+")
                      ? "bg-success/10 text-success"
                      : line.startsWith("-")
                        ? "bg-danger/10 text-danger"
                        : line.startsWith("@@")
                          ? "text-ember"
                          : ""
                  }
                >
                  {line || " "}
                </div>
              ))}
            </pre>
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
  initial,
  draftKey,
  pending,
  promptRef,
}: {
  name: string;
  initial: string;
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
      value={draft ?? initial}
      readOnly={pending}
      onChange={(event) => setDraft(event.target.value || (initial ? "" : undefined))}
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

function useModels(id: Provider, active: boolean) {
  const pref = usePreferences()[id];
  const source = useProviderAtom(id, false);
  const profile = useAtomValue(active && pref.enabled ? source : noProfile);
  const models = AsyncResult.isSuccess(profile) ? profile.value.models : [];
  return visibleModels(models.length ? { ...pref, models } : pref);
}

function Composer({
  draftKey,
  provider,
  initial,
  defaultModel,
  settings,
  configure,
  pending,
  children,
  onProviderChange,
  onSend,
  onStop,
  promptRef,
}: {
  children?: ReactNode;
  onProviderChange?: ((provider: Provider, settings: TurnOptions) => void) | undefined;
  draftKey: DraftKey;
  provider: Provider;
  initial: string;
  defaultModel: string | null;
  settings: TurnOptions;
  configure: (options: TurnOptions) => void;
  pending: boolean;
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
  const hasDraft = useAtomValue(
    draftMessage(draftKey),
    (value) => (value ?? initial).trim().length > 0,
  );
  const models = {
    claude: useModels("claude", provider === "claude" || !!onProviderChange),
    codex: useModels("codex", provider === "codex" || !!onProviderChange),
  };
  const options = models[provider];
  const model = settings.model ?? threadModel(options, pref.preferred, defaultModel);
  const selected = options.find((m) => m.id === model);
  const unavailable = !!settings.model && !selected;
  const fast = !!selected?.fast && !!settings.fast;

  const providers = onProviderChange ? ids.filter((id) => prefs[id].enabled) : [provider];
  const choices = providers.flatMap((id) =>
    [
      { id: "", name: names[id] + " · Default" },
      ...(id === provider && unavailable ? [{ id: model, name: model + " · Unavailable" }] : []),
      ...models[id],
    ].map((item) => ({
      value: id + ":" + item.id,
      provider: id,
      model: item.id,
      label: (
        <span className="flex min-w-0 items-center gap-2">
          <ProviderMark id={id} size={16} />
          <span className="truncate">{item.name}</span>
        </span>
      ),
    })),
  );
  const canSend = pref.enabled && !unavailable && !pending && !running && hasDraft;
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
      <div className="thread-composer">
        <Prompt
          draftKey={draftKey}
          name={name}
          initial={initial}
          pending={pending}
          promptRef={promptRef}
        />
        <div className="flex items-center justify-between gap-2">
          {pref.enabled ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <Select
                variant="ghost"
                label={onProviderChange ? "Provider and model" : name + " model"}
                disabled={running || pending}
                value={provider + ":" + model}
                items={choices}
                onValueChange={(value) => {
                  const choice = choices.find((item) => item.value === value);
                  if (!choice) return;
                  const next = {
                    mode,
                    ...(settings.effort ? { effort: settings.effort } : {}),
                    model: choice.model,
                    fast: false,
                  };
                  if (choice.provider === provider) configure(next);
                  else onProviderChange?.(choice.provider, next);
                }}
              />
              <Select<"auto" | NonNullable<TurnOptions["effort"]>>
                variant="ghost"
                label="Reasoning effort"
                disabled={running || pending}
                value={settings.effort ?? "auto"}
                onValueChange={(effort) =>
                  configure({ mode, model, fast, ...(effort === "auto" ? {} : { effort }) })
                }
                items={efforts}
              />
              <Select
                label="Permission mode"
                variant="ghost"
                disabled={running || pending}
                value={mode}
                items={modes}
                onValueChange={(value) => configure({ ...settings, mode: value })}
              />
              {children}
              {selected?.fast && (
                <button
                  type="button"
                  className={"icon " + (fast ? "text-ember" : "")}
                  title="Fast mode"
                  aria-label="Fast mode"
                  aria-pressed={fast}
                  disabled={running || pending}
                  onClick={() => configure({ ...settings, fast: !fast })}
                >
                  <Zap size={15} fill={fast ? "currentColor" : "none"} />
                </button>
              )}
            </div>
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
              title="Send (Enter)"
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

function Chat({ thread }: { readonly thread: Thread }) {
  const threadId = thread.id;
  const name = useProviderNames()[thread.provider];
  const [configured, configure] = useAtom(turnSettings(thread.id));
  const settings: TurnOptions = configured ?? thread.preset ?? {};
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
  const empty = useAtomValue(source, (r) => AsyncResult.isSuccess(r) && !r.value.messages.length);
  const initial = empty ? (thread.preset?.prompt ?? "") : "";
  const draft = draftMessage(threadId);
  const setDraft = useAtomSet(draft);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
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
      <div className="thread-head">
        <div className="min-w-0">
          <h2 className="truncate" title={thread.title}>
            {thread.title}
          </h2>
          <div className="flex items-center gap-3 text-xs text-muted">
            <div className="thread-branch min-w-0" title={thread.branch + "\n" + thread.folder}>
              <GitBranch size={13} />
              <span className="truncate">{thread.branch}</span>
            </div>
            {thread.preset && (
              <span className="truncate" title={thread.preset.skills.join(", ")}>
                {thread.preset.name}
              </span>
            )}
            <ThreadUsage threadId={threadId} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            className="icon"
            title="Thread changes"
            aria-label="Thread changes"
            onClick={() => setShowChanges(true)}
          >
            <FileDiff size={16} />
          </button>
          <ThreadTools thread={thread} onError={setError} />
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
          provider={thread.provider}
          name={name}
          working={running && !permission}
          pinnedRef={pinned}
          mode={mode}
        />
      )}
      <div className="thread-dock">
        {permission && (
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
          initial={initial}
          pending={pending || !!state}
          onStop={running ? () => void handle(stop(threadId)) : undefined}
          onSend={async (message) => {
            pinned.current = true;
            if (await handle(send({ threadId, ...message })))
              setDraft((current) =>
                (current ?? initial) === message.prompt ? undefined : current,
              );
          }}
        />
      </div>
    </section>
  );
}
