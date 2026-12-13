import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { GameMap, Project, ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowRight, Network, RefreshCw } from "lucide-react";
import { useEffect, useMemo } from "react";
import { runtime, Session } from "../atoms.ts";
import { Select } from "../ui/select.tsx";
import { useProjectCheckout } from "./useProjectCheckout.ts";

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
            <h2 className="text-sm font-semibold">Systems</h2>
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
            <h2 className="text-sm font-semibold">Dependencies</h2>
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

export function ProjectMap({ project }: { project: Project }) {
  const { thread, threads, select } = useProjectCheckout(project.id);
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
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <section
        aria-label="Game map"
        className="mx-auto max-w-3xl rounded-lg border border-line bg-panel text-panel-ink"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h1 className="flex items-center gap-2 text-sm font-semibold">
            <Network size={17} className="text-muted" aria-hidden /> Game map
          </h1>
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
    </div>
  );
}
