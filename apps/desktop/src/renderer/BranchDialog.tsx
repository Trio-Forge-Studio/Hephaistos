import { useAtomRefresh, useAtomSet } from "@effect/atom-react";
import type { BranchReview } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import { GitMerge } from "lucide-react";
import { useState } from "react";
import { changesAtom, mergeBranchAtom } from "./atoms.ts";
import { Modal } from "./Dialogs.tsx";
import { ReviewDetails } from "./ReviewDetails.tsx";

export default function BranchDialog({
  review,
  dismiss,
}: {
  readonly review: BranchReview;
  readonly dismiss: () => void;
}) {
  const merge = useAtomSet(mergeBranchAtom, { mode: "promiseExit" });
  const { threadId, baseBranch, baseCommit, commit } = review;
  const refresh = useAtomRefresh(changesAtom(threadId));
  const [busy, setBusy] = useState(false);
  const [merged, setMerged] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal
      open
      wide
      busy={busy}
      title="Review branch"
      icon={<GitMerge size={17} />}
      dismiss={dismiss}
    >
      <div className="space-y-4 p-5">
        <p className="break-all">
          <strong>{review.branch}</strong> → <strong>{baseBranch}</strong>{" "}
          <code className="text-xs text-muted" title={baseCommit}>
            {baseCommit.slice(0, 8)}
          </code>
        </p>
        <ReviewDetails review={review} />
        {merged ? (
          <p role="status" className="text-success">
            Merged into {baseBranch} at {commit.slice(0, 8)}.
          </p>
        ) : (
          <p className="text-muted">
            {review.canMerge
              ? "Approve to fast-forward the local project branch to this commit."
              : review.reason}
          </p>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button className="secondary" disabled={busy} onClick={dismiss}>
            Close
          </button>
          {!merged && (
            <button
              className="primary"
              disabled={busy || !review.canMerge}
              onClick={async () => {
                setBusy(true);
                setError("");
                const result = await merge({ threadId, baseBranch, baseCommit, commit });
                setBusy(false);
                if (Exit.isFailure(result)) {
                  const reason = Cause.squash(result.cause);
                  setError(
                    reason instanceof Error
                      ? reason.message
                      : "The merge did not complete. Review the branch again.",
                  );
                  return;
                }
                setMerged(true);
                refresh();
              }}
            >
              {busy ? "Merging…" : "Approve and merge"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
