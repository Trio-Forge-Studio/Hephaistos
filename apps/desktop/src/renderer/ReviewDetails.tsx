import { useMessages, type Messages } from "./i18n/runtime.ts";
import { useAtomValue } from "@effect/atom-react";
import type { BranchReview, Review, ReviewEvidence, ThreadId } from "@rofoundry/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Download, Film, Image, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { reviewCaptureAtom, reviewFilmAtom } from "./atoms.ts";
import { Diff } from "./Diff.tsx";

function screenshotLabel(t: Messages["threads"], name: string, players: number | undefined) {
  return players === 2
    ? name.replace(/^p([12])-/, (_, player: string) => t.player(player) + " · ")
    : name;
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
  const t = useMessages().threads;
  const source = useMemo(
    () => reviewCaptureAtom({ threadId, commit, round, name }),
    [threadId, commit, round, name],
  );
  const result = useAtomValue(source);
  if (AsyncResult.isFailure(result))
    return (
      <p role="alert" className="text-warning">
        {t.screenshotError}
      </p>
    );
  if (!AsyncResult.isSuccess(result)) return <p role="status">{t.loadingScreenshot}</p>;
  return (
    <img
      className="w-full rounded-md border border-line"
      alt={screenshotLabel(t, name, players)}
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
  const t = useMessages().threads;
  const source = useMemo(
    () => reviewFilmAtom({ threadId, commit, round }),
    [threadId, commit, round],
  );
  const result = useAtomValue(source);
  const [unplayable, setUnplayable] = useState(false);
  if (AsyncResult.isFailure(result))
    return (
      <p role="alert" className="text-warning">
        {t.filmError}
      </p>
    );
  if (!AsyncResult.isSuccess(result)) return <p role="status">{t.loadingFilm}</p>;
  return (
    <figure className="space-y-2">
      {unplayable ? (
        <p role="alert" className="text-warning">
          {t.filmUnplayable}
        </p>
      ) : (
        <video
          controls
          muted
          playsInline
          aria-label={t.filmLabel(scenario, film.player)}
          width={film.width}
          height={film.height}
          className="max-h-[45vh] w-full rounded-md bg-black"
          src={result.value}
          onError={() => setUnplayable(true)}
        />
      )}
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted">
          {film.width} × {film.height} · {t.frames(film.frames)}
        </span>
        <a
          className="inline-flex items-center gap-1 underline"
          href={result.value}
          download={scenario + "-p" + film.player + "-" + round + ".mp4"}
        >
          <Download size={14} /> {t.download}
        </a>
      </figcaption>
    </figure>
  );
}

export function ReviewDetails({ review }: { readonly review: Review | BranchReview }) {
  const messages = useMessages();
  const t = messages.threads;
  const [capture, setCapture] = useState<{ round: string; name?: string }>();
  const { threadId, commit, diff, evidence } = review;
  return (
    <>
      <p className="font-mono text-xs break-all select-text">{commit}</p>
      <div
        aria-label={t.commitDiff}
        className="max-h-60 overflow-auto rounded-md border border-line bg-canvas p-3 font-mono text-xs leading-5"
      >
        {diff ? <Diff text={diff} /> : t.noChanges}
      </div>
      <section className="space-y-2 text-xs" aria-label={t.evidence}>
        <h3 className="font-semibold">{t.evidence}</h3>
        {evidence.length === 0 && <p className="text-warning">{t.noEvidence}</p>}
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
                  {t.verdict[verdict]}
                </strong>
                <span className="break-all">{scenario}</span>
                {players === 2 && (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <Users size={14} />
                    {t.twoPlayers}
                  </span>
                )}
                {device && (
                  <span className="text-muted">
                    {t.device[device]}
                    {profile && ` · ${profile.name} (${profile.width} × ${profile.height})`}
                  </span>
                )}
                <time className="ml-auto text-muted" dateTime={recordedAt}>
                  {new Date(recordedAt).toLocaleString(messages.tag)}
                </time>
              </div>
              {reasons.map(({ code, message }) => (
                <p key={code + message} className="break-words select-text">
                  <code>{code}</code> · {message}
                </p>
              ))}
              {screenshots.length === 0 && !film ? (
                <p className="text-warning">{t.noScreenshots}</p>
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
                      {t.film}
                      {players === 2 ? " · " + t.player(String(film.player)) : ""} ·{" "}
                      {(film.durationMs / 1000).toLocaleString(messages.tag)} s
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
                        <span className="truncate">{screenshotLabel(t, name, players)}</span>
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
