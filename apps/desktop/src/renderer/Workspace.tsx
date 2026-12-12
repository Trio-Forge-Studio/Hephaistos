import { useAtom, useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Project, Thread, ThreadId } from "@hephaistos/contracts";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { memo, useRef, useState } from "react";

import {
  conversationAtom,
  createThreadAtom,
  interruptAtom,
  respondAtom,
  sendMessageAtom,
  threadsAtom,
} from "./atoms.ts";
import { Select } from "./ui/select.tsx";
import { allModels } from "./modelPreferences.ts";
import { usePreferences } from "./providers.ts";
import { Timeline } from "./Timeline.tsx";
import { ThreadTools } from "./ThreadTools.tsx";

const selectedThread = Atom.family(() =>
  Atom.make<ThreadId | undefined>(undefined).pipe(Atom.keepAlive),
);
const draftMessage = Atom.family(() => Atom.make("").pipe(Atom.keepAlive));

function describe(cause: Cause.Cause<unknown>) {
  const reason = Cause.squash(cause);
  return reason instanceof Error ? reason.message : "The server did not answer.";
}

export function Workspace({ project }: { readonly project: Project }) {
  const list = threadsAtom(project.id);
  const threads = useAtomValue(list);
  const refresh = useAtomRefresh(list);
  const create = useAtomSet(createThreadAtom, { mode: "promiseExit" });
  const [selected, select] = useAtom(selectedThread(project.id));
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const chooseThread = (id: ThreadId) => {
    select(id);
    setCreating(false);
  };
  if (AsyncResult.isFailure(threads))
    return (
      <p className="p-5 text-red-300" role="alert">
        {describe(threads.cause)}
      </p>
    );
  if (!AsyncResult.isSuccess(threads)) return <p className="p-5 text-muted">Loading threads…</p>;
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
            active={!creating && thread === current}
            onSelect={chooseThread}
          />
        ))}
        {!current && <p className="px-2 text-muted">No threads yet.</p>}
      </nav>
      {creating || !current ? (
        <div className="flex min-w-0 flex-1 items-center justify-center p-6">
          <form
            className="w-full max-w-md space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy || !title.trim()) return;
              setBusy(true);
              setError("");
              const result = await create({ projectId: project.id, title });
              setBusy(false);
              if (Exit.isFailure(result)) {
                setError(describe(result.cause));
                return;
              }
              select(result.value.id);
              refresh();
              setCreating(false);
              setTitle("");
            }}
          >
            <h2 className="text-xl font-semibold">
              {current ? "New thread" : "Start your first thread"}
            </h2>
            <p className="text-muted">
              Claude Code will work in a separate Git worktree. Your main game folder stays
              unchanged.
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
            {error && (
              <p role="alert" className="text-red-300">
                {error}
              </p>
            )}
            <button className="primary" type="submit" disabled={busy || !title.trim()}>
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

const ThreadRow = memo(function ThreadRow({
  thread,
  active,
  onSelect,
}: {
  readonly thread: Thread;
  readonly active: boolean;
  readonly onSelect: (id: ThreadId) => void;
}) {
  return (
    <button
      className="row"
      title={thread.title}
      aria-current={active}
      onClick={() => onSelect(thread.id)}
    >
      <span className="truncate">{thread.title}</span>
    </button>
  );
});

function Prompt({ threadId }: { readonly threadId: ThreadId }) {
  const [draft, setDraft] = useAtom(draftMessage(threadId));
  return (
    <textarea
      className="min-h-20 resize-none"
      name="prompt"
      aria-label="Message Claude"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }
      }}
      placeholder="Message Claude…"
    />
  );
}

function Chat({ thread }: { readonly thread: Thread }) {
  const threadId = thread.id;
  const { claude } = usePreferences();
  const [chosen, selectModel] = useState<string>();
  const options = [
    { value: "", label: "Claude Code · Default" },
    ...allModels(claude)
      .filter((m) => !claude.hidden.includes(m.id))
      .map((m) => ({ value: m.id, label: m.name })),
  ];
  const model = options.find((m) => m.value === (chosen ?? claude.preferred))?.value ?? "";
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
  const draft = draftMessage(threadId);
  const hasDraft = useAtomValue(draft, (value) => value.trim().length > 0);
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
          <div className="truncate font-mono text-xs text-muted" title={thread.folder}>
            {thread.branch.slice(0, 19)}
          </div>
        </div>
        <ThreadTools thread={thread} onError={setError} />
      </div>
      <Timeline threadId={threadId} working={running && !permission} pinnedRef={pinned} />
      <form
        className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-5"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!claude.enabled || !hasDraft || pending || running) return;
          const prompt = new FormData(event.currentTarget).get("prompt");
          if (typeof prompt !== "string" || !prompt.trim()) return;
          pinned.current = true;
          if (await handle(send({ threadId, prompt, ...(model ? { model } : {}) })))
            setDraft((current) => (current === prompt ? "" : current));
        }}
      >
        {permission && (
          <div className="rounded-lg border border-ember/50 bg-panel p-4">
            <h3 className="font-medium">Allow Claude to use {permission.tool}?</h3>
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
        <Prompt threadId={threadId} />
        <div className="flex items-center justify-between">
          {claude.enabled ? (
            <Select<string>
              label="Claude Code model"
              disabled={running || pending}
              value={model}
              onValueChange={selectModel}
              items={options}
            />
          ) : (
            <span className="text-xs text-muted">
              Enable Claude Code in Settings to send a message.
            </span>
          )}
          {running ? (
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => void handle(stop(threadId))}
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              className="primary"
              disabled={!claude.enabled || !hasDraft || pending}
            >
              Send
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
