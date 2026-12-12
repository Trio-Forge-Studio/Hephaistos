import { useAtomRefresh, useAtomSet } from "@effect/atom-react";
import type { MapAction, MapReview, ThreadId } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import { MapPinned } from "lucide-react";
import { useState } from "react";
import { Modal } from "./Dialogs.tsx";
import { changesAtom, mapReviewAtom } from "./atoms.ts";

export default function MapDialog({
  threadId,
  ready,
  frozen,
  review,
  setReview,
  dismiss,
}: {
  readonly threadId: ThreadId;
  readonly ready: boolean;
  readonly frozen: boolean;
  readonly review: MapReview | null;
  readonly setReview: (next: MapReview | null) => void;
  readonly dismiss: () => void;
}) {
  const update = useAtomSet(mapReviewAtom, { mode: "promiseExit" });
  const refresh = useAtomRefresh(changesAtom(threadId));
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const submit = async (action: MapAction) => {
    setBusy(true);
    setError("");
    setNotice("");
    const result = await update({ threadId, action });
    setBusy(false);
    if (Exit.isFailure(result)) {
      const reason = Cause.squash(result.cause);
      setError(reason instanceof Error ? reason.message : "The map review could not be updated.");
      return;
    }
    if (action.type === "apply") refresh();
    if (result.value && "warning" in result.value) {
      setError(result.value.warning);
      setReview(null);
      return;
    }
    if (action.type === "apply" && review) setNotice("Added " + review.path + " to this worktree.");
    if (action.type === "discard") setNotice("Review discarded. The Studio scene is unchanged.");
    setReview(result.value);
    setName("");
  };
  return (
    <Modal open wide busy={busy} title="Map edits" icon={<MapPinned size={16} />} dismiss={dismiss}>
      <div className="space-y-4 p-5">
        {notice && (
          <p role="status" className="text-success">
            {notice}
          </p>
        )}
        {frozen ? (
          <p role="alert" className="text-warning">
            Studio is not responding. Close this dialog, then close and reopen Studio to reconnect.
          </p>
        ) : review ? (
          <>
            <div className="flex items-center justify-between gap-3 font-mono text-xs">
              <span className="truncate">{review.path}</span>
              <span className="text-muted" title={review.revision}>
                Base {review.revision.slice(0, 8)}
              </span>
            </div>
            {review.diff ? (
              <pre className="max-h-[45vh] overflow-auto rounded-lg border border-line bg-canvas p-3 text-xs text-success select-text">
                {review.diff}
              </pre>
            ) : (
              <p>
                Add an anchored block Part named{" "}
                <strong className="select-text">{review.name}</strong> directly under{" "}
                <code>Workspace.Map</code> in this thread’s Studio. Leave the Part empty and capture
                it for review. Avoid tags, attributes, joints and custom physics.
              </p>
            )}
            {review.diff && ready && (
              <p className="text-xs text-muted">
                Once Rojo syncs this file, its copy replaces the captured block in Studio. You can
                undo that replacement in Studio.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void submit({ type: "discard", id: review.id })}
              >
                Discard review
              </button>
              {review.diff && ready && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void submit({ type: "capture", id: review.id })}
                >
                  Recapture
                </button>
              )}
              <button
                className="primary"
                disabled={busy || (!ready && !review.diff)}
                onClick={() =>
                  void submit({ type: review.diff ? "apply" : "capture", id: review.id })
                }
              >
                {busy ? "Working…" : review.diff ? "Apply to worktree" : "Capture part"}
              </button>
            </div>
          </>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && name.trim() && !busy) void submit({ type: "begin", name: name.trim() });
            }}
          >
            <p>
              Choose a new part name before adding a block to <code>Workspace.Map</code>. You’ll
              review the new file before it enters the worktree.
            </p>
            <label className="grid gap-2">
              Part name
              <input
                name="partName"
                placeholder="Pier"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={63}
                disabled={busy}
              />
            </label>
            <div className="flex justify-end">
              <button type="submit" className="primary" disabled={busy || !ready || !name.trim()}>
                Start capture
              </button>
            </div>
          </form>
        )}
        {!frozen && !ready && !review?.diff && (
          <p className="text-muted">
            {review
              ? "The original Studio session is unavailable. Discard this review to start again."
              : "Open Studio for this thread first."}
          </p>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
