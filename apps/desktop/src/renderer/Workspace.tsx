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
import { memo, type RefObject, useLayoutEffect, useRef, useState } from "react";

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
  Plus,
  GitBranch,
  LoaderCircle,
  FileDiff,
  Zap,
  ArrowUp,
  Square,
  RefreshCw,
} from "lucide-react";
import { Modal } from "./Dialogs.tsx";
import { usePreferences, useProviderNames, ids, useProviderAtom } from "./providers.ts";
import { Timeline } from "./Timeline.tsx";
import { ThreadTools } from "./ThreadTools.tsx";

const noProfile = Atom.make(AsyncResult.initial<ProviderInfo>());
function describe(cause: Cause.Cause<unknown>) {
  const reason = Cause.squash(cause);
  return reason instanceof Error ? reason.message : "The server did not answer.";
}

export function Workspace({ project }: { readonly project: Project }) {
  const host = useAtomValue(studioAtom);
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
        <p className="text-red-300" role="alert">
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
            onClick={() => {
              select("draft");
              prompt.current?.focus();
            }}
          >
            <Plus size={16} />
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
            active={thread === current}
            onSelect={select}
          />
        ))}
        {current && (drafted || starting) && (
          <button className="row" onClick={() => select("draft")}>
            {starting && <LoaderCircle size={15} className="motion-safe:animate-spin" />}
            {starting ? "Preparing worktree…" : "Unsent draft"}
          </button>
        )}
        <ProjectTools projectId={project.id} threads={threads.value} />
      </nav>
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
  const names = useProviderNames();
  const enabled = ids.filter((id) => prefs[id].enabled);
  const setups = useAtomValue(presetsAtom(project.id));
  const presets = AsyncResult.isSuccess(setups)
    ? setups.value.presets.filter((p) => prefs[p.provider].enabled)
    : [];
  const presetName = setup.presetName ?? "";
  const preset = presets.find((p) => p.name === presetName);
  const provider =
    preset?.provider ??
    (prefs[setup.provider].enabled ? setup.provider : (enabled[0] ?? setup.provider));
  const busy = request.waiting;
  const missingPreset = !!presetName && !preset;
  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-y-auto p-6" aria-label="New thread">
      <div className="m-auto w-full max-w-3xl space-y-6">
        <h1 className="flex flex-wrap items-baseline justify-center gap-x-2 text-center text-3xl tracking-tight">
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
            pending={busy || missingPreset}
            onSend={(message) =>
              start({ ...message, provider, ...(preset ? { presetName: preset.name } : {}) })
            }
          />
          <div className="flex flex-wrap items-center gap-x-3 px-1 text-xs text-muted">
            <div className="flex items-center gap-1">
              <GitBranch size={14} />
              New Git worktree
            </div>
            {enabled.length > 0 && (
              <Select<Provider>
                label="Thread provider"
                variant="ghost"
                disabled={busy || !!preset}
                value={provider}
                items={enabled.map((id) => ({ value: id, label: names[id] }))}
                onValueChange={(id) => setSetup({ provider: id })}
              />
            )}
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
                  { value: "", label: "No preset" },
                  ...(missingPreset ? [{ value: presetName, label: presetName }] : []),
                  ...presets.map((p) => ({ value: p.name, label: p.name })),
                ]}
              />
            )}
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

const ThreadRow = memo(function ThreadRow({
  thread,
  active,
  studio,
  onSelect,
}: {
  readonly thread: Thread;
  studio: boolean;
  readonly active: boolean;
  readonly onSelect: (thread: Thread) => void;
}) {
  return (
    <button
      className="row gap-2"
      title={thread.title}
      aria-current={active}
      onClick={() => onSelect(thread)}
    >
      <ProviderMark id={thread.provider} size={15} />
      <span className="truncate">{thread.title}</span>
      {studio && (
        <span className="ml-auto size-1.5 shrink-0 rounded-full bg-success" title="Studio active" />
      )}
    </button>
  );
});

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
      className="block field-sizing-content max-h-[30vh] min-h-14 w-full resize-none border-0 bg-transparent px-1.5 py-1 text-[15px] leading-6 caret-ember focus:outline-none"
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

function Composer({
  draftKey,
  provider,
  initial,
  defaultModel,
  settings,
  configure,
  pending,
  onSend,
  onStop,
  promptRef,
}: {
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
  const pref = usePreferences()[provider];
  const name = useProviderNames()[provider];
  const running = !!onStop;
  const mode = settings.mode ?? "ask";
  const hasDraft = useAtomValue(
    draftMessage(draftKey),
    (value) => (value ?? initial).trim().length > 0,
  );
  const providerProfile = useProviderAtom(provider, false);
  const profile = useAtomValue(pref.enabled ? providerProfile : noProfile);
  const info = AsyncResult.isSuccess(profile) ? profile.value : null;
  const options = visibleModels(info?.models.length ? { ...pref, models: info.models } : pref);
  const model = settings.model ?? threadModel(options, pref.preferred, defaultModel);
  const selected = options.find((m) => m.id === model);
  const unavailable = !!settings.model && !selected;
  const fast = !!selected?.fast && !!settings.fast;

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
      <div className="rounded-2xl border border-edge bg-panel p-2.5 focus-within:border-ember/60">
        <Prompt
          draftKey={draftKey}
          name={name}
          initial={initial}
          pending={pending}
          promptRef={promptRef}
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          {pref.enabled ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <ProviderMark id={provider} size={16} />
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
            <span className="text-xs text-muted">Enable {name} in Settings to send a message.</span>
          )}

          {onStop ? (
            <button type="button" className="secondary" disabled={pending} onClick={onStop}>
              <Square size={13} /> Stop
            </button>
          ) : (
            <button
              type="submit"
              className="primary size-8 rounded-full p-0"
              aria-label="Send"
              aria-keyshortcuts="Enter"
              title="Send (Enter)"
              disabled={!canSend}
            >
              <ArrowUp size={18} strokeWidth={2.5} />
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
    <section className="flex min-w-0 flex-1 flex-col" aria-label="Conversation">
      <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-medium" title={thread.title}>
            {thread.title}
          </h2>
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
      {state && AsyncResult.isFailure(state) ? (
        <p role="alert" className="flex-1 p-5 text-red-300">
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
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-5">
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
