import type { PermissionMode } from "@hephaistos/contracts";
import { usageLabel } from "./threadUsage.ts";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ProviderMark } from "./ProviderControls.tsx";
import { Terminal, FileCode2, ChevronRight } from "lucide-react";
import type { Provider, Message, ThreadHistory, ThreadId } from "@hephaistos/contracts";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { memo, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { conversationAtom, readHistoryAtom } from "./atoms.ts";
import { MarkdownReply } from "./MarkdownReply.tsx";

const MessageRow = memo(function Entry({
  message,
  provider,
  name,
  streaming = false,
}: {
  message: Message;
  provider: Provider;
  name: string;
  streaming?: boolean;
}) {
  const { kind, text } = message;
  if (kind === "user")
    return (
      <div className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-sm bg-raised px-4 py-3 leading-relaxed wrap-anywhere whitespace-pre-wrap">
        {text}
      </div>
    );
  if (kind === "assistant")
    return (
      <div className="group/reply relative space-y-2">
        <div className="flex items-center gap-2 text-xs font-medium text-muted">
          <ProviderMark id={provider} size={16} />
          {name}
        </div>
        <MarkdownReply text={text} streaming={streaming} />
      </div>
    );
  if (kind === "tool" && !message.detail)
    return (
      <div className="flex items-center gap-2 text-xs text-muted">
        <Terminal size={14} />
        <span className="truncate font-mono">{text.replace("mcp__hephaistos__", "")}</span>
      </div>
    );
  if (kind === "tool")
    return (
      <details className="group rounded-lg border border-line text-xs text-muted">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 hover:text-ink">
          <Terminal size={14} />
          <span className="truncate font-mono">{text.replace("mcp__hephaistos__", "")}</span>
          <ChevronRight className="ml-auto shrink-0 group-open:rotate-90" size={14} />
        </summary>
        <pre className="max-h-44 overflow-auto border-t border-line p-3 whitespace-pre-wrap">
          {message.detail}
        </pre>
      </details>
    );
  return (
    <div
      className={
        "flex items-center gap-2 text-xs wrap-anywhere " +
        (kind === "error" ? "text-danger" : "text-muted")
      }
    >
      {kind === "file" && <FileCode2 size={14} />}
      {kind === "cost" ? "Turn cost · " : ""}
      {kind === "usage" && message.usage ? "Turn · " + usageLabel(message.usage) : text}
    </div>
  );
});
const historyPage = 80;

const History = memo(
  function History({
    messages,
    provider,
    name,
    start,
  }: {
    readonly messages: readonly Message[];
    provider: Provider;
    name: string;
    readonly start: number;
  }) {
    return messages.slice(start, -1).map((message) => (
      <div data-message key={message.id}>
        <MessageRow provider={provider} name={name} message={message} />
      </div>
    ));
  },
  // Each update replaces a suffix. The last shared row identifies the entire unchanged prefix.
  (previous, next) =>
    previous.name === next.name &&
    previous.provider === next.provider &&
    previous.start === next.start &&
    previous.messages.length === next.messages.length &&
    previous.messages.at(-2) === next.messages.at(-2),
);

export function Timeline({
  threadId,
  provider,
  name,
  mode,
  working,
  pinnedRef,
}: {
  provider: Provider;
  name: string;
  mode: PermissionMode;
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
  const [messageAtOpen] = useState(latest);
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
      className="min-h-0 flex-1 overflow-y-auto"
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
      <div ref={content} className="mx-auto max-w-3xl space-y-5 px-6 py-6">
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
            {older?.messages.map((message) => (
              <div data-message key={message.id}>
                <MessageRow provider={provider} name={name} message={message} />
              </div>
            ))}
            <History provider={provider} name={name} messages={messages} start={start} />
            <div
              data-message
              key={latest.id}
              data-streaming={working && latest !== messageAtOpen ? "" : undefined}
            >
              <MessageRow provider={provider} name={name} message={latest} streaming={working} />
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-3 pt-[12vh] text-center">
            <ProviderMark id={provider} size={32} />
            <h3 className="text-lg font-medium">What should {name} work on?</h3>
            <span className="text-xs text-muted">
              {mode === "review"
                ? "Review only · Edits and elevated commands are blocked."
                : "Changes stay in this thread’s worktree."}
            </span>
          </div>
        )}
        {working && (
          <p className="animate-pulse text-xs text-ember" role="status">
            {name} is working…
          </p>
        )}
      </div>
    </div>
  );
}
