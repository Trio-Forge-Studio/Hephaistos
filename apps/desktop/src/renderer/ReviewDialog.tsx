import { useAtomSet } from "@effect/atom-react";
import {
  type Publication,
  type PublishTarget,
  PublishResult,
  type Review,
  type ReviewStatus,
  type ThreadId,
} from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { CloudUpload } from "lucide-react";
import { useState } from "react";
import { declineReviewAtom, requestReviewAtom } from "./atoms.ts";
import { Modal } from "./Dialogs.tsx";
import { ReviewDetails } from "./ReviewDetails.tsx";

const label = (target: PublishTarget) => (target === "live" ? "Live" : "Staging");

function History({ history }: { readonly history: readonly Publication[] }) {
  return (
    <section aria-label="Publication history" className="space-y-2">
      <h3 className="font-semibold">Project publications</h3>
      {history.length === 0 ? (
        <p className="text-muted">No versions published yet.</p>
      ) : (
        <ol className="max-h-[42vh] divide-y divide-line overflow-y-auto rounded-lg border border-line text-xs select-text">
          {history.map((entry) => (
            <li key={entry.id} className="space-y-1 px-3 py-2.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <strong className={entry.target === "live" ? "text-success" : ""}>
                  {label(entry.target)} v{entry.version}
                </strong>
                <span className="break-all">Accepted by {entry.acceptedBy}</span>
                <time dateTime={entry.acceptedAt} className="ml-auto text-muted">
                  {new Date(entry.acceptedAt).toLocaleString()}
                </time>
              </div>
              <p className="font-mono break-all">{entry.commit}</p>
              <p className="text-muted">
                Universe {entry.universeId} · Place {entry.placeId}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function promotionHint(entry: Publication | null, threadId: ThreadId) {
  if (!entry) return "Publish to staging first. Live requires a second approval.";
  if (entry.target === "live")
    return "The last staged build is live. Stage a new version to publish again.";
  if (!entry.artifactSha256) return "Stage a new build to make it available for live publication.";
  if (entry.threadId !== threadId)
    return "Open the thread that published staging v" + entry.version + " to promote it.";
  return null;
}

export default function ReviewDialog({
  threadId,
  status,
  dismiss,
}: {
  readonly threadId: ThreadId;
  readonly status: ReviewStatus;
  readonly dismiss: () => void;
}) {
  const request = useAtomSet(requestReviewAtom, { mode: "promiseExit" });
  const decline = useAtomSet(declineReviewAtom, { mode: "promiseExit" });
  const [review, setReview] = useState<Review | null>(status.pending);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { last, pending } = status;
  const hint = promotionHint(last, threadId);
  const stale = review && pending?.requestId !== review.requestId;
  const run = async <A,>(task: Promise<Exit.Exit<A, unknown>>, update: (value: A) => void) => {
    setBusy(true);
    setError("");
    setNotice("");
    const result = await task;
    setBusy(false);
    if (Exit.isFailure(result)) {
      const reason = Cause.squash(result.cause);
      setError(reason instanceof Error ? reason.message : "The server did not respond.");
      return;
    }
    update(result.value);
  };
  return (
    <Modal
      title={review ? "Review " + review.target + " publication" : "Publish to Roblox"}
      icon={<CloudUpload size={18} />}
      open
      wide
      dismiss={dismiss}
      busy={busy}
    >
      {review ? (
        <form
          className="space-y-4 p-5"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || stale) return;
            const fields = new FormData(event.currentTarget);
            const field = (name: string) => {
              const value = fields.get(name);
              return typeof value === "string" ? value.trim() : "";
            };
            const { projectId, commit, requestId, target } = review;
            setBusy(true);
            setError("");
            try {
              const response = await window.hephaistos.acceptPublication({
                threadId,
                projectId,
                commit,
                requestId,
                target,
                universeId: field("universeId"),
                placeId: field("placeId"),
                apiKey: field("apiKey"),
              });
              const result = Schema.decodeUnknownSync(PublishResult)(response);
              if (result.ok) {
                setReview(null);
                setNotice(
                  label(target) +
                    " v" +
                    result.version +
                    " published from " +
                    commit.slice(0, 8) +
                    ".",
                );
              } else setError(result.message);
            } catch {
              setError("Could not confirm the upload. Check " + target + " before retrying.");
            }
            setBusy(false);
          }}
        >
          {review.target === "live" && (
            <p className="text-warning">
              Promoting staging v{review.stagingVersion} to live. This uploads the same build to the
              place players use.
            </p>
          )}
          <ReviewDetails review={review} />
          <div className="flex gap-3">
            <label className="min-w-0 flex-1">
              {label(review.target)} universe ID
              <input
                name="universeId"
                inputMode="numeric"
                pattern="[1-9][0-9]{0,18}"
                defaultValue={review.universeId}
                readOnly={!!review.universeId}
                required
              />
            </label>
            <label className="min-w-0 flex-1">
              {label(review.target)} place ID
              <input
                name="placeId"
                inputMode="numeric"
                pattern="[1-9][0-9]{0,18}"
                defaultValue={review.placeId}
                readOnly={!!review.placeId}
                required
              />
            </label>
          </div>
          <label className="block">
            Project Open Cloud key
            <input
              type="password"
              autoComplete="off"
              name="apiKey"
              placeholder={
                last ? "Leave blank to reuse the saved key" : "Enter your Open Cloud key"
              }
            />
          </label>
          <p className="text-xs text-muted">
            Use one key with <code>universe:publish</code> access to staging and live. After a
            successful upload, this desktop encrypts the key for this project and replaces any
            previous key.
          </p>
          {stale && !busy && (
            <p role="alert" className="text-warning">
              This review expired. Return to publications to see the latest status.
            </p>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {!stale && (
              <button
                type="button"
                className="toolbar mr-auto"
                disabled={busy}
                onClick={() =>
                  void run(decline({ threadId, requestId: review.requestId }), () =>
                    setReview(null),
                  )
                }
              >
                Decline
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setError("");
                setReview(null);
              }}
            >
              Publications
            </button>
            <button type="submit" className="primary" disabled={busy || !!stale}>
              {busy ? "Awaiting publication…" : "Confirm " + review.target + "…"}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-5 p-5">
          {notice && (
            <p role="status" className="text-success">
              {notice}
            </p>
          )}
          <div className="space-y-3">
            {pending ? (
              <button
                className="primary"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setReview(pending);
                }}
              >
                Review {pending.target}
              </button>
            ) : (
              <>
                <p>
                  {hint ??
                    "Promote staging v" +
                      last?.version +
                      " to live or stage this thread’s current commit."}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={hint ? "primary" : "secondary"}
                    disabled={busy}
                    onClick={() => void run(request({ threadId, target: "staging" }), setReview)}
                  >
                    Review staging
                  </button>
                  <button
                    className={hint ? "secondary" : "primary"}
                    disabled={busy || !!hint}
                    onClick={() => void run(request({ threadId, target: "live" }), setReview)}
                  >
                    Promote to live
                  </button>
                </div>
              </>
            )}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
          </div>
          <History history={status.history} />
        </div>
      )}
    </Modal>
  );
}
