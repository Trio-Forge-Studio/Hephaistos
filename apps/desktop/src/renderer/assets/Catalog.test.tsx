import {
  ProjectId,
  ThreadId,
  type Asset,
  type AssetRevision,
  type Project,
} from "@hephaistos/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AssetDetail, Catalog } from "./Catalog.tsx";
import { ProjectAssets } from "./ProjectAssets.tsx";
import { downloadName, emptyFilters, filterAssets, type CatalogFilters } from "./catalogModel.ts";
import { useAssets, type AssetsApi } from "./useAssets.ts";

vi.mock("./useAssets.ts", () => ({ useAssets: vi.fn() }));
vi.mock("../Dialogs.tsx", () => ({
  Modal: ({ children }: { children: ReactNode }) => children,
}));

const project: Project = {
  id: ProjectId.make(crypto.randomUUID()),
  name: "Test project",
  icon: { kind: "automatic" },
  defaultModel: null,
  defaultProvider: null,
  defaultEffort: null,
  folder: "C:/test",
  createdAt: "2026-12-12T10:00:00Z",
};

function revision(values: Partial<AssetRevision> = {}): AssetRevision {
  return {
    id: crypto.randomUUID(),
    kind: "icon",
    name: "Jade gem",
    prompt: "Green gem",
    generator: "local",
    model: "Gem preset",
    seed: 1,
    mime: "image/png",
    preview: "",
    sha256: "a".repeat(64),
    bytes: 42,
    createdAt: project.createdAt,
    version: 1,
    status: "draft",
    ...values,
  };
}

function asset(
  latest: AssetRevision,
  older: readonly AssetRevision[] = [],
  favorite = false,
): Asset {
  return {
    id: crypto.randomUUID(),
    kind: latest.kind,
    name: latest.name,
    revisions: [latest, ...older],
    favorite,
  };
}

function api(assets: readonly Asset[] = []): AssetsApi {
  return {
    assets,
    loading: false,
    error: "",
    refresh: vi.fn(),
    generate: vi.fn(),
    save: vi.fn(),
    favorite: vi.fn(),
    accept: vi.fn(),
    file: vi.fn(),
    upload: vi.fn(),
  };
}

function emptyCatalog(filters: CatalogFilters) {
  const data = api([asset(revision())]);
  return renderToStaticMarkup(
    <Catalog
      projectId={project.id}
      api={data}
      matching={filterAssets(data.assets, filters)}
      filters={filters}
      layout="grid"
      stories={null}
      onFilters={vi.fn()}
      onLayout={vi.fn()}
      onOpen={vi.fn()}
      notice=""
      onDismissNotice={vi.fn()}
    />,
  );
}

it("only offers to clear filters when doing so would reveal assets in this category", () => {
  for (const query of ["", "gem"]) {
    const html = emptyCatalog({ ...emptyFilters, kind: "model", query });
    expect(html).toContain("No 3D models yet");
    expect(html).not.toContain("Clear filters");
  }
  for (const filter of [{ query: "missing" }, { status: "accepted" }] as const) {
    const html = emptyCatalog({ ...emptyFilters, kind: "icon", ...filter });
    expect(html).toContain("No matching assets");
    expect(html).toContain("Clear filters");
  }
});

it("keeps catalog order and applies kind and status filters when the search is blank", () => {
  const icon = asset(revision());
  const sound = asset(revision({ kind: "sound", status: "accepted" }));
  const data = [sound, icon];
  const blank = { ...emptyFilters, query: "  " };
  expect(filterAssets(data, blank)).toEqual([sound, icon]);
  expect(filterAssets(data, { ...blank, kind: "audio" })).toEqual([sound]);
  expect(filterAssets(data, { ...blank, status: "draft" })).toEqual([icon]);
});

it("combines case-insensitive search, the audio group, and filters against current revisions", () => {
  const music = asset(
    revision({ kind: "music", name: "Pier melody", status: "accepted", version: 2 }),
    [revision({ kind: "music", name: "Pier melody", status: "review" })],
    true,
  );
  const sound = asset(revision({ kind: "sound", name: "Pier bell", status: "review" }));
  const image = asset(revision({ kind: "image", name: "Pier illustration", status: "review" }));
  const data = [music, sound, image];
  const filters = { ...emptyFilters, kind: "audio", query: " PIER " } as const;
  expect(filterAssets(data, filters)).toEqual([music, sound]);
  expect(filterAssets(data, { ...filters, status: "review" })).toEqual([sound]);
  expect(filterAssets(data, { ...filters, status: "favorites" })).toEqual([music]);
});

