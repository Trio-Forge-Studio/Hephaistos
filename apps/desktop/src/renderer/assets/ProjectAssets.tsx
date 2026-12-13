import { Tabs } from "@base-ui/react/tabs";
import { useAtom } from "@effect/atom-react";
import type { Asset, Project, ProjectId, ThreadId } from "@hephaistos/contracts";
import type { ProjectView } from "../drafts.ts";
import type { CreatorStart } from "./creatorState.ts";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeft, Boxes, Gamepad2, MessagesSquare, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { AssetDetail, Catalog } from "./Catalog.tsx";
import { Creator } from "./Creator.tsx";
import { emptyFilters, filterAssets, type CatalogFilters } from "./catalogModel.ts";
import { useAssets } from "./useAssets.ts";
import "./catalog.css";

type CatalogView = {
  filters: CatalogFilters;
  layout: "grid" | "list";
  selection: { id: string; version: number | null } | null;
  start: CreatorStart | null;
  nonce: number;
  notice: string;
};

const catalogView = Atom.family((_id: ProjectId) =>
  Atom.make<CatalogView>({
    filters: emptyFilters,
    layout: "grid",
    selection: null,
    start: null,
    nonce: 0,
    notice: "",
  }).pipe(Atom.keepAlive),
);

export function ProjectAssets({
  project,
  view,
  onView,
  onCreateThread,
  onThread,
  agentTools,
}: {
  project: Project;
  view: ProjectView;
  onView: (view: ProjectView) => void;
  onCreateThread: () => void;
  onThread: (id: ThreadId) => void;
  agentTools?: ReactNode;
}) {
  const api = useAssets(project.id);
  const [catalog, setCatalog] = useAtom(catalogView(project.id));
  const { filters, layout, selection, start, notice } = catalog;
  const matching = filterAssets(api.assets, filters);
  const awaitingReview = api.assets.filter(
    (asset) => asset.revisions[0].status === "review",
  ).length;
  const selected = selection && api.assets.find((asset) => asset.id === selection.id);
  const creating = view === "assets" && start !== null;

  function showCatalog(saved?: readonly Asset[]) {
    setCatalog((state) => ({
      ...state,
      selection: null,
      start: null,
      ...(saved?.length
        ? {
            filters: emptyFilters,
            notice: saved.length === 1 ? `Saved ${saved[0]?.name}` : `Saved ${saved.length} assets`,
          }
        : {}),
    }));
  }

  function create(asset?: Asset) {
    const kind =
      asset?.kind ??
      (filters.kind === "all" ? "thumbnail" : filters.kind === "audio" ? "sound" : filters.kind);
    setCatalog((state) => ({
      ...state,
      nonce: state.nonce + 1,
      start: { nonce: state.nonce + 1, kind, ...(asset ? { asset } : {}) },
      notice: "",
    }));
  }

  return (
    <Tabs.Root
      value={view}
      onValueChange={(next) => {
        if (next === "agents" || next === "assets" || next === "game") onView(next);
      }}
      className="m5-project-views"
    >
      <header className="m5-project-toolbar">
        <div className="m5-project-toolbar-start">
          {view === "assets" &&
            (creating || selected ? (
              <button type="button" className="m5-catalog-button" onClick={() => showCatalog()}>
                <ArrowLeft size={15} /> Catalog
              </button>
            ) : (
              <span className="m5-catalog-heading">
                Catalog <span className="m5-catalog-count">{matching.length}</span>
              </span>
            ))}
        </div>
        <Tabs.List className="m5-project-tabs" aria-label="Project views">
          <Tabs.Tab value="agents">
            <MessagesSquare size={16} /> Agents
          </Tabs.Tab>
          <Tabs.Tab value="assets">
            <Boxes size={16} /> Assets
            {awaitingReview > 0 && (
              <span
                className="m5-catalog-review-count"
                title={
                  awaitingReview === 1
                    ? "1 asset needs review"
                    : `${awaitingReview} assets need review`
                }
              >
                {awaitingReview}
              </span>
            )}
          </Tabs.Tab>
          <Tabs.Tab value="game">
            <Gamepad2 size={16} /> My Game
          </Tabs.Tab>
        </Tabs.List>
        <div className="m5-project-toolbar-end">
          {view === "agents" && agentTools}
          {view === "agents" && (
            <button
              type="button"
              className="primary"
              aria-label="New thread"
              title="New thread"
              onClick={onCreateThread}
            >
              <Plus size={15} /> <span>New thread</span>
            </button>
          )}
          {view === "assets" && !creating && (
            <button
              type="button"
              className="primary"
              aria-label="Create asset"
              title="Create asset"
              onClick={() => create()}
            >
              <Plus size={15} /> <span>Create asset</span>
            </button>
          )}
        </div>
      </header>
      <Tabs.Panel value="assets" keepMounted className="m5-assets-panel">
        {view === "assets" &&
          !creating &&
          (selected ? (
            <AssetDetail
              key={selected.id}
              asset={selected}
              version={selection.version}
              project={project}
              api={api}
              onVersion={(version) =>
                setCatalog((state) => ({ ...state, selection: { id: selected.id, version } }))
              }
              onRevise={() => create(selected)}
              onThread={onThread}
            />
          ) : (
            <Catalog
              key={project.id}
              projectId={project.id}
              api={api}
              matching={matching}
              filters={filters}
              layout={layout}
              onFilters={(next) => setCatalog((state) => ({ ...state, filters: next }))}
              onLayout={(next) => setCatalog((state) => ({ ...state, layout: next }))}
              onOpen={(id) =>
                setCatalog((state) => ({ ...state, selection: { id, version: null } }))
              }
              notice={notice}
              onDismissNotice={() => setCatalog((state) => ({ ...state, notice: "" }))}
            />
          ))}
        {catalog.nonce > 0 && (
          <div className="m5-creator-host" style={{ display: creating ? undefined : "none" }}>
            <Creator
              key={project.id}
              project={project}
              api={api}
              active={creating}
              start={start}
              onCatalog={showCatalog}
            />
          </div>
        )}
      </Tabs.Panel>
    </Tabs.Root>
  );
}
