import { ProjectTools, modes, efforts } from "./ProjectTools.tsx";
import { useAtom, useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  Project,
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
import { useEffect, useRef, useState } from "react";

import {
  presetsAtom,
  changesAtom,
  studioAtom,
  conversationAtom,
  createThreadAtom,
  interruptAtom,
  respondAtom,
  sendMessageAtom,
  threadsAtom,
} from "./atoms.ts";
import { draftMessage } from "./drafts.ts";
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
const selectedThread = Atom.family(() =>
  Atom.make<ThreadId | undefined>(undefined).pipe(Atom.keepAlive),
);
const turnSettings = Atom.family(() =>
  Atom.make<TurnOptions | undefined>(undefined).pipe(Atom.keepAlive),
);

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
  const prefs = usePreferences();
  const names = useProviderNames();
  const [choice, choose] = useState<Provider>("claude");
  const enabled = ids.filter((id) => prefs[id].enabled);
  const [presetName, setPreset] = useState("");
  const setups = useAtomValue(presetsAtom(project.id));
  const presets = AsyncResult.isSuccess(setups)
    ? setups.value.presets.filter((p) => prefs[p.provider].enabled)
    : [];
  const preset = presets.find((p) => p.name === presetName);
  const provider = preset?.provider ?? (prefs[choice].enabled ? choice : enabled[0]);
  const list = threadsAtom(project.id);
  const threads = useAtomValue(list);
  const refresh = useAtomRefresh(list);
  const create = useAtomSet(createThreadAtom, { mode: "promiseExit" });
  const [selected, select] = useAtom(selectedThread(project.id));
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (AsyncResult.isFailure(threads))
    return (
      <p className="p-5 text-danger" role="alert">
        {describe(threads.cause)}
      </p>
    );
  if (!AsyncResult.isSuccess(threads)) return <p className="p-5 text-muted">Loading threads…</p>;
  const chooseThread = (id: ThreadId) => {
    select(id);
    setCreating(false);
  };
  const current = threads.value.find((t) => t.id === selected) ?? threads.value.at(-1);
  return (
    <div className="flex min-h-0 flex-1">
      {sidebarOpen && (
        <nav className="thread-sidebar" aria-label="Threads">
          <ThreadList
            threads={threads.value}
            current={creating ? undefined : current}
            onSelect={chooseThread}
            onCreate={() => setCreating(true)}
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
      {creating || !current ? (
        <div className="flex min-w-0 flex-1 overflow-auto p-6">
          <form
            className="m-auto w-full max-w-md space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy || !title.trim() || !provider) return;
              setBusy(true);
              setError("");
              const result = await create({
                projectId: project.id,
                title,
                provider,
                ...(preset ? { presetName: preset.name } : {}),
              });
              setBusy(false);
              if (Exit.isFailure(result)) {
                setError(describe(result.cause));
                return;
              }
              select(result.value.id);
              refresh();
              setCreating(false);
              setTitle("");
              setPreset("");
            }}
          >
            <h2 className="text-xl font-semibold">
              {current ? "New thread" : "Start your first thread"}
            </h2>
            <p className="text-muted">
              Each thread works in its own Git worktree. Your main game folder stays unchanged.
            </p>
            <label className="block">
              Thread name
              <input
                name="threadName"
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Add a double jump"
                disabled={busy}
              />
            </label>
            {presets.length > 0 && (
              <div className="flex items-center justify-between">
                <span>Preset</span>
                <Select
                  label="Thread preset"
                  disabled={busy}
                  value={preset?.name ?? ""}
                  onValueChange={setPreset}
                  items={[
                    { value: "", label: "No preset" },
                    ...presets.map((p) => ({ value: p.name, label: p.name })),
                  ]}
                />
              </div>
            )}
            {provider ? (
              <div className="flex items-center justify-between">
                <span>Agent</span>
                <div className="flex items-center gap-2">
                  <ProviderMark id={provider} size={17} />
                  <Select<Provider>
                    label="Thread provider"
                    value={provider}
                    items={enabled.map((id) => ({ value: id, label: names[id] }))}
                    onValueChange={choose}
                    disabled={busy || !!preset}
                  />
                </div>
              </div>
            ) : (
              <p className="text-warning">Enable a provider in Settings to create a thread.</p>
            )}
            {preset && (
              <p className="text-xs text-muted">
                {preset.model || "Provider default"} · {preset.effort ?? "Auto"} effort ·{" "}
                {preset.mode === "review" ? "Review only" : "Ask first"} · {preset.skills.length}{" "}
                skills
              </p>
            )}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button
                className="primary"
                type="submit"
                disabled={busy || !title.trim() || !provider}
              >
                {busy ? "Preparing worktree…" : "Create thread"}
              </button>
              {current && (
                <button
                  type="button"
                  className="toolbar"
                  disabled={busy}
                  onClick={() => setCreating(false)}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </div>
      ) : (
        <Chat key={current.id} thread={current} />
      )}
    </div>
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
}: {
  readonly threads: readonly Thread[];
  readonly current: Thread | undefined;
  readonly onSelect: (id: ThreadId) => void;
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
        {Array.from(days, ([day, group]) => (
          <div key={day}>
            <h3>{day}</h3>
            {group.map((thread) => (
              <button
                key={thread.id}
                title={thread.title}
                aria-current={thread === current}
                onClick={() => onSelect(thread.id)}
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

function Prompt({
  threadId,
  name,
  initial,
}: {
  threadId: ThreadId;
  name: string;
  initial: string;
}) {
  const [value, setDraft] = useAtom(draftMessage(threadId));
  const draft = value ?? initial;
  return (
    <textarea
      rows={1}
      name="prompt"
      aria-label={"Message " + name}
      value={draft}
      onChange={(event) => setDraft(event.target.value || (initial ? "" : undefined))}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }
      }}
      placeholder={"Message " + name + "…"}
    />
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

function Chat({ thread }: { readonly thread: Thread }) {
  const threadId = thread.id;
  const pref = usePreferences()[thread.provider];
  const name = useProviderNames()[thread.provider];
  const [configured, configure] = useAtom(turnSettings(thread.id));
  const settings: TurnOptions = configured ?? thread.preset ?? {};
  const mode = settings.mode ?? "ask";
  const [showChanges, setShowChanges] = useState(false);
  const providerProfile = useProviderAtom(thread.provider, false);
  const profile = useAtomValue(pref.enabled ? providerProfile : noProfile);
  const info = AsyncResult.isSuccess(profile) ? profile.value : null;
  const options = visibleModels(info?.models.length ? { ...pref, models: info.models } : pref);
  const model = settings.model ?? threadModel(options, pref.preferred, thread.defaultModel);
  const selected = options.find((m) => m.id === model);
  const unavailable = !!settings.model && !selected;
  const fast = !!selected?.fast && !!settings.fast;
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
  const hasDraft = useAtomValue(draft, (value) => (value ?? initial).trim().length > 0);
  const setDraft = useAtomSet(draft);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const pinned = useRef(true);
  if (state && AsyncResult.isFailure(state))
    return (
      <p role="alert" className="p-5 text-danger">
        {describe(state.cause)}
      </p>
    );
  if (state) return <p className="p-5 text-muted">Opening thread…</p>;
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
      <Timeline
        threadId={threadId}
        provider={thread.provider}
        name={name}
        working={running && !permission}
        pinnedRef={pinned}
        mode={mode}
      />
      <form
        className="thread-dock"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!pref.enabled || unavailable || !hasDraft || pending || running) return;
          const prompt = new FormData(event.currentTarget).get("prompt");
          if (typeof prompt !== "string" || !prompt.trim()) return;
          pinned.current = true;
          if (
            await handle(
              send({
                threadId,
                prompt,
                mode,
                fast,
                ...(settings.effort ? { effort: settings.effort } : {}),
                ...(model ? { model } : {}),
              }),
            )
          )
            setDraft((current) => ((current ?? initial) === prompt ? undefined : current));
        }}
      >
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
        {pref.enabled && unavailable && (
          <p role="status" className="text-xs text-warning">
            The saved model is unavailable. Choose a different model or enable it in Settings.
          </p>
        )}
        <div className="thread-composer">
          <Prompt threadId={threadId} initial={initial} name={name} />
          <div className="flex items-center justify-between gap-2">
            {pref.enabled ? (
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <ProviderMark id={thread.provider} size={16} />
                <Select
                  variant="ghost"
                  label={name + " model"}
                  disabled={running || pending}
                  value={model}
                  onValueChange={(id) =>
                    configure({
                      mode,
                      ...(settings.effort ? { effort: settings.effort } : {}),
                      model: id,
                      fast: false,
                    })
                  }
                  items={[
                    { value: "", label: name + " · Default" },
                    ...(unavailable ? [{ value: model, label: model + " · Unavailable" }] : []),
                    ...options.map((m) => ({ value: m.id, label: m.name })),
                  ]}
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
              <span className="text-xs text-muted">
                Enable {name} in Settings to send a message.
              </span>
            )}
            {running ? (
              <button
                type="button"
                className="thread-send stop"
                aria-label="Stop"
                title="Stop"
                disabled={pending}
                onClick={() => void handle(stop(threadId))}
              >
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                className="thread-send"
                aria-label="Send"
                title="Send"
                disabled={!pref.enabled || unavailable || !hasDraft || pending}
              >
                <ArrowUp size={19} strokeWidth={2.25} />
              </button>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
