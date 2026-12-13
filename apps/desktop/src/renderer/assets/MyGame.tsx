import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  GameMap,
  Project,
  ProjectId,
  ReviewEvidence,
  Thread,
  ThreadId,
} from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  ArrowRight,
  Boxes,
  ChartNoAxesCombined,
  CircleCheck,
  Network,
  RefreshCw,
  Rocket,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo } from "react";
import { reviewAtom, runtime, Session, threadsAtom } from "../atoms.ts";
import { ProjectMark } from "../ProjectMark.tsx";
import { Select } from "../ui/select.tsx";
import { useAssets } from "./useAssets.ts";

const mapSelection = Atom.family((_id: ProjectId) =>
  Atom.make<ThreadId | "project">("project").pipe(Atom.keepAlive),
);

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

function SourceRefs({ sources }: { sources: GameMap["systems"][number]["sources"] }) {
  return (
    <ul className="mt-1 space-y-0.5">
      {sources.map(({ path, line }) => (
        <li key={`${path}:${line}`} className="text-xs wrap-anywhere text-muted select-text">
          <code>
            {path}:{line}
          </code>
        </li>
      ))}
    </ul>
  );
}

function GameMapDetails({ map }: { map: GameMap }) {
  const systems = new Map(map.systems.map((system) => [system.id, system.name]));
  function endpoint(id: string) {
    const name = systems.get(id);
    return (
      name ?? (
        <span className="text-warning">
          <code>{id}</code> (missing)
        </span>
      )
    );
  }

  return (
    <>
      {map.incomplete && (
        <p className="px-4 pt-3 text-sm text-warning" role="status">
          Some source files could not be scanned. The map may be incomplete.
        </p>
      )}
      {map.systems.length === 0 && map.dependencies.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted">No game map tags in this checkout.</p>
      ) : (
        <div className="grid gap-3 p-4 lg:grid-cols-2">
          <div className="min-w-0 rounded-md border border-line bg-canvas p-3">
            <h3 className="text-sm font-semibold">Systems</h3>
            {map.systems.length ? (
              <ul className="mt-2 divide-y divide-line">
                {map.systems.map((system) => (
                  <li key={system.id} className="py-2 text-sm wrap-anywhere">
                    <span className="font-medium">{system.name}</span>
                    {system.name !== system.id && (
                      <code className="ml-2 text-xs text-muted">{system.id}</code>
                    )}
                    <SourceRefs sources={system.sources} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">No system declarations.</p>
            )}
          </div>
          <div className="min-w-0 rounded-md border border-line bg-canvas p-3">
            <h3 className="text-sm font-semibold">Dependencies</h3>
            {map.dependencies.length ? (
              <ul className="mt-2 divide-y divide-line">
                {map.dependencies.map(({ from, to, sources }) => (
                  <li key={`${from}->${to}`} className="py-2 text-sm wrap-anywhere">
                    <div className="flex flex-wrap items-center gap-x-1.5">
                      {endpoint(from)}
                      <ArrowRight size={14} className="shrink-0 text-muted" aria-hidden />
                      <span className="sr-only">depends on</span>
                      {endpoint(to)}
                    </div>
                    <SourceRefs sources={sources} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">No dependency tags.</p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function SystemsMap({
  project,
  thread,
  threads,
  select,
}: {
  project: Project;
  thread: Thread | undefined;
  threads: readonly Thread[];
  select: (value: ThreadId | "project") => void;
}) {
  const projectId = project.id;
  const threadId = thread?.id;
  const source = useMemo(
    () =>
      runtime.atom(
        Session.use(({ client }) =>
          client.gameMap(threadId === undefined ? { projectId } : { projectId, threadId }),
        ),
      ),
    [projectId, threadId],
  );
  const result = useAtomValue(source);
  const refresh = useAtomRefresh(source);
  useEffect(() => {
    if (result.waiting) return undefined;
    const timer = window.setTimeout(refresh, 6_000);
    return () => window.clearTimeout(timer);
  }, [refresh, result]);

  return (
    <section
      aria-label="Game map"
      className="rounded-lg border border-line bg-panel text-panel-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Network size={17} className="text-muted" aria-hidden /> Game map
        </h2>
        <div className="flex items-center gap-2">
          <Select<ThreadId | "project">
            label="Game map checkout"
            value={threadId ?? "project"}
            items={[
              { value: "project", label: "Project checkout" },
              ...threads.map(({ id, title, branch }) => ({
                value: id,
                label: `${title} · ${branch}`,
              })),
            ]}
            onValueChange={select}
          />
          <button
            type="button"
            className="secondary h-8 px-2"
            title="Refresh game map"
            aria-label="Refresh game map"
            disabled={result.waiting}
            onClick={refresh}
          >
            <RefreshCw size={15} aria-hidden />
          </button>
        </div>
      </div>
      {AsyncResult.isSuccess(result) ? (
        <GameMapDetails map={result.value} />
      ) : AsyncResult.isFailure(result) ? (
        <p className="p-4 text-sm text-danger" role="alert">
          Could not read the game map.
        </p>
      ) : (
        <p className="p-4 text-sm text-muted" role="status">
          Reading game source…
        </p>
      )}
      <details className="border-t border-line px-4 py-3 text-xs text-muted">
        <summary className="cursor-pointer font-medium">Source tags</summary>
        <p className="mt-2">
          Add these tags in single-line comments at the top of a file under <code>src/</code>. Use{" "}
          <code>{"//"}</code> in TypeScript and <code>--</code> in Lua or Luau.
        </p>
        <pre className="mt-2 overflow-auto rounded-md border border-line bg-canvas p-2 select-text">
          {"// @game-system inventory Inventory\n// @game-depends inventory -> player-saves"}
        </pre>
      </details>
    </section>
  );
}

export function MyGame({ project }: { project: Project }) {
  const [selected, select] = useAtom(mapSelection(project.id));
  const list = useAtomValue(threadsAtom(project.id));
  const threads = AsyncResult.getOrElse(list, () => []);
  const thread = threads.find(({ id }) => id === selected);
  const reviewThread = thread ?? threads[0];
  const { assets, loading, error } = useAssets(project.id);

  return (
    <section aria-label="My Game" className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="overflow-hidden rounded-lg border border-line bg-panel text-panel-ink">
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
        <SystemsMap
          key={thread?.folder ?? project.folder}
          project={project}
          thread={thread}
          threads={threads}
          select={select}
        />
      </div>
    </section>
  );
}
