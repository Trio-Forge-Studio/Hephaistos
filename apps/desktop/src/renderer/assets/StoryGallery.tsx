import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { ThreadId } from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { LoaderCircle, PanelsTopLeft, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { runtime, Session } from "../atoms.ts";

type Story = { threadId: ThreadId; story: string };

function Thumbnail({ threadId, story }: Story) {
  const source = useMemo(
    () => runtime.atom(Session.use(({ client }) => client.storyThumbnail({ threadId, story }))),
    [threadId, story],
  );
  const preview = useAtomValue(source);
  if (AsyncResult.isFailure(preview)) {
    const reason = Cause.squash(preview.cause);
    return (
      <span className="text-xs text-muted" title={reason instanceof Error ? reason.message : ""}>
        Preview unavailable
      </span>
    );
  }
  if (!AsyncResult.isSuccess(preview))
    return <LoaderCircle size={16} className="animate-spin" aria-hidden />;
  return <img alt="" src={preview.value} decoding="async" />;
}

function StoryCover(props: Story) {
  const cover = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      setVisible(true);
    });
    if (cover.current) observer.observe(cover.current);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={cover} className="m5-catalog-cover">
      {visible && <Thumbnail {...props} />}
    </span>
  );
}

export default function StoryGallery({
  threadId,
  query,
  layout,
  onOpen,
}: {
  threadId: ThreadId;
  query: string;
  layout: "grid" | "list";
  onOpen: (story: string) => void;
}) {
  const source = useMemo(
    () => runtime.atom(Session.use(({ client }) => client.listStories({ threadId }))),
    [threadId],
  );
  const result = useAtomValue(source);
  const refresh = useAtomRefresh(source);
  const [revision, setRevision] = useState(0);
  const stories = AsyncResult.getOrElse(result, () => []);
  const term = query.trim().toLowerCase();
  const matching = stories.filter((story) => story.toLowerCase().includes(term));
  const error = AsyncResult.isFailure(result) && Cause.squash(result.cause);
  return (
    <div className="m5-catalog-scroll" aria-busy={result.waiting}>
      <div className="mb-3 flex items-center justify-between text-xs text-muted">
        <span>
          {AsyncResult.isSuccess(result) &&
            (matching.length === 1 ? "1 story" : `${matching.length} stories`)}
        </span>
        <button
          type="button"
          className="m5-catalog-button"
          disabled={result.waiting}
          onClick={() => {
            setRevision(revision + 1);
            refresh();
          }}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </div>
      {error ? (
        <p className="m5-catalog-error" role="alert">
          {error instanceof Error ? error.message : "Could not read this worktree."}
        </p>
      ) : matching.length ? (
        <ul className="m5-catalog-gallery" data-layout={layout} data-filter="ui">
          {matching.map((story) => (
            <li className="m5-catalog-card" key={story}>
              <button
                type="button"
                className="m5-catalog-card-main"
                title={story}
                aria-label={`Open story ${story}`}
                onClick={() => onOpen(story)}
              >
                <StoryCover key={revision} threadId={threadId} story={story} />
                <span className="m5-catalog-card-title">
                  <PanelsTopLeft size={13} className="shrink-0" />
                  <span className="m5-catalog-truncate">
                    {story
                      .split("/")
                      .at(-1)
                      ?.replace(/\.story\.\w+$/, "")}
                  </span>
                </span>
                <span className="m5-catalog-card-meta">
                  <span className="m5-catalog-truncate">{story}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="m5-catalog-empty" role="status">
          {result.waiting ? (
            "Finding UI stories…"
          ) : stories.length ? (
            "No matching stories"
          ) : (
            <>
              <PanelsTopLeft size={28} aria-hidden />
              <strong className="text-ink">No UI stories in this worktree</strong>
              <p>
                Add a Vide or UI Labs story such as hud.story.luau or hud.story.tsx, then refresh.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
