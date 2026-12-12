import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type MapReview, type Review, type Thread } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Box, GitPullRequest, LoaderCircle, MapPinned, Square } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import {
  closeStudioAtom,
  mapReviewAtom,
  openStudioAtom,
  requestReviewAtom,
  declineReviewAtom,
  reviewAtom,
  studioAtom,
} from "./atoms.ts";
import { Modal } from "./Dialogs.tsx";

const MapDialog = lazy(() => import("./MapDialog.tsx"));
const ReviewDialog = lazy(() => import("./ReviewDialog.tsx"));

export function ThreadTools({
  thread,
  onError,
}: {
  readonly thread: Thread;
  readonly onError: (text: string) => void;
}) {
  const studio = useAtomValue(studioAtom);
  const review = useAtomValue(reviewAtom(thread.id));
  const open = useAtomSet(openStudioAtom, { mode: "promiseExit" });
  const close = useAtomSet(closeStudioAtom, { mode: "promiseExit" });
  const request = useAtomSet(requestReviewAtom, { mode: "promiseExit" });
  const [warning, setWarning] = useState(false);
  const mapReview = useAtomSet(mapReviewAtom, { mode: "promiseExit" });
  const [map, setMap] = useState<MapReview | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [dialog, setDialog] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const decline = useAtomSet(declineReviewAtom, { mode: "promiseExit" });
  const host = AsyncResult.isSuccess(studio) ? studio.value : null;
  const state = host?.sessions.find((entry) => entry.threadId === thread.id);
  const ready = state?.phase === "ready";
  const starting = state?.phase === "starting";
  const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1) + " GiB";
  const memory = host
    ? [
        state?.memoryBytes ? gib(state.memoryBytes) + " used" : "",
        gib(host.availableBytes) + " free",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const report = AsyncResult.isSuccess(review) ? review.value.pending : null;
  const published = AsyncResult.isSuccess(review) ? review.value.last : null;
  const reviewAction = report ? "Review staging" : "Request review";
  const studioAction = ready ? "Close Studio" : starting ? "Opening Studio…" : "Open Studio";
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
      {published && (
        <span
          className="text-xs text-success"
          title={
            published.commit +
            " · Place " +
            published.placeId +
            " · " +
            new Date(published.acceptedAt).toLocaleString()
          }
        >
          Staging v{published.version}
        </span>
      )}
      <button
        className="toolbar"
        aria-label={studioAction}
        disabled={busy || starting}
        title={
          ready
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
          if (!ready && host?.launchWarning) {
            setWarning(true);
            return;
          }
          void action(
            ready ? close(thread.id) : open({ threadId: thread.id, confirmLowMemory: false }),
          );
        }}
      >
        {starting ? (
          <LoaderCircle size={15} className="animate-spin" />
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
        className={map ? "primary" : "secondary"}
        title={map ? (map.diff ? "Review " : "Capture ") + map.name : "Map edits"}
        aria-label="Map edits"
        disabled={busy}
        onClick={async () => {
          const current = await action(
            mapReview({ threadId: thread.id, action: { type: "read" } }),
          );
          if (current !== undefined && (!current || !("warning" in current))) {
            setMap(current);
            setMapOpen(true);
          }
        }}
      >
        <MapPinned size={15} />
      </button>
      {mapOpen && (
        <Suspense fallback={null}>
          <MapDialog
            threadId={thread.id}
            ready={ready}
            review={map}
            setReview={setMap}
            dismiss={() => setMapOpen(false)}
          />
        </Suspense>
      )}
      <button
        className={report ? "primary" : "secondary"}
        aria-label={reviewAction}
        title={reviewAction}
        disabled={busy}
        onClick={async () => {
          if (report) {
            setDialog(report);
            return;
          }
          const latest = await action(request(thread.id));
          if (latest) {
            setDialog(latest);
          }
        }}
      >
        <GitPullRequest size={15} />
        <span>{reviewAction}</span>
      </button>
      {warning && (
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
                  void action(open({ threadId: thread.id, confirmLowMemory: true }));
                }}
              >
                Open anyway
              </button>
            </div>
          </div>
        </Modal>
      )}
      {dialog && (
        <Suspense fallback={null}>
          <ReviewDialog
            review={dialog}
            stale={!!report && report.requestId !== dialog.requestId}
            dismiss={() => setDialog(undefined)}
            decline={() =>
              void action(decline({ threadId: thread.id, requestId: dialog.requestId })).then(() =>
                setDialog(undefined),
              )
            }
          />
        </Suspense>
      )}
    </div>
  );
}
