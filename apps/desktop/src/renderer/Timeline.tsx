import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  Message,
  PermissionMode,
  Provider,
  ThreadHistory,
  ThreadId,
} from "@hephaistos/contracts";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Copy,
  FilePenLine,
  Files,
  Info,
  Wrench,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { conversationAtom, readHistoryAtom } from "./atoms.ts";
import { ProviderMark } from "./ProviderControls.tsx";
import { activityTitle, messageRows, type StandaloneMessage } from "./threadRows.ts";
import { usageLabel } from "./threadUsage.ts";

type AuthorProps = { readonly provider: Provider; readonly name: string };

function Author({ provider, name }: AuthorProps) {
  return (
    <div className="thread-author mb-1 flex items-center gap-1.5 font-semibold">
      <ProviderMark id={provider} size={16} />
      {name}
    </div>
  );
}

function CopyReply({ text }: { readonly text: string }) {
  const [status, setStatus] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!status) return undefined;
    const timer = window.setTimeout(() => setStatus(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);
  const label =
    status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy response";
  return (
    <button
      className="icon"
      type="button"
      aria-label={label}
      title={label}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => setStatus("copied"),
          () => setStatus("failed"),
        )
      }
    >
      {status === "copied" ? (
        <Check size={14} />
      ) : status === "failed" ? (
        <CircleAlert size={14} />
      ) : (
        <Copy size={14} />
      )}
    </button>
  );
}

