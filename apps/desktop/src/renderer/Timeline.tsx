import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Message, ThreadHistory, ThreadId } from "@hephaistos/contracts";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { memo, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { conversationAtom, readHistoryAtom } from "./atoms.ts";

const labels: Record<Message["kind"], string> = {
  user: "You",
  assistant: "Claude",
  tool: "Tool",
  file: "File",
  error: "Error",
  cost: "Cost",
  notice: "Hub",
};

const MessageRow = memo(function MessageRow({ message }: { readonly message: Message }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted">{labels[message.kind]}</span>
      <p
        className={
          "break-words whitespace-pre-wrap " +
          (message.kind === "error"
            ? "text-red-300"
            : message.kind === "assistant" || message.kind === "user"
              ? "leading-relaxed"
              : "font-mono text-xs")
        }
      >
        {message.text}
      </p>
    </div>
  );
});

const historyPage = 80;

const History = memo(
  function History({
    messages,
    start,
  }: {
    readonly messages: readonly Message[];
    readonly start: number;
  }) {
    return messages
      .slice(start, -1)
      .map((message) => <MessageRow key={message.id} message={message} />);
  },
  // Each update replaces a suffix. The last shared row identifies the entire unchanged prefix.
  (previous, next) =>
    previous.start === next.start &&
    previous.messages.length === next.messages.length &&
    previous.messages.at(-2) === next.messages.at(-2),
);

export function Timeline({
  threadId,
  working,
  pinnedRef,
}: {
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
              <MessageRow key={message.id} message={message} />
            ))}
            <History messages={messages} start={start} />
            <MessageRow key={latest.id} message={latest} />
          </>
        ) : (
          <p className="text-muted">What should Claude change in this game?</p>
        )}
        {working && (
          <p className="animate-pulse text-xs text-ember" role="status">
            Claude is working…
          </p>
        )}
      </div>
    </div>
  );
}
