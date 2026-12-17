import { useMessages, type Messages } from "./i18n/runtime.ts";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  threadMentions,
  type Message,
  type PermissionMode,
  type ProjectId,
  type ThreadHistory,
  type ThreadId,
} from "@rofoundry/contracts";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Brain,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  FilePenLine,
  FileText,
  Hammer,
  Info,
  Search,
  Terminal,
} from "lucide-react";
import { memo, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { conversationAtom, readHistoryAtom, threadsAtom } from "./atoms.ts";
import { openPanel, projectPanels } from "./drafts.ts";
import { MarkdownReply } from "./MarkdownReply.tsx";
import { MessageText } from "./FileChip.tsx";
import { modes } from "./permissionModes.ts";
import { ProviderMark } from "./ProviderControls.tsx";
import {
  describeActivity,
  messageRows,
  type ActionLabel,
  type StandaloneMessage,
} from "./threadRows.ts";
import { formatCost, usageLabel } from "./threadUsage.ts";

const icons = {
  command: Terminal,
  file: FilePenLine,
  edit: FilePenLine,
  read: FileText,
  search: Search,
  tool: Hammer,
};

function ToolLabel({ kind, text, running }: ActionLabel & { running: boolean }) {
  const Icon = icons[kind];
  return (
    <>
      <Icon size={15} />
      <span className={running ? "tool-label running" : "tool-label"}>{text}</span>
    </>
  );
}

function toolName(event: Message, t: Messages["threads"]) {
  if (event.kind === "tool") {
    if (event.text === "Run command") return t.runCommand;
    if (event.text === "Edit files") return t.editFiles;
  }
  return event.text;
}

function noticeLabel(text: string, t: Messages["threads"]) {
  switch (text) {
    case "Turn stopped.":
      return t.turnStopped;
    case "The server stopped before this turn finished.":
      return t.serverStopped;
    case "This turn is still running.":
      return t.running;
    case "Continuing after the server restarted.":
      return t.continuing;
    case "Asset staged for review.":
      return t.assetStaged;
  }
  const memory = "Project memory updated · ";
  if (text.startsWith(memory)) return t.memoryUpdated(text.slice(memory.length));
  const source = "Studio source SHA-256 ";
  if (text.startsWith(source)) return t.studioSource(text.slice(source.length));
  if (text.startsWith("Playtest ")) {
    const [scenario, ...details] = text.slice("Playtest ".length).split(" · ");
    const labels = details.map((detail) => {
      switch (detail) {
        case "phone":
        case "tablet":
          return t.device[detail];
        case "2 players":
          return t.twoPlayers;
        case "MP4 saved":
          return t.mp4Saved;
        case "PASS":
        case "FAIL":
        case "INCONCLUSIVE":
          return t.verdict[detail];
        default:
          return detail;
      }
    });
    return [t.playtest(scenario ?? ""), ...labels].join(" · ");
  }
  return text;
}

function ToolDetail({ event }: { readonly event: Message }) {
  const name = toolName(event, useMessages().threads);
  return <pre title={name}>{event.detail || name}</pre>;
}

const ActivityItem = memo(function ActivityItem({
  event,
  ...action
}: ActionLabel & { readonly event: Message; readonly running: boolean }) {
  const t = useMessages().threads;
  const label = <ToolLabel {...action} />;
  return (
    <li data-message>
      {event.detail || event.kind === "file" ? (
        <details>
          <summary>
            {label}
            <ChevronRight size={13} />
          </summary>
          <ToolDetail event={event} />
        </details>
      ) : (
        <div title={toolName(event, t)}>{label}</div>
      )}
    </li>
  );
});

function Activity({
  events,
  activeToolIds,
}: {
  readonly events: readonly Message[];
  readonly activeToolIds: readonly string[];
}) {
  const messages = useMessages();
  const { items, title } = describeActivity(events, activeToolIds, messages);
  const single = events.length === 1 ? events[0] : undefined;
  return (
    <details className="thread-activity" data-message={single ? "" : undefined}>
      <summary>
        <ToolLabel {...title} />
        {title.running && !single && (
          <span className="tool-count">{messages.threads.actionCount(items.length)}</span>
        )}
        <ChevronRight size={13} />
      </summary>
      {single ? (
        <ToolDetail event={single} />
      ) : (
        <ul>
          {items.map((item) => (
            <ActivityItem key={item.event.id} {...item} />
          ))}
        </ul>
      )}
    </details>
  );
}

const ActivityGroup = memo(
  Activity,
  (previous, next) =>
    previous.events.length === next.events.length &&
    previous.events.every(
      (event, i) =>
        event === next.events[i] &&
        previous.activeToolIds.includes(event.id) === next.activeToolIds.includes(event.id),
    ),
);

function Reply({
  text,
  streaming = false,
  animate = false,
}: {
  readonly text: string;
  readonly streaming?: boolean;
  readonly animate?: boolean;
}) {
  return (
    <div data-message data-streaming={animate ? "" : undefined} className="thread-reply">
      <MarkdownReply text={text} streaming={streaming} />
    </div>
  );
}

function Sender({ projectId, id }: { projectId: ProjectId; id: ThreadId }) {
  const t = useMessages().threads;
  const sender = useAtomValue(threadsAtom(projectId), (state) =>
    AsyncResult.isSuccess(state) ? state.value.find((thread) => thread.id === id) : undefined,
  );
  const select = useAtomSet(projectPanels(projectId));
  return (
    <button
      type="button"
      className="mb-1 flex max-w-full items-center gap-1.5 text-xs font-medium hover:underline"
      disabled={!sender}
      title={t.openSender(id)}
      onClick={() => sender && select((state) => state && openPanel(state, sender.id))}
    >
      {sender && <ProviderMark id={sender.provider} size={13} />}
      <span className="truncate">{t.from(sender?.title ?? id)}</span>
    </button>
  );
}

function UserText({ projectId, text }: { projectId: ProjectId; text: string }) {
  const t = useMessages().threads;
  const threads = useAtomValue(threadsAtom(projectId), (state) =>
    AsyncResult.isSuccess(state) ? state.value : undefined,
  );
  const select = useAtomSet(projectPanels(projectId));
  const parts: ReactNode[] = [];
  let start = 0;
  for (const {
    index,
    length,
    threads: [thread],
  } of threadMentions(text, threads ?? [])) {
    if (!thread) continue;
    parts.push(
      <MessageText key={start} text={text.slice(start, index)} />,
      <button
        key={index}
        type="button"
        className="thread-mention hover:underline"
        title={t.openThread(thread.id)}
        onClick={() => select((state) => state && openPanel(state, thread.id))}
      >
        {text.slice(index, index + length)}
      </button>,
    );
    start = index + length;
  }
  return [...parts, <MessageText key={start} text={text.slice(start)} />];
}

const MessageRow = memo(function MessageRow({
  message,
  projectId,
}: {
  readonly message: StandaloneMessage;
  readonly projectId: ProjectId;
}) {
  const messages = useMessages();
  const t = messages.threads;
  const { kind, text } = message;
  switch (kind) {
    case "user":
      return (
        <p
          data-message
          className="thread-user relative ml-auto w-fit max-w-4/5 rounded-2xl bg-bubble p-3 leading-relaxed text-bubble-ink"
        >
          {message.senderThreadId ? (
            <Sender projectId={projectId} id={message.senderThreadId} />
          ) : (
            <span className="sr-only">{t.you} </span>
          )}
          <UserText projectId={projectId} text={text} />
        </p>
      );
    case "assistant":
      return <Reply text={text} />;
    case "usage":
      return (
        <p data-message className="thread-note">
          {message.usage
            ? t.turn + " · " + usageLabel(message.usage, true, messages)
            : text === "Turn usage"
              ? t.usage
              : text}
        </p>
      );
    case "cost":
      return (
        <p data-message className="thread-note">
          {t.turnCost} ·{" "}
          {/^\$\d+(?:\.\d+)?$/.test(text) ? formatCost(Number(text.slice(1)), messages.tag) : text}
        </p>
      );
    case "error":
      return (
        <p data-message className="thread-note text-danger">
          <CircleAlert size={15} aria-label={t.error} />
          {text}
        </p>
      );
    default:
      return text === "Build passed." ? (
        <p data-message className="thread-note text-success">
          <CircleCheck size={15} />
          {t.buildPassed}
        </p>
      ) : (
        <p data-message className="thread-note">
          <Info size={15} aria-label={t.hub} />
          {noticeLabel(text, t)}
        </p>
      );
  }
});
const historyPage = 80;
const nearBottom = (view: HTMLDivElement) =>
  view.scrollHeight - view.scrollTop - view.clientHeight < 60;

const History = memo(
  function History({
    messages,
    activeToolIds,
    projectId,
    older,
    start,
    end,
  }: {
    readonly messages: readonly Message[];
    readonly activeToolIds: readonly string[];
    readonly projectId: ProjectId;
    readonly older: readonly Message[] | undefined;
    readonly start: number;
    readonly end: number;
  }) {
    const recent = messages.slice(start, end);
    return messageRows(older ? older.concat(recent) : recent).map((message) =>
      message.kind === "activity" ? (
        <ActivityGroup key={message.id} events={message.events} activeToolIds={activeToolIds} />
      ) : (
        <MessageRow projectId={projectId} key={message.id} message={message} />
      ),
    );
  },
  (previous, next) =>
    previous.older === next.older &&
    previous.activeToolIds.length === next.activeToolIds.length &&
    previous.activeToolIds.every((id, i) => id === next.activeToolIds[i]) &&
    previous.start === next.start &&
    previous.end === next.end &&
    previous.messages[previous.end - 1] === next.messages[next.end - 1],
);

export function Timeline({
  threadId,
  projectId,
  mode,
  working,
  pinnedRef,
}: {
  readonly mode: PermissionMode;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly working: boolean;
  readonly pinnedRef: RefObject<boolean>;
}) {
  const t = useMessages().threads;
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
    const dock = view.nextElementSibling;
    const resize = new ResizeObserver((entries) => {
      const size = entries.find((entry) => entry.target === dock)?.borderBoxSize[0];
      if (size) view.style.setProperty("--dock-height", size.blockSize + "px");
      if (pinnedRef.current) view.scrollTop = view.scrollHeight;
    });
    const onToggle = ({ target }: Event) => {
      if (!(target instanceof HTMLDetailsElement) || !target.closest(".thread-activity")) return;
      if (target.open) target.scrollIntoView({ block: "nearest" });
      pinnedRef.current = nearBottom(view);
    };
    view.addEventListener("toggle", onToggle, true);
    if (dock) resize.observe(dock, { box: "border-box" });
    resize.observe(view);
    resize.observe(content.current);
    return () => {
      view.removeEventListener("toggle", onToggle, true);
      resize.disconnect();
    };
  }, [pinnedRef]);
  return (
    <div
      role="log"
      ref={viewport}
      className="thread-log min-h-0 flex-1 overflow-y-auto overscroll-contain"
      onScroll={(event) => {
        const view = event.currentTarget;
        pinnedRef.current = nearBottom(view);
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
                {loading ? t.loadingMessages : failed ? t.retryMessages : t.showMessages}
              </button>
            )}
            <History
              projectId={projectId}
              messages={messages}
              activeToolIds={working ? conversation.activeToolIds : []}
              older={older?.messages}
              start={start}
              end={latest.kind === "assistant" ? messages.length - 1 : messages.length}
            />
            {latest.kind === "assistant" && (
              <Reply
                key={latest.id}
                text={latest.text}
                streaming={working}
                animate={working && latest !== messageAtOpen}
              />
            )}
          </>
        ) : (
          <div className="thread-reply">
            <p>{t.empty}</p>
            <p className="text-xs text-muted">
              {modes[mode].label} · {modes[mode].description}
            </p>
          </div>
        )}
        {working && !conversation?.activeToolIds.length && (
          <p className="thread-thinking" role="status">
            <Brain size={15} /> {t.thinking}
          </p>
        )}
      </div>
    </div>
  );
}