function Activity({ events, ...author }: AuthorProps & { readonly events: readonly Message[] }) {
  return (
    <div className="thread-activity">
      <Author {...author} />
      <details open>
        <summary>
          {events.some((event) => event.kind === "file") ? (
            <Files size={16} />
          ) : (
            <Wrench size={16} />
          )}
          {activityTitle(events)}
          <ChevronDown size={14} />
        </summary>
        <ul>
          {events.map((event) => (
            <li data-message key={event.id}>
              {event.kind === "file" ? (
                <FilePenLine size={14} aria-label="File changed" />
              ) : (
                <Wrench size={14} aria-label="Tool" />
              )}
              {event.kind === "tool" && event.detail ? (
                <details className="min-w-0 flex-1">
                  <summary>
                    <code>{event.text.replace("mcp__hephaistos__", "")}</code>
                    <ChevronDown size={14} />
                  </summary>
                  <pre className="max-h-44 overflow-auto border-t border-line p-3 whitespace-pre-wrap">
                    {event.detail}
                  </pre>
                </details>
              ) : (
                <code>
                  {event.kind === "tool" ? event.text.replace("mcp__hephaistos__", "") : event.text}
                </code>
              )}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function Reply({ text, ...author }: AuthorProps & { readonly text: string }) {
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(/```[\w.+#-]*\r?\n([\s\S]*?)```|`([^`\n]+)`/g)) {
    parts.push(text.slice(start, match.index));
    parts.push(
      <code className={match[1] !== undefined ? "thread-code" : undefined} key={match.index}>
        {match[1] ?? match[2]}
      </code>,
    );
    start = match.index + match[0].length;
  }
  return (
    <div data-message className="thread-reply">
      <Author {...author} />
      <p>
        {parts}
        {text.slice(start)}
      </p>
      <CopyReply text={text} />
    </div>
  );
}

const MessageRow = memo(function MessageRow({
  message,
  ...author
}: AuthorProps & { readonly message: StandaloneMessage }) {
  const { kind, text } = message;
  switch (kind) {
    case "user":
      return (
        <p
          data-message
          className="thread-user relative ml-auto w-fit max-w-4/5 rounded-2xl bg-bubble p-3 leading-relaxed text-bubble-ink"
        >
          <span className="sr-only">You </span>
          {text}
        </p>
      );
    case "assistant":
      return <Reply {...author} text={text} />;
    case "usage":
      return (
        <p data-message className="thread-note">
          {message.usage ? "Turn · " + usageLabel(message.usage) : text}
        </p>
      );
    case "cost":
      return (
        <p data-message className="thread-note">
          Turn cost · {text}
        </p>
      );
    case "error":
      return (
        <p data-message className="thread-note text-danger">
          <CircleAlert size={15} aria-label="Error" />
          {text}
        </p>
      );
    default:
      return text === "Build passed." ? (
        <p data-message className="thread-note text-success">
          <CircleCheck size={15} />
          {text}
        </p>
      ) : (
        <p data-message className="thread-note">
          <Info size={15} aria-label="Hub" />
          {text}
        </p>
      );
  }
});
const historyPage = 80;

const History = memo(
  function History({
    messages,
    provider,
    name,
    older,
    start,
    end,
  }: {
    readonly messages: readonly Message[];
    readonly provider: Provider;
    readonly name: string;
    readonly older: readonly Message[] | undefined;
    readonly start: number;
    readonly end: number;
  }) {
    const recent = messages.slice(start, end);
    return messageRows(older ? older.concat(recent) : recent).map((message) =>
      message.kind === "activity" ? (
        <Activity provider={provider} name={name} key={message.id} events={message.events} />
      ) : (
        <MessageRow provider={provider} name={name} key={message.id} message={message} />
      ),
    );
  },
  (previous, next) =>
    previous.name === next.name &&
    previous.provider === next.provider &&
    previous.older === next.older &&
    previous.start === next.start &&
    previous.end === next.end &&
    previous.messages[previous.end - 1] === next.messages[next.end - 1],
);

export function Timeline({
  threadId,
  provider,
  name,
  mode,
  working,
  pinnedRef,
}: {
  readonly provider: Provider;
  readonly name: string;
  readonly mode: PermissionMode;
  readonly threadId: ThreadId;
  readonly working: boolean;
  readonly pinnedRef: RefObject<boolean>;
}) {
  const conversation = useAtomValue(conversationAtom(threadId), (state) =>
    AsyncResult.isSuccess(state) ? state.value : undefined,
  );
  const messages = conversation?.messages;
  const readHistory = useAtomSet(readHistoryAtom(threadId), { mode: "promiseExit" });
  const [older, setOlder] = useState<ThreadHistory>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const before = older ? older.before : conversation?.before;
  const latest = messages?.at(-1);
  const [start, setStart] = useState(() => Math.max(0, (messages?.length ?? 0) - historyPage));
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const anchor = useRef<number | null>(null);
  useLayoutEffect(() => {
    const view = viewport.current;
    if (view && anchor.current !== null) {
      view.scrollTop = view.scrollHeight - anchor.current;
      anchor.current = null;
    }
  });
  const reveal = async (view: HTMLDivElement, all: boolean) => {
    if (loading) return;
    if (before && (all || !start)) {
      setLoading(true);
      setFailed(false);
      const result = await readHistory({ before, all });
      setLoading(false);
      if (Exit.isFailure(result)) {
        setFailed(true);
        return;
      }
      setOlder({
        before: result.value.before,
        messages: result.value.messages.concat(older?.messages ?? []),
      });
    }
    anchor.current = view.scrollHeight - view.scrollTop;
    setStart(all ? 0 : Math.max(0, start - historyPage));
  };
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view || !content.current) return undefined;
    const resize = new ResizeObserver(() => {
      if (pinnedRef.current) view.scrollTop = view.scrollHeight;
    });
    resize.observe(view);
    resize.observe(content.current);
    return () => resize.disconnect();
  }, [pinnedRef]);
  return (
    <div
      role="log"
      ref={viewport}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      onScroll={(event) => {
        const view = event.currentTarget;
        pinnedRef.current = view.scrollHeight - view.scrollTop - view.clientHeight < 60;
        if (
          (start || before) &&
          !failed &&
          !pinnedRef.current &&
          view.scrollTop < view.clientHeight
        ) {
          void reveal(view, false);
        }
      }}
    >
      <div ref={content} className="thread-transcript">
        {messages && latest ? (
          <>
            {(start > 0 || before) && (
              <button
                type="button"
                disabled={loading}
                className="secondary"
                onClick={() => {
                  if (viewport.current) void reveal(viewport.current, !failed);
                }}
              >
                {loading
                  ? "Loading earlier messages…"
                  : failed
                    ? "Retry loading earlier messages"
                    : "Show all earlier messages"}
              </button>
            )}
            <History
              provider={provider}
              name={name}
              messages={messages}
              older={older?.messages}
              start={start}
              end={latest.kind === "assistant" ? messages.length - 1 : messages.length}
            />
            {latest.kind === "assistant" && (
              <Reply provider={provider} name={name} key={latest.id} text={latest.text} />
            )}
          </>
        ) : (
          <div className="thread-reply">
            <Author provider={provider} name={name} />
            <p>What should {name} work on?</p>
            <p className="text-xs text-muted">
              {mode === "review"
                ? "Review only · Edits and elevated commands are blocked."
                : "Changes stay in this thread’s worktree."}
            </p>
          </div>
        )}
        {working && (
          <p className="animate-pulse text-xs text-mark" role="status">
            {name} is working…
          </p>
        )}
      </div>
    </div>
  );
}
