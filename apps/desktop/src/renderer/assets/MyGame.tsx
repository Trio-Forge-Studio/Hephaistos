import { useAtomValue } from "@effect/atom-react";
import type { Project, ReviewEvidence, Thread } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Boxes, ChartNoAxesCombined, CircleCheck, Rocket } from "lucide-react";
import type { ReactNode } from "react";
import { reviewAtom } from "../atoms.ts";
import { ProjectMark } from "../ProjectMark.tsx";
import { useAssets } from "./useAssets.ts";
import { useProjectCheckout } from "./useProjectCheckout.ts";

function StatusRow({
  icon,
  label,
  detail,
  children,
}: {
  icon: ReactNode;
  label: string;
  detail: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-3">
      <span className="shrink-0 text-muted" aria-hidden>
        {icon}
      </span>
      <dt className="min-w-32 flex-1 text-sm font-medium">
        {label}
        <span className="block text-xs font-normal text-muted">{detail}</span>
      </dt>
      <dd className="text-sm text-muted">{children}</dd>
    </div>
  );
}

function ReviewStatus({ thread }: { thread: Thread }) {
  const result = useAtomValue(reviewAtom(thread.id));
  const status = AsyncResult.isSuccess(result) ? result.value : undefined;
  const staging = status?.history.find((item) => item.target === "staging");
  const live = status?.history.find((item) => item.target === "live");
  const publication = [staging && `Staging v${staging.version}`, live && `Live v${live.version}`]
    .filter(Boolean)
    .join(" · ");
  const evidence = status?.pending?.evidence.reduce<ReviewEvidence | undefined>(
    (latest, item) => (!latest || item.recordedAt > latest.recordedAt ? item : latest),
    undefined,
  );
  const unavailable = AsyncResult.isFailure(result) ? "Unavailable" : "Loading…";

  return (
    <>
      <StatusRow icon={<Rocket size={17} />} label="Publishing" detail="Project release history">
        {status ? publication || "No releases" : unavailable}
      </StatusRow>
      <StatusRow icon={<CircleCheck size={17} />} label="Verification" detail={thread.title}>
        {status
          ? evidence
            ? `${evidence.scenario} · ${evidence.verdict}`
            : "No pending review evidence"
          : unavailable}
      </StatusRow>
    </>
  );
}

export function MyGame({ project }: { project: Project }) {
  const { list, threads, thread } = useProjectCheckout(project.id);
  const reviewThread = thread ?? threads[0];
  const { assets, loading, error } = useAssets(project.id);

  return (
    <section aria-label="My Game" className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto max-w-3xl overflow-hidden rounded-lg border border-line bg-panel text-panel-ink">
        <div className="flex items-center gap-3 bg-raised px-4 py-5 text-raised-ink">
          <ProjectMark project={project} size={24} active />
          <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{project.name}</h1>
        </div>
        <dl>
          {reviewThread ? (
            <ReviewStatus thread={reviewThread} />
          ) : (
            <StatusRow
              icon={<Rocket size={17} />}
              label="Publishing"
              detail="Project release history"
            >
              {AsyncResult.isSuccess(list)
                ? "No releases"
                : AsyncResult.isFailure(list)
                  ? "Unavailable"
                  : "Loading…"}
            </StatusRow>
          )}
          <StatusRow icon={<Boxes size={17} />} label="Project assets" detail="Library">
            {error ? "Unavailable" : loading ? "Loading…" : `${assets.length} saved`}
          </StatusRow>
          <StatusRow
            icon={<ChartNoAxesCombined size={17} />}
            label="Analytics"
            detail="Players, retention and revenue"
          >
            Planned
          </StatusRow>
        </dl>
      </div>
    </section>
  );
}
