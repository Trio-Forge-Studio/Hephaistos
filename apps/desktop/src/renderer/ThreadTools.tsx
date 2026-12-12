import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type Review, type Thread } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Box, CloudUpload, LoaderCircle, Square } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import {
  closeStudioAtom,
  openStudioAtom,
  requestReviewAtom,
  declineReviewAtom,
  reviewAtom,
  studioAtom,
} from "./atoms.ts";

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
  const [dialog, setDialog] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const decline = useAtomSet(declineReviewAtom, { mode: "promiseExit" });
  const state = AsyncResult.isSuccess(studio) ? studio.value : null;
  const mine = state?.threadId === thread.id;
  const ready = mine && state.phase === "ready";
  const starting = mine && state.phase === "starting";
  const report = AsyncResult.isSuccess(review) ? review.value.pending : null;
  const published = AsyncResult.isSuccess(review) ? review.value.last : null;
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
    <div className="flex shrink-0 items-center gap-2">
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
      {ready && (
        <span
          className="text-xs text-success"
          title={
            "Rojo port " + state.port + " · Companion " + state.version + " · PID " + state.pid
          }
        >
          Rojo + companion ready
        </span>
      )}
      <button
        className="secondary"
        disabled={busy || starting || !!(state && !mine)}
        onClick={() => void action(ready ? close(thread.id) : open(thread.id))}
      >
        {starting ? (
          <LoaderCircle size={15} className="animate-spin" />
        ) : ready ? (
          <Square size={14} />
        ) : (
          <Box size={15} />
        )}
        {ready
          ? "Close Studio"
          : starting
            ? "Opening Studio…"
            : state && !mine
              ? "Studio in another thread"
              : "Open Studio"}
      </button>
      <button
        className={report ? "primary" : "secondary"}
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
        <CloudUpload size={15} />
        {report ? "Review staging" : "Request review"}
      </button>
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
