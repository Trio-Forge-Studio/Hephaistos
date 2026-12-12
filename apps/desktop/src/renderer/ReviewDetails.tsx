import { useAtomValue } from "@effect/atom-react";
import type { BranchReview, Review, ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Image } from "lucide-react";
import { useMemo, useState } from "react";
import { reviewCaptureAtom } from "./atoms.ts";
import { Diff } from "./Diff.tsx";

function Capture({
  threadId,
  commit,
  round,
  name,
}: {
  readonly threadId: ThreadId;
  readonly commit: string;
  readonly round: string;
  readonly name: string;
}) {
  const source = useMemo(
    () => reviewCaptureAtom({ threadId, commit, round, name }),
    [threadId, commit, round, name],
  );
  const result = useAtomValue(source);
  if (AsyncResult.isFailure(result))
    return (
      <p role="alert" className="text-warning">
        Screenshot unavailable. Run this scenario again.
      </p>
    );
  if (!AsyncResult.isSuccess(result)) return <p role="status">Loading screenshot…</p>;
  return (
    <img
      className="w-full rounded-md border border-line"
      alt={name}
      src={"data:image/png;base64," + result.value}
    />
  );
}

export function ReviewDetails({ review }: { readonly review: Review | BranchReview }) {
  const [capture, setCapture] = useState<{ round: string; name: string }>();
  const { threadId, commit, diff, evidence } = review;
  return (
    <>
      <p className="font-mono text-xs break-all select-text">{commit}</p>
      <div
        aria-label="Commit diff"
        className="max-h-60 overflow-auto rounded-md border border-line bg-canvas p-3 font-mono text-xs leading-5"
      >
        {diff ? <Diff text={diff} /> : "No changes since the base commit."}
      </div>
      <section className="space-y-2 text-xs" aria-label="Playtest evidence">
        <h3 className="font-semibold">Playtest evidence</h3>
        {evidence.length === 0 && (
          <p className="text-warning">
            No verdicts or screenshots for this commit. Run a scenario on the clean thread branch to
            attach evidence.
          </p>
        )}
        {evidence.map(({ round, scenario, verdict, recordedAt, reasons, screenshots }) => (
          <div key={round} className="space-y-2 rounded-md border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong
                className={
                  verdict === "PASS"
                    ? "text-success"
                    : verdict === "FAIL"
                      ? "text-danger"
                      : "text-warning"
                }
              >
                {verdict}
              </strong>
              <span className="break-all">{scenario}</span>
              <time className="ml-auto text-muted" dateTime={recordedAt}>
                {new Date(recordedAt).toLocaleString()}
              </time>
            </div>
            {reasons.map(({ code, message }) => (
              <p key={code + message} className="break-words select-text">
                <code>{code}</code> · {message}
              </p>
            ))}
            {screenshots.length === 0 ? (
              <p className="text-warning">No screenshots available.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {screenshots.map((name) => {
                  const selected = capture?.round === round && capture.name === name;
                  return (
                    <button
                      key={name}
                      type="button"
                      className="toolbar max-w-full aria-pressed:bg-raised aria-pressed:text-ink"
                      aria-pressed={selected}
                      onClick={() => setCapture(selected ? undefined : { round, name })}
                    >
                      <Image size={14} />
                      <span className="truncate">{name}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {capture?.round === round && (
              <Capture threadId={threadId} commit={commit} {...capture} />
            )}
          </div>
        ))}
      </section>
    </>
  );
}
