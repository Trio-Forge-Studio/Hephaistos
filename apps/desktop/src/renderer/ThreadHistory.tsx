import { useMessages } from "./i18n/runtime.ts";
import { Popover } from "@base-ui/react/popover";
import { useAtomValue } from "@effect/atom-react";
import type { Project, StudioSession, Thread } from "@rofoundry/contracts";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  BookOpen,
  ChevronDown,
  CirclePause,
  CornerDownRight,
  History,
  LoaderCircle,
  Pause,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { studioAtom, threadActivityAtom } from "./atoms.ts";
import { ProjectArtwork } from "./ProjectArtwork.tsx";
import { ProjectMemory } from "./ProjectTools.tsx";
import { ProviderMark } from "./ProviderControls.tsx";
import { threadAge, threadDays } from "./threadRows.ts";
import "./thread-history.css";

type ThreadListProps = {
  readonly threads: readonly Thread[];
  readonly current: Thread | undefined;
  readonly onSelect: (thread: Thread) => void;
  readonly drafts?: ReactNode;
};

export function ThreadHistory({
  project,
  onProjects,
  ...list
}: ThreadListProps & {
  readonly project: Project;
  readonly onProjects: () => void;
}) {
  const messages = useMessages();
  const t = messages.threads;
  const [open, setOpen] = useState<"history" | "memory" | null>(null);
  const waiting = useAtomValue(threadActivityAtom, (state) =>
    AsyncResult.isSuccess(state) ? state.value.projects[project.id]?.waiting : undefined,
  );
  const approval = waiting ? t.waitingCount(waiting) : undefined;
  return (
    <>
      <Popover.Root
        open={open === "history"}
        onOpenChange={(next) => setOpen(next ? "history" : null)}
      >
        <Popover.Trigger
          className="toolbar"
          title={approval ? `${t.history} · ${approval}` : t.history}
          aria-label={t.history}
          aria-description={approval}
        >
          <History size={16} />
          {waiting ? (
            <span className="flex items-center gap-1 text-warning">
              <CirclePause size={14} />
              {waiting.toLocaleString(messages.tag)}
            </span>
          ) : (
            <ChevronDown size={13} />
          )}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner className="z-50" align="end" sideOffset={6}>
            <Popover.Popup className="thread-history" aria-label={t.history}>
              <nav aria-label={t.discussions}>
                <ThreadList {...list} close={() => setOpen(null)} />
                <div className="mx-2 mt-1.5 shrink-0 border-t border-sidebar-line py-1.5">
                  <button
                    className="row py-1.5 text-sidebar-muted hover:bg-selection hover:text-selection-ink"
                    onClick={() => setOpen("memory")}
                  >
                    <BookOpen size={15} />
                    {t.memory}
                  </button>
                </div>
                <ProjectArtwork
                  projectId={project.id}
                  onEdit={() => {
                    setOpen(null);
                    onProjects();
                  }}
                />
              </nav>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {open === "memory" && (
        <ProjectMemory
          projectId={project.id}
          threads={list.threads}
          dismiss={() => setOpen(null)}
        />
      )}
    </>
  );
}

function ThreadIcon({ thread }: { readonly thread: Thread }) {
  const t = useMessages().threads;
  const status = useAtomValue(threadActivityAtom, (state) =>
    AsyncResult.isSuccess(state) ? state.value.threads[thread.id] : undefined,
  );
  if (status === "waiting")
    return <CirclePause className="text-warning" size={14} aria-label={t.waiting} />;
  if (status === "working")
    return <LoaderCircle size={14} className="motion-safe:animate-spin" aria-label={t.working} />;
  return <ProviderMark id={thread.provider} size={14} />;
}

const studioPhasesAtom = studioAtom.pipe(
  Atom.map((host) =>
    AsyncResult.isSuccess(host)
      ? host.value.sessions.map(({ threadId, phase }) => ({ threadId, phase }))
      : [],
  ),
  Atom.withEquality(Equal.equals),
);

function StudioIndicator({ phase }: { readonly phase: StudioSession["phase"] }) {
  const t = useMessages().threads;
  if (phase === "unresponsive")
    return <TriangleAlert className="shrink-0" size={14} aria-label={t.unresponsive} />;
  if (phase === "starting")
    return <LoaderCircle size={14} className="motion-safe:animate-spin" aria-label={t.opening} />;
  return <span className="studio-ready shrink-0" title={t.active} />;
}

function ThreadList({
  threads,
  current,
  onSelect,
  drafts,
  close,
}: ThreadListProps & { close: () => void }) {
  const messages = useMessages();
  const t = messages.threads;
  const sessions = useAtomValue(studioPhasesAtom);
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const days = threadDays(threads, query, now, messages);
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
          aria-label={t.searchThreads}
          placeholder={t.findThread}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.stopPropagation();
              event.preventDefault();
              closeSearch();
            }
          }}
        />
        {query && (
          <button aria-label={t.clearSearch} onClick={closeSearch}>
            <X size={15} />
          </button>
        )}
      </div>
      <div
        className="thread-list"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("button")) close();
        }}
      >
        {!query && drafts}
        {Array.from(days, ([day, group]) => (
          <div key={day}>
            <h3>{day}</h3>
            {group.map((thread) => {
              const session = sessions.find((entry) => entry.threadId === thread.id);
              return (
                <button
                  key={thread.id}
                  title={thread.title}
                  aria-current={thread.id === current?.id}
                  onClick={() => onSelect(thread)}
                >
                  {thread.parentThreadId && (
                    <CornerDownRight className="shrink-0" size={13} aria-label={t.subagent} />
                  )}
                  {thread.paused ? (
                    <Pause size={14} aria-label={t.paused} />
                  ) : (
                    <ThreadIcon thread={thread} />
                  )}
                  <span className="truncate">{thread.title}</span>
                  {session && <StudioIndicator phase={session.phase} />}
                  <time
                    dateTime={thread.createdAt}
                    title={new Date(thread.createdAt).toLocaleString(messages.tag)}
                  >
                    {threadAge(thread.createdAt, now, messages)}
                  </time>
                </button>
              );
            })}
          </div>
        ))}
        {!days.size && <p>{threads.length ? t.noMatches : t.noThreads}</p>}
      </div>
    </>
  );
}
