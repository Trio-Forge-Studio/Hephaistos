import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { Project, ThreadId } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { GitBranch, Network, RefreshCw } from "lucide-react";
import { useEffect, useMemo } from "react";
import { runtime, Session } from "../atoms.ts";
import { Select } from "../ui/select.tsx";
import { useProjectCheckout } from "./useProjectCheckout.ts";
import { FeatureMap } from "./FeatureMap.tsx";
import "./feature-map.css";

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

  const map = AsyncResult.isSuccess(result) ? result.value : undefined;
  return (
    <section aria-label="Game map" className="feature-map">
      <div className="map-checkout map-surface">
        <GitBranch size={15} aria-hidden />
        <Select<ThreadId | "project">
          variant="ghost"
          label="Game map checkout"
          value={threadId ?? "project"}
          items={[
            { value: "project", label: "Project" },
            ...threads.map(({ id, title }) => ({ value: id, label: title })),
          ]}
          onValueChange={select}
        />
        <button
          type="button"
          className="map-icon"
          title="Refresh game map"
          aria-label="Refresh game map"
          disabled={result.waiting}
          onClick={refresh}
        >
          <RefreshCw size={15} aria-hidden />
        </button>
      </div>
      {map?.incomplete && (
        <p className="map-notice map-surface" role="status">
          Some features may be missing.
        </p>
      )}
      {map?.features.length ? (
        <FeatureMap key={threadId ?? projectId} project={project} map={map} />
      ) : (
        <div className="map-empty" role={AsyncResult.isFailure(result) ? "alert" : "status"}>
          <Network size={32} aria-hidden />
          {map ? (
            <>
              <h2>No features on the map yet</h2>
              <p>Ask your agent to map the features in your game.</p>
            </>
          ) : AsyncResult.isFailure(result) ? (
            "Could not load the map. Try refreshing."
          ) : (
            "Loading map…"
          )}
        </div>
      )}
    </section>
  );
}