it("renders the project tabs without a generation prompt before the first creation", () => {
  const data = asset(revision({ status: "review" }));
  vi.mocked(useAssets).mockReturnValue(api([data]));
  const props = {
    project,
    threads: [],
    activeThread: undefined,
    onView: vi.fn(),
    onCreateThread: vi.fn(),
    onThread: vi.fn(),
  };
  const agents = renderToStaticMarkup(<ProjectAssets {...props} view="agents" />);
  const assets = renderToStaticMarkup(<ProjectAssets {...props} view="assets" />);
  const map = renderToStaticMarkup(<ProjectAssets {...props} view="map" />);
  for (const html of [agents, map, assets]) {
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/Threads.*Map.*Assets.*My Game/s);
    expect(html).toContain("1 asset needs review");
    expect(html).not.toContain('aria-label="Generation prompt"');
  }
  expect(map).not.toContain('aria-label="New thread"');
  expect(map).not.toContain('aria-label="Create asset"');
  expect(agents).toContain('aria-label="New thread"');
  expect(agents).not.toContain('aria-label="Search catalog"');
  expect(assets).toContain('aria-label="Create asset"');
  expect(assets).toContain('aria-label="Search catalog"');
  expect(assets).toMatch(/aria-label="Asset type".*Thumbnails.*UI<\/button>.*Icons<\/button>/s);
  expect(assets).toContain("Needs review");
});

function detail(item: Asset, version: number | null, service = api()) {
  return renderToStaticMarkup(
    <AssetDetail
      asset={item}
      version={version}
      project={project}
      api={service}
      onVersion={vi.fn()}
      onRevise={vi.fn()}
      onThread={vi.fn()}
    />,
  );
}

it("inspects historical provenance and only offers acceptance on the current revision", () => {
  const current = revision({ version: 2, status: "review" });
  const previous = revision({ prompt: "Old prompt", threadId: ThreadId.make(crypto.randomUUID()) });
  const item = asset(current, [previous]);
  const latest = detail(item, null);
  const history = detail(item, 1);
  expect(latest).toContain("Accept v2");
  expect(latest).not.toContain("Upload to Roblox");
  expect(history).toContain("Old prompt");
  expect(history).toContain("Open source thread");
  expect(history).toContain("Latest");
  expect(history).not.toContain("Accept v1");
  expect(history).toContain("Download");
});

it("offers Roblox upload only for accepted supported formats and renders the player for a selected audio revision", () => {
  const service = api();
  const wave = detail(
    asset(revision({ kind: "sound", mime: "audio/wav", status: "accepted" })),
    null,
    service,
  );
  expect(wave).toContain('aria-label="Audio preview"');
  expect(wave).not.toContain("<audio controls");
  expect(wave).toContain("Roblox uploads require an MP3 file");
  expect(wave).not.toContain("Upload to Roblox");
  expect(service.file).not.toHaveBeenCalled();
  expect(detail(asset(revision({ status: "accepted" })), null)).toContain("Upload to Roblox");
  expect(detail(asset(revision({ status: "uploaded", robloxId: "12345" })), null)).toContain(
    "12345",
  );
});

it("uses the chosen revision and downloaded MIME in a filesystem-safe name", () => {
  expect(downloadName(revision({ version: 2, name: "Gems/Shop:Rare" }), "model/gltf-binary")).toBe(
    "Gems_Shop_Rare - v2.glb",
  );
});

it("opens the selected 3D revision in the orbit viewer without loading the whole catalog", () => {
  const service = api();
  const current = revision({ kind: "model", mime: "model/gltf-binary", version: 2, name: "Rock" });
  const previous = revision({ kind: "model", mime: "model/fbx", name: "Boulder" });
  const html = detail(asset(current, [previous]), 1, service);
  expect(html).toContain('aria-label="3D preview"');
  expect(html).toContain("Rotate Boulder with the arrow keys");
  expect(html).not.toContain("Rotate Rock");
  expect(service.file).not.toHaveBeenCalled();
});
