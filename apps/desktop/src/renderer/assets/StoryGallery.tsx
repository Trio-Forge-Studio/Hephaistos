import { useMessages } from "../i18n/runtime.ts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { ThreadId } from "@rofoundry/contracts";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { LoaderCircle, PanelsTopLeft, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CatalogEmpty } from "./CatalogEmpty.tsx";
import { runtime, Session } from "../atoms.ts";
import { Hint } from "../ui/tooltip.tsx";

type Story = { threadId: ThreadId; story: string };

function Thumbnail({ threadId, story }: Story) {
  const t = useMessages();
  const source = useMemo(
    () => runtime.atom(Session.use(({ client }) => client.storyThumbnail({ threadId, story }))),
    [threadId, story],
  );
  const preview = useAtomValue(source);
  if (AsyncResult.isFailure(preview)) {
    const reason = Cause.squash(preview.cause);
    const label = <span className="text-xs text-muted">{t.projects.previewUnavailable}</span>;
    return reason instanceof Error && reason.message ? (
      <Hint label={reason.message}>{label}</Hint>
    ) : (
      label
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
  onClear,
  layout,
  onOpen,
}: {
  threadId: ThreadId;
  query: string;
  onClear: () => void;
  layout: "grid" | "list";
  onOpen: (story: string) => void;
}) {
  const t = useMessages();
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
        <span>{matching.length > 0 && t.projects.previews(matching.length, t.tag)}</span>
        <button
          type="button"
          className="m5-catalog-button"
          disabled={result.waiting}
          onClick={() => {
            setRevision(revision + 1);
            refresh();
          }}
        >
          <RefreshCw size={14} /> {t.projects.refresh}
        </button>
      </div>
      {error ? (
        <p className="m5-catalog-error" role="alert">
          {error instanceof Error ? error.message : t.projects.worktreeError}
        </p>
      ) : matching.length ? (
        <ul className="m5-catalog-gallery" data-layout={layout} data-filter="ui">
          {matching.map((story) => (
            <li className="m5-catalog-card" key={story}>
              <button
                type="button"
                className="m5-catalog-card-main"
                title={story}
                aria-label={t.projects.openStory(story)}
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
      ) : result.waiting ? (
        <p className="m5-catalog-empty" role="status">
          {t.projects.loadingPreviews}
        </p>
      ) : (
        <CatalogEmpty kind="ui" onClear={stories.length ? onClear : undefined} />
      )}
    </div>
  );
}
