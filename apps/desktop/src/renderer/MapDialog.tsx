import { useMessages } from "./i18n/runtime.ts";
import { useAtomRefresh, useAtomSet } from "@effect/atom-react";
import type { MapAction, MapReview, ThreadId } from "@rofoundry/contracts";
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
  const t = useMessages();
  const update = useAtomSet(mapReviewAtom(threadId), { mode: "promiseExit" });
  const refresh = useAtomRefresh(changesAtom(threadId));
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const submit = async (action: MapAction) => {
    setBusy(true);
    setError("");
    setNotice("");
    const result = await update(action);
    setBusy(false);
    if (Exit.isFailure(result)) {
      const reason = Cause.squash(result.cause);
      setError(reason instanceof Error ? reason.message : t.projects.reviewError);
      return;
    }
    if (action.type === "apply") refresh();
    if (result.value && "warning" in result.value) {
      setError(result.value.warning);
      setReview(null);
      return;
    }
    if (action.type === "apply" && review) setNotice(t.projects.addedPath(review.path));
    if (action.type === "discard") setNotice(t.projects.discarded);
    setReview(result.value);
    setName("");
  };
  return (
    <Modal
      open
      wide
      busy={busy}
      title={t.projects.mapEdits}
      icon={<MapPinned size={16} />}
      dismiss={dismiss}
    >
      <div className="space-y-4 p-5">
        {notice && (
          <p role="status" className="text-success">
            {notice}
          </p>
        )}
        {frozen ? (
          <p role="alert" className="text-warning">
            {t.projects.frozen}
          </p>
        ) : review ? (
          <>
            <div className="flex items-center justify-between gap-3 font-mono text-xs">
              <span className="truncate">{review.path}</span>
              <span className="text-muted" title={review.revision}>
                {t.projects.base(review.revision.slice(0, 8))}
              </span>
            </div>
            {review.diff ? (
              <pre className="max-h-[45vh] overflow-auto rounded-lg border border-line bg-canvas p-3 text-xs text-success select-text">
                {review.diff}
              </pre>
            ) : (
              <p>
                {t.projects.addPart} <strong className="select-text">{review.name}</strong>{" "}
                {t.projects.under} <code>Workspace.Map</code> {t.projects.partHint}
              </p>
            )}
            {review.diff && ready && <p className="text-xs text-muted">{t.projects.sync}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void submit({ type: "discard", id: review.id })}
              >
                {t.projects.discard}
              </button>
              {review.diff && ready && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void submit({ type: "capture", id: review.id })}
                >
                  {t.projects.recapture}
                </button>
              )}
              <button
                className="primary"
                disabled={busy || (!ready && !review.diff)}
                onClick={() =>
                  void submit({ type: review.diff ? "apply" : "capture", id: review.id })
                }
              >
                {busy ? t.projects.working : review.diff ? t.projects.apply : t.projects.capture}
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
              {t.projects.chooseName} <code>Workspace.Map</code>. {t.projects.reviewHint}
            </p>
            <label className="grid gap-2">
              {t.projects.partName}
              <input
                name="partName"
                placeholder={t.projects.pier}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={63}
                disabled={busy}
              />
            </label>
            <div className="flex justify-end">
              <button type="submit" className="primary" disabled={busy || !ready || !name.trim()}>
                {t.projects.startCapture}
              </button>
            </div>
          </form>
        )}
        {!frozen && !ready && !review?.diff && (
          <p className="text-muted">
            {review ? t.projects.studioUnavailable : t.projects.openStudio}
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
