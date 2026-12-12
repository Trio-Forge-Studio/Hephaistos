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
import { memo, useRef, useState } from "react";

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
import { allModels } from "./modelPreferences.ts";
import { ProviderMark } from "./ProviderControls.tsx";
import { FileDiff, Zap, ArrowUp, Square, RefreshCw } from "lucide-react";
import { Modal } from "./Dialogs.tsx";
import { usePreferences, useProviderNames, ids, useProviderAtom } from "./providers.ts";
import { Timeline } from "./Timeline.tsx";
import { ThreadTools } from "./ThreadTools.tsx";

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

export function Workspace({ project }: { readonly project: Project }) {
  const prefs = usePreferences();
  const names = useProviderNames();
  const host = useAtomValue(studioAtom);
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
      <p className="p-5 text-red-300" role="alert">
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
      <nav
        className="flex w-52 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line p-3"
        aria-label="Threads"
      >
        <div className="mb-2 flex items-center justify-between pl-2">
          <h2 className="text-xs font-medium text-muted">Threads</h2>
          <button
            className="icon"
            aria-label="New thread"
            title="New thread"
            onClick={() => setCreating(true)}
          >
            +
          </button>
        </div>
        {threads.value.map((thread) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            studio={
              AsyncResult.isSuccess(host) &&
              host.value.sessions.some((s) => s.threadId === thread.id)
            }
            active={!creating && thread === current}
            onSelect={chooseThread}
          />
        ))}

        {!current && <p className="px-2 text-muted">No threads yet.</p>}
        <ProjectTools projectId={project.id} threads={threads.value} />
      </nav>
      {creating || !current ? (
        <div className="flex min-w-0 flex-1 items-center justify-center p-6">
          <form
            className="w-full max-w-md space-y-4"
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
              <p role="alert" className="text-red-300">
                {error}
              </p>
            )}
            <button className="primary" type="submit" disabled={busy || !title.trim() || !provider}>
              {busy ? "Preparing worktree…" : "Create thread"}
            </button>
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

const ThreadRow = memo(function ThreadRow({
  thread,
  active,
  studio,
  onSelect,
}: {
  readonly thread: Thread;
  studio: boolean;
  readonly active: boolean;
  readonly onSelect: (id: ThreadId) => void;
}) {
  return (
    <button
      className="row gap-2"
      title={thread.title}
      aria-current={active}
      onClick={() => onSelect(thread.id)}
    >
      <ProviderMark id={thread.provider} size={15} />
      <span className="truncate">{thread.title}</span>
      {studio && (
        <span className="ml-auto size-1.5 shrink-0 rounded-full bg-success" title="Studio active" />
      )}
    </button>
  );
});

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
      className="block min-h-20 w-full resize-none border-0 bg-transparent px-1.5 focus:outline-none"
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
  const options = allModels(info?.models.length ? { ...pref, models: info.models } : pref).filter(
    (m) => !pref.hidden.includes(m.id),
  );
  const selected = options.find((m) => m.id === (settings.model ?? pref.preferred));
  const unavailable = !!settings.model && !selected;
  const model = settings.model ?? selected?.id ?? "";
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
      <p role="alert" className="p-5 text-red-300">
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
    <section className="flex min-w-0 flex-1 flex-col" aria-label="Conversation">
      <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-medium">{thread.title}</h2>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="truncate font-mono" title={thread.folder}>
              {thread.branch.slice(0, 19)}
            </span>
            {thread.preset && (
              <span className="truncate" title={thread.preset.skills.join(", ")}>
                {thread.preset.name}
              </span>
            )}
            <ThreadUsage threadId={threadId} />
          </div>
        </div>
        <div className="flex items-center gap-2">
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
        className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-5"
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
          <div className="rounded-lg border border-ember/50 bg-panel p-4">
            <h3 className="font-medium">
              Allow {name} to use {permission.tool}?
            </h3>
            <pre className="my-3 max-h-40 overflow-auto font-mono text-xs break-all whitespace-pre-wrap">
              {permission.description}
            </pre>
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
          <p className="text-red-300" role="alert">
            {error}
          </p>
        )}
        {pref.enabled && unavailable && (
          <p role="status" className="text-xs text-warning">
            The saved model is unavailable. Choose a different model or enable it in Settings.
          </p>
        )}
        <div className="rounded-2xl border border-edge bg-panel p-2.5 focus-within:border-ember/60">
          <Prompt threadId={threadId} initial={initial} name={name} />{" "}
          <div className="flex items-center justify-between">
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
                className="secondary"
                disabled={pending}
                onClick={() => void handle(stop(threadId))}
              >
                <Square size={13} />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                className="primary"
                disabled={!pref.enabled || unavailable || !hasDraft || pending}
              >
                <ArrowUp size={15} />
                Send
              </button>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
