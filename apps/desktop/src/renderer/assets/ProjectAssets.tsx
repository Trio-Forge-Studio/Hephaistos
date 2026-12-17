import { useMessages } from "../i18n/runtime.ts";
import { Tabs } from "@base-ui/react/tabs";
import { useAtom } from "@effect/atom-react";
import type { Asset, Project, ProjectId, Thread, ThreadId } from "@rofoundry/contracts";
import { projectViews, type ProjectView } from "../projectViews.tsx";
import type { CreatorStart } from "./creatorState.ts";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeft, GitBranch, Plus } from "lucide-react";
import { lazy, Suspense, type ReactNode } from "react";
import { Select } from "../ui/select.tsx";
import { AssetDetail, Catalog } from "./Catalog.tsx";
import { CatalogEmpty } from "./CatalogEmpty.tsx";
import { Creator } from "./Creator.tsx";
import { emptyFilters, filterAssets, type CatalogFilters } from "./catalogModel.ts";
import { useAssets } from "./useAssets.ts";
import "./catalog.css";

const StoryGallery = lazy(() => import("./StoryGallery.tsx"));
const StoryViewer = lazy(() => import("./StoryViewer.tsx"));

type CatalogView = {
  filters: CatalogFilters;
  layout: "grid" | "list";
  selection: { id: string; version: number | null } | { threadId: ThreadId; story: string } | null;
  worktree: ThreadId | null;
  start: CreatorStart | null;
  nonce: number;
  notice: string | number;
};

const catalogView = Atom.family((_id: ProjectId) =>
  Atom.make<CatalogView>({
    filters: emptyFilters,
    layout: "grid",
    selection: null,
    worktree: null,
    start: null,
    nonce: 0,
    notice: "",
  }).pipe(Atom.keepAlive),
);

