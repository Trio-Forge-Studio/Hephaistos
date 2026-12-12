import { type Review, StagingResult } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import { CloudUpload } from "lucide-react";
import { useState } from "react";
import { Modal } from "./Dialogs.tsx";

export default function ReviewDialog({
  review,
  stale,
  dismiss,
  decline,
}: {
  readonly review: Review;
  readonly stale: boolean;
  readonly dismiss: () => void;
  readonly decline: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal
      title="Review staging publication"
      icon={<CloudUpload size={18} />}
      open
      dismiss={dismiss}
      busy={busy}
      wide
    >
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
          const { threadId, projectId, commit, requestId } = review;
          setBusy(true);
          setError("");
          try {
            const response = await window.hephaistos.acceptStaging({
              threadId,
              projectId,
              commit,
              requestId,
              universeId: field("universeId"),
              placeId: field("placeId"),
              apiKey: field("apiKey"),
            });
            const result = Schema.decodeUnknownSync(StagingResult)(response);
            if (result.ok) dismiss();
            else setError(result.message);
          } catch {
            setError("Could not confirm the upload. Check staging before retrying.");
          }
          setBusy(false);
        }}
      >
        <p className="font-mono text-xs break-all">{review.commit}</p>
        <pre className="max-h-52 overflow-auto rounded-md border border-line bg-canvas p-3 font-mono text-xs">
          {review.diff || "No changes since the base commit."}
        </pre>
        <p className="text-xs text-muted">
          No scenario verdicts or renders are attached to this commit.
        </p>
        <div className="flex gap-3">
          <label className="min-w-0 flex-1">
            Staging universe ID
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
            Staging place ID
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
          Open Cloud key
          <input
            type="password"
            autoComplete="off"
            name="apiKey"
            placeholder="Leave blank to use the saved key"
          />
        </label>
        <p className="text-xs text-muted">
          Use a key restricted to staging. After a successful upload, the desktop encrypts the key
          for this project.
        </p>
        {stale && (
          <p role="alert" className="text-warning">
            A newer request is available. Close this review and open the new one.
          </p>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="toolbar mr-auto" disabled={busy} onClick={decline}>
            Decline
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={dismiss}>
            Close
          </button>
          <button type="submit" className="primary" disabled={busy || stale}>
            {busy ? "Awaiting publication…" : "Confirm destination…"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
