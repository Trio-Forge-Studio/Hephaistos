import { useAtomValue } from "@effect/atom-react";
import type { BranchReview, Review, ReviewEvidence, ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Download, Film, Image, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { reviewCaptureAtom, reviewFilmAtom } from "./atoms.ts";
import { Diff } from "./Diff.tsx";

function screenshotLabel(name: string, players: number | undefined) {
  return players === 2 ? name.replace(/^p([12])-/, "Player $1 · ") : name;
}

function Capture({
  threadId,
  commit,
  round,
  name,
  players,
}: {
  readonly threadId: ThreadId;
  readonly commit: string;
  readonly round: string;
  readonly name: string;
  readonly players: number | undefined;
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
      alt={screenshotLabel(name, players)}
      src={"data:image/png;base64," + result.value}
    />
  );
}

export function ReviewFilm({
  threadId,
  commit,
  round,
  scenario,
  film,
}: {
  readonly threadId: ThreadId;
  readonly commit: string;
  readonly round: string;
  readonly scenario: string;
  readonly film: NonNullable<ReviewEvidence["film"]>;
}) {
  const source = useMemo(
    () => reviewFilmAtom({ threadId, commit, round }),
    [threadId, commit, round],
  );
  const result = useAtomValue(source);
  const [unplayable, setUnplayable] = useState(false);
  if (AsyncResult.isFailure(result))
    return (
      <p role="alert" className="text-warning">
        Film unavailable. Run this scenario again.
      </p>
    );
  if (!AsyncResult.isSuccess(result)) return <p role="status">Loading film…</p>;
  return (
    <figure className="space-y-2">
      {unplayable ? (
        <p role="alert" className="text-warning">
          Couldn’t play the film here. Download it to watch in a video player.
        </p>
      ) : (
        <video
          controls
          muted
          playsInline
          aria-label={scenario + " film, player " + film.player}
          width={film.width}
          height={film.height}
          className="max-h-[45vh] w-full rounded-md bg-black"
          src={result.value}
          onError={() => setUnplayable(true)}
        />
      )}
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted">
          {film.width} × {film.height} · {film.frames} captured frames · No audio
        </span>
        <a
          className="inline-flex items-center gap-1 underline"
          href={result.value}
          download={scenario + "-p" + film.player + "-" + round + ".mp4"}
        >
          <Download size={14} /> Download MP4
        </a>
      </figcaption>
    </figure>
  );
}

export function ReviewDetails({ review }: { readonly review: Review | BranchReview }) {
  const [capture, setCapture] = useState<{ round: string; name?: string }>();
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
        {evidence.map(
          ({
            round,
            scenario,
            players,
            film,
            device,
            profile,
            verdict,
            recordedAt,
            reasons,
            screenshots,
          }) => (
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
                {players === 2 && (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <Users size={14} />2 players
                  </span>
                )}
                {device && (
                  <span className="text-muted">
                    {device}
                    {profile && ` · ${profile.name} (${profile.width} × ${profile.height})`}
                  </span>
                )}
                <time className="ml-auto text-muted" dateTime={recordedAt}>
                  {new Date(recordedAt).toLocaleString()}
                </time>
              </div>
              {reasons.map(({ code, message }) => (
                <p key={code + message} className="break-words select-text">
                  <code>{code}</code> · {message}
                </p>
              ))}
              {screenshots.length === 0 && !film ? (
                <p className="text-warning">No screenshots available.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {film && (
                    <button
                      type="button"
                      className="toolbar aria-pressed:bg-raised aria-pressed:text-ink"
                      aria-pressed={capture?.round === round && !capture.name}
                      onClick={() =>
                        setCapture(
                          capture?.round === round && !capture.name ? undefined : { round },
                        )
                      }
                    >
                      <Film size={14} />
                      Film{players === 2 ? " · Player " + film.player : ""} ·{" "}
                      {film.durationMs / 1000} s
                    </button>
                  )}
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
                        <span className="truncate">{screenshotLabel(name, players)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {capture?.round === round &&
                (capture.name ? (
                  <Capture
                    threadId={threadId}
                    commit={commit}
                    round={round}
                    name={capture.name}
                    players={players}
                  />
                ) : (
                  film && (
                    <ReviewFilm
                      threadId={threadId}
                      commit={commit}
                      round={round}
                      scenario={scenario}
                      film={film}
                    />
                  )
                ))}
            </div>
          ),
        )}
      </section>
    </>
  );
}