export function ProjectAssets({
  project,
  activeThread,
  threads,
  view,
  onView,
  onCreateThread,
  onThread,
  agentTools,
}: {
  project: Project;
  activeThread: ThreadId | null | undefined;
  threads: readonly Thread[];
  view: ProjectView;
  onView: (view: ProjectView) => void;
  onCreateThread: () => void;
  onThread: (id: ThreadId) => void;
  agentTools?: ReactNode;
}) {
  const t = useMessages();
  const api = useAssets(project.id);
  const [catalog, setCatalog] = useAtom(catalogView(project.id));
  const { filters, layout, selection, start, notice } = catalog;
  const ui = filters.kind === "ui";
  const matching = ui ? [] : filterAssets(api.assets, filters);
  const awaitingReview = api.assets.filter(
    (asset) => asset.revisions[0].status === "review",
  ).length;
  const selected =
    selection && "id" in selection && api.assets.find((asset) => asset.id === selection.id);
  const preview = selection && "story" in selection ? selection : null;
  const available = threads.filter((thread) => !thread.paused);
  const checkout =
    available.find((thread) => thread.id === (catalog.worktree ?? activeThread)) ?? available[0];
  const owner = preview && threads.find((thread) => thread.id === preview.threadId);
  const creating = view === "assets" && start !== null;

  function showCatalog(saved?: readonly Asset[]) {
    setCatalog((state) => ({
      ...state,
      selection: null,
      start: null,
      ...(saved?.length
        ? {
            filters: emptyFilters,
            notice: saved.length === 1 && saved[0] ? saved[0].name : saved.length,
          }
        : {}),
    }));
  }

  function create(asset?: Asset) {
    const kind =
      asset?.kind ??
      (filters.kind === "all" || filters.kind === "ui"
        ? "thumbnail"
        : filters.kind === "audio"
          ? "sound"
          : filters.kind);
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
        const selectedView = projectViews.find(({ id }) => id === next);
        if (selectedView) onView(selectedView.id);
      }}
      className="m5-project-views"
    >
      <header className="m5-project-toolbar">
        <div className="m5-project-toolbar-start">
          {view === "assets" &&
            (creating || selected || preview ? (
              <button type="button" className="m5-catalog-button" onClick={() => showCatalog()}>
                <ArrowLeft size={15} /> {t.projects.catalog}
              </button>
            ) : (
              <span className="m5-catalog-heading">
                {ui ? (
                  t.projects.uiPreviews
                ) : (
                  <>
                    {t.projects.catalog}{" "}
                    <span className="m5-catalog-count">
                      {matching.length.toLocaleString(t.tag)}
                    </span>
                  </>
                )}
              </span>
            ))}
        </div>
        <Tabs.List className="m5-project-tabs" aria-label={t.projects.projectViews}>
          {projectViews.map(({ id, icon }) => (
            <Tabs.Tab key={id} value={id}>
              {icon} {t.projects.views[id].label}
              {id === "assets" && awaitingReview > 0 && (
                <span
                  className="m5-catalog-review-count"
                  title={t.projects.reviewAssets(awaitingReview, t.tag)}
                >
                  {awaitingReview.toLocaleString(t.tag)}
                </span>
              )}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <div className="m5-project-toolbar-end">
          {view === "agents" && agentTools}
          {view === "agents" && (
            <button
              type="button"
              className="primary"
              aria-label={t.projects.newThread}
              title={t.projects.newThread}
              onClick={onCreateThread}
            >
              <Plus size={15} /> <span>{t.projects.newThread}</span>
            </button>
          )}
          {view === "assets" && ui && owner && (
            <span
              className="flex min-w-0 items-center gap-1.5 text-xs text-muted"
              title={owner.branch}
            >
              <GitBranch size={14} className="shrink-0" />
              <span className="truncate">{owner.title}</span>
            </span>
          )}
          {view === "assets" && ui && !preview && checkout && (
            <>
              <GitBranch size={14} className="shrink-0 text-muted" />
              <Select<ThreadId>
                variant="ghost"
                label={t.projects.storyWorktree}
                value={checkout.id}
                items={available.map(({ id, title }) => ({ value: id, label: title }))}
                onValueChange={(worktree) => setCatalog((state) => ({ ...state, worktree }))}
              />
            </>
          )}
          {view === "assets" && !creating && !ui && (
            <button
              type="button"
              className="primary"
              aria-label={t.projects.createAsset}
              title={t.projects.createAsset}
              onClick={() => create()}
            >
              <Plus size={15} /> <span>{t.projects.createAsset}</span>
            </button>
          )}
        </div>
      </header>
      <Tabs.Panel value="assets" keepMounted className="m5-assets-panel">
        {view === "assets" &&
          !creating &&
          (preview ? (
            <Suspense
              fallback={
                <p className="m5-catalog-empty" role="status">
                  {t.projects.openingStory}
                </p>
              }
            >
              <StoryViewer
                key={preview.threadId + preview.story}
                {...preview}
                onThread={onThread}
              />
            </Suspense>
          ) : selected ? (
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
              notice={
                typeof notice === "number"
                  ? t.projects.savedAssets(notice, t.tag)
                  : notice && t.projects.savedAsset(notice)
              }
              onDismissNotice={() => setCatalog((state) => ({ ...state, notice: "" }))}
              stories={
                checkout ? (
                  <Suspense
                    fallback={
                      <p className="m5-catalog-empty" role="status">
                        {t.projects.loadingPreviews}
                      </p>
                    }
                  >
                    <StoryGallery
                      key={checkout.id}
                      threadId={checkout.id}
                      layout={layout}
                      query={filters.query}
                      onClear={() =>
                        setCatalog((state) => ({
                          ...state,
                          filters: { ...state.filters, query: "" },
                        }))
                      }
                      onOpen={(story) =>
                        setCatalog((state) => ({
                          ...state,
                          worktree: checkout.id,
                          selection: { threadId: checkout.id, story },
                        }))
                      }
                    />
                  </Suspense>
                ) : (
                  <CatalogEmpty kind="ui" />
                )
              }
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
