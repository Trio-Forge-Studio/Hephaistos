import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { BranchReview, MapReview, Thread } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Box,
  PanelsTopLeft,
  CloudUpload,
  GitPullRequest,
  LoaderCircle,
  MapPinned,
  Pause,
  Play,
  RefreshCw,
  Square,
  TriangleAlert,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";

import {
  branchReviewAtom,
  closeStudioAtom,
  mapReviewAtom,
  openStudioAtom,
  reviewAtom,
  studioAtom,
} from "./atoms.ts";
import { Modal } from "./Dialogs.tsx";

const MapDialog = lazy(() => import("./MapDialog.tsx"));
const StoryDialog = lazy(() => import("./StoryDialog.tsx"));
const BranchDialog = lazy(() => import("./BranchDialog.tsx"));
const ReviewDialog = lazy(() => import("./ReviewDialog.tsx"));

export function ThreadTools({
  thread,
  running,
  pending,
  cleanupFailed,
  onPause,
  onResume,
  onError,
}: {
  readonly thread: Thread;
  readonly running: boolean | undefined;
  readonly pending: boolean;
  readonly cleanupFailed: boolean;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onError: (text: string) => void;
}) {
  const review = useAtomValue(reviewAtom(thread.id));
  const studio = useAtomValue(studioAtom);
  const host = AsyncResult.isSuccess(studio) ? studio.value : null;
  const open = useAtomSet(openStudioAtom(thread.id), { mode: "promiseExit" });
  const close = useAtomSet(closeStudioAtom(thread.id), { mode: "promiseExit" });
  const inspect = useAtomSet(branchReviewAtom(thread.id), { mode: "promiseExit" });
  const [warning, setWarning] = useState(false);
  const mapReview = useAtomSet(mapReviewAtom(thread.id), { mode: "promiseExit" });
  const [map, setMap] = useState<MapReview | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [storiesOpen, setStoriesOpen] = useState(false);
  const [branch, setBranch] = useState<BranchReview>();
  const [publishing, setPublishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmPause, setConfirmPause] = useState(false);
  const state = host?.sessions.find((entry) => entry.threadId === thread.id);
  const ready = state?.phase === "ready";
  const starting = state?.phase === "starting";
  const frozen = state?.phase === "unresponsive";
  const canClose = ready || frozen;
  const blocked = busy || pending || thread.paused;
  const askBeforePause = !host || running !== false || !!state;
  const requestPause = () => {
    if (askBeforePause) setConfirmPause(true);
    else onPause();
  };
  const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1) + " GiB";
  const memory = host
    ? [
        state?.memoryBytes ? gib(state.memoryBytes) + " used" : "",
        gib(host.availableBytes) + " free",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const status = AsyncResult.isSuccess(review) ? review.value : null;
  const published = status?.last;
  const reviewAction = status?.pending ? "Review " + status.pending.target : "Publish";
  const studioAction = canClose ? "Close Studio" : starting ? "Opening Studio…" : "Open Studio";
  const action = async <A,>(task: Promise<Exit.Exit<A, unknown>>) => {
    setBusy(true);
    onError("");
    const result = await task;
    setBusy(false);
    if (Exit.isFailure(result)) {
      const error = Cause.squash(result.cause);
      onError(error instanceof Error ? error.message : "The server did not respond.");
      return undefined;
    }
    return result.value;
  };
  return (
    <div className="thread-tools flex shrink-0 items-center gap-1.5">
      <button
        className={thread.paused ? "primary" : "toolbar"}
        aria-label={thread.paused ? "Resume thread" : "Pause thread"}
        title={thread.paused ? "Resume thread" : "Pause thread and release its Studio and compiler"}
        disabled={busy || pending}
        aria-haspopup={!thread.paused && askBeforePause ? "dialog" : undefined}
        onClick={thread.paused ? onResume : requestPause}
      >
        {thread.paused ? (
          <>
            <Play size={14} />
            <span>Resume</span>
          </>
        ) : (
          <Pause size={15} />
        )}
      </button>
      {thread.paused && cleanupFailed && (
        <button
          className="secondary"
          aria-label="Retry cleanup"
          title="Retry cleanup"
          disabled={busy || pending}
          aria-haspopup={askBeforePause ? "dialog" : undefined}
          onClick={requestPause}
        >
          <RefreshCw size={14} />
          <span>Retry cleanup</span>
        </button>
      )}
      {confirmPause && (
        <Modal
          open
          title={thread.paused ? "Retry cleanup?" : "Pause thread?"}
          icon={<Pause size={16} />}
          dismiss={() => setConfirmPause(false)}
        >
          <div className="space-y-4 p-5">
            <p>
              Pausing stops work in this thread and closes its Studio and compiler.
              {(state || !host) && " Save any unsaved Studio edits first."}
            </p>
            <p className="text-muted">
              Your conversation and worktree stay available. Resume to send the next message.
              {running !== false && " An interrupted turn won’t replay."}
            </p>
            <div className="flex justify-end gap-2">
              <button className="secondary" onClick={() => setConfirmPause(false)}>
                Cancel
              </button>
              <button
                className="primary"
                onClick={() => {
                  setConfirmPause(false);
                  onPause();
                }}
              >
                {thread.paused ? "Retry cleanup" : "Pause thread"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      <button
        className="toolbar"
        aria-label={studioAction}
        disabled={blocked || starting || !host}
        title={
          frozen
            ? "Studio is not responding. Close it and reopen it to recover."
            : ready
              ? "Rojo + companion ready · Rojo port " +
                state.port +
                " · Companion " +
                state.version +
                " · PID " +
                state.pid +
                " · " +
                memory
              : [studioAction, !state && host?.launchWarning, memory].filter(Boolean).join(" · ")
        }
        onClick={() => {
          if (!canClose && host?.launchWarning) {
            setWarning(true);
            return;
          }
          void action(canClose ? close(undefined) : open(false));
        }}
      >
        {starting ? (
          <LoaderCircle size={15} className="animate-spin" />
        ) : frozen ? (
          <TriangleAlert size={15} className="text-warning" />
        ) : ready ? (
          <Square size={14} />
        ) : (
          <Box size={15} className={host?.launchWarning ? "text-warning" : ""} />
        )}
        <span>
          {studioAction}
          {ready && state.memoryBytes ? " · " + gib(state.memoryBytes) : ""}
        </span>
        {ready && <span className="studio-ready" aria-label="Rojo + companion ready" />}
      </button>
      <button
        className="secondary"
        title="Stories"
        aria-label="Stories"
        aria-haspopup="dialog"
        disabled={blocked}
        onClick={() => setStoriesOpen(true)}
      >
        <PanelsTopLeft size={15} />
        <span>Stories</span>
      </button>
      {storiesOpen && !thread.paused && (
        <Suspense fallback={null}>
          <StoryDialog key={thread.id} threadId={thread.id} dismiss={() => setStoriesOpen(false)} />
        </Suspense>
      )}
      <button
        className={map ? "primary" : "secondary"}
        title={map ? (map.diff ? "Review " : "Capture ") + map.name : "Map edits"}
        aria-label="Map edits"
        disabled={blocked || frozen}
        onClick={async () => {
          const current = await action(mapReview({ type: "read" }));
          if (current !== undefined && (!current || !("warning" in current))) {
            setMap(current);
            setMapOpen(true);
          }
        }}
      >
        <MapPinned size={15} />
      </button>
      {mapOpen && !thread.paused && (
        <Suspense fallback={null}>
          <MapDialog
            threadId={thread.id}
            ready={ready}
            frozen={frozen}
            review={map}
            setReview={setMap}
            dismiss={() => setMapOpen(false)}
          />
        </Suspense>
      )}
      <button
        className="secondary"
        aria-label="Review branch"
        title="Review branch"
        disabled={busy}
        onClick={async () => {
          const result = await action(inspect(undefined));
          if (result) setBranch(result);
        }}
      >
        <GitPullRequest size={15} />
      </button>
      <button
        className={status?.pending ? "primary" : "secondary"}
        aria-label={reviewAction}
        title={
          published
            ? reviewAction + " · Last published to " + published.target + " v" + published.version
            : reviewAction
        }
        disabled={busy || AsyncResult.isInitial(review)}
        onClick={() => {
          if (!status) onError("Could not read the project’s publication history.");
          else setPublishing(true);
        }}
      >
        <CloudUpload size={15} />
        <span>
          {reviewAction}
          {!status?.pending && published && (
            <span className="ml-1.5 text-xs text-success">
              {published.target === "live" ? "Live" : "Staging"} v{published.version}
            </span>
          )}
        </span>
      </button>
      {warning && !thread.paused && (
        <Modal open title="Low memory" icon={<Box size={16} />} dismiss={() => setWarning(false)}>
          <div className="space-y-4 p-5">
            <p>
              {memory}. Studio can use another 3 GiB. Opening it now could slow down your computer.
            </p>
            <div className="flex justify-end gap-2">
              <button className="secondary" onClick={() => setWarning(false)}>
                Cancel
              </button>
              <button
                className="primary"
                onClick={() => {
                  setWarning(false);
                  void action(open(true));
                }}
              >
                Open anyway
              </button>
            </div>
          </div>
        </Modal>
      )}
      {branch && (
        <Suspense fallback={null}>
          <BranchDialog review={branch} dismiss={() => setBranch(undefined)} />
        </Suspense>
      )}
      {publishing && status && (
        <Suspense fallback={null}>
          <ReviewDialog threadId={thread.id} status={status} dismiss={() => setPublishing(false)} />
        </Suspense>
      )}
    </div>
  );
}
