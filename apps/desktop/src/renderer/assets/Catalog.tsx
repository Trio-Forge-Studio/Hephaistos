import { useMessages } from "../i18n/runtime.ts";
import { Menu } from "@base-ui/react/menu";
import { RegistryContext } from "@effect/atom-react";
import type {
  Asset,
  AssetFile,
  AssetRevision,
  Project,
  ProjectId,
  ThreadId,
} from "@rofoundry/contracts";
import { TargetId } from "@rofoundry/contracts/ipc";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleCheck,
  Download,
  LayoutGrid,
  List,
  MessagesSquare,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Upload,
  X,
} from "lucide-react";
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Modal } from "../Dialogs.tsx";
import {
  downloadName,
  emptyFilters,
  filterAssets,
  formats,
  kindIcons,
  robloxFormatSupported,
  typeFilters,
  type CatalogFilters,
  type StatusFilter,
} from "./catalogModel.ts";
import { CatalogEmpty } from "./CatalogEmpty.tsx";
import type { AssetsApi } from "./useAssets.ts";
import { AudioPlayer } from "./AudioPlayer.tsx";
import { ModelPreview } from "./ModelPreview.tsx";
import { Select } from "../ui/select.tsx";
import { OriginalImage } from "./OriginalImage.tsx";

const catalogScroll = Atom.family((_id: ProjectId) => Atom.make(0).pipe(Atom.keepAlive));
const validCreatorId = Schema.is(TargetId);

function message(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function RevisionStatus({ status }: { status: AssetRevision["status"] }) {
  const t = useMessages();
  return (
    <span className="m5-asset-status" data-status={status}>
      {t.assets.statuses[status]}
    </span>
  );
}

function Preview({ revision }: { revision: AssetRevision }) {
  const Icon = kindIcons[revision.kind];
  return revision.preview.startsWith("data:image/png;base64,") ? (
    <img alt="" src={revision.preview} decoding="async" loading="lazy" />
  ) : (
    <Icon className="m5-preview-placeholder" aria-hidden="true" />
  );
}

function Favorite({
  asset,
  api,
  onError,
  card = false,
}: {
  asset: Asset;
  api: AssetsApi;
  onError: (error: string) => void;
  card?: boolean;
}) {
  const t = useMessages();
  const [pending, setPending] = useState(false);
  const label = t.assets.favorite(asset.name, asset.favorite);
  async function toggle() {
    setPending(true);
    onError("");
    try {
      await api.favorite(asset.id, !asset.favorite);
    } catch (error) {
      onError(message(error, t.assets.operationFailed));
    } finally {
      setPending(false);
    }
  }
  return (
    <button
      type="button"
      className={`m5-catalog-button m5-catalog-icon m5-catalog-star${card ? " m5-card-star" : ""}`}
      aria-label={label}
      title={label}
      aria-pressed={asset.favorite}
      disabled={pending}
      onClick={() => void toggle()}
    >
      <Star size={15} />
    </button>
  );
}

function StatusMenu({
  status,
  onStatus,
}: {
  status: StatusFilter;
  onStatus: (status: StatusFilter) => void;
}) {
  const t = useMessages();
  return (
    <Menu.Root>
      <Menu.Trigger
        className="m5-catalog-button m5-catalog-icon m5-status-trigger"
        data-filtered={status !== "all"}
        aria-label={t.assets.filterStatus}
        title={t.assets.filterStatus}
      >
        <SlidersHorizontal size={15} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={5} className="m5-status-positioner">
          <Menu.Popup className="m5-status-menu">
            <Menu.RadioGroup value={status} onValueChange={onStatus}>
              {Object.entries(t.assets.statuses).map(([value, label]) => (
                <Menu.RadioItem key={value} value={value} closeOnClick>
                  {label}
                  <Menu.RadioItemIndicator>
                    <Check size={14} />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function Catalog({
  stories,
  projectId,
  api,
  matching,
  filters,
  layout,
  onFilters,
  onLayout,
  onOpen,
  notice,
  onDismissNotice,
}: {
  stories: ReactNode;
  projectId: ProjectId;
  api: AssetsApi;
  matching: readonly Asset[];
  filters: CatalogFilters;
  layout: "grid" | "list";
  onFilters: (filters: CatalogFilters) => void;
  onLayout: (layout: "grid" | "list") => void;
  onOpen: (id: string) => void;
  notice: string;
  onDismissNotice: () => void;
}) {
  const t = useMessages();
  const registry = useContext(RegistryContext);
  const scroll = catalogScroll(projectId);
  const scroller = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    if (scroller.current && !api.loading) scroller.current.scrollTop = registry.get(scroll);
  }, [api.loading, registry, scroll]);

  function filter(next: CatalogFilters) {
    registry.set(scroll, 0);
    if (scroller.current) scroller.current.scrollTop = 0;
    onFilters(next);
  }

  const category = { ...emptyFilters, kind: filters.kind };
  const filteredOut =
    matching.length === 0 &&
    (filters.status !== "all" || filters.query.trim() !== "") &&
    filterAssets(api.assets, category).length > 0;
  const bar = (
    <div className="m5-catalog-bar">
      <div className="m5-catalog-types" role="group" aria-label={t.assets.assetType}>
        {typeFilters.map(({ value, Icon }) => (
          <button
            type="button"
            key={value}
            className="m5-catalog-button"
            aria-pressed={filters.kind === value}
            onClick={() => filter({ ...filters, kind: value })}
          >
            <Icon size={15} /> {t.assets.filters[value]}
          </button>
        ))}
      </div>
      <div className="m5-catalog-controls">
        <label className="m5-catalog-search">
          <Search size={14} />
          <input
            type="search"
            aria-label={t.assets.searchCatalog}
            placeholder={t.assets.search}
            value={filters.query}
            onChange={(event) => filter({ ...filters, query: event.target.value })}
          />
        </label>
        {filters.kind !== "ui" && (
          <StatusMenu
            status={filters.status}
            onStatus={(status) => filter({ ...filters, status })}
          />
        )}
        <div className="m5-catalog-layout" role="group" aria-label={t.assets.layout}>
          <button
            type="button"
            className="m5-catalog-button m5-catalog-icon"
            aria-label={t.assets.grid}
            title={t.assets.grid}
            aria-pressed={layout === "grid"}
            onClick={() => onLayout("grid")}
          >
            <LayoutGrid size={15} />
          </button>
          <button
            type="button"
            className="m5-catalog-button m5-catalog-icon"
            aria-label={t.assets.list}
            title={t.assets.list}
            aria-pressed={layout === "list"}
            onClick={() => onLayout("list")}
          >
            <List size={15} />
          </button>
        </div>
      </div>
    </div>
  );
  if (filters.kind === "ui")
    return (
      <>
        {bar}
        {stories}
      </>
    );
  return (
    <>
      {bar}
      <div
        className="m5-catalog-scroll"
        aria-busy={api.loading}
        ref={scroller}
        onScroll={(event) => registry.set(scroll, event.currentTarget.scrollTop)}
      >
        {notice && (
          <div className="m5-catalog-notice">
            <span role="status">
              <CircleCheck size={15} /> {notice}
            </span>
            <button
              type="button"
              className="m5-catalog-button m5-catalog-icon"
              aria-label={t.assets.dismiss}
              onClick={onDismissNotice}
            >
              <X size={14} />
            </button>
          </div>
        )}
        {api.error && (
          <div className="m5-catalog-error">
            <p role="alert">{api.error}</p>
            <button type="button" className="secondary" onClick={api.refresh}>
              {t.assets.retry}
            </button>
          </div>
        )}
        {error && (
          <p className="m5-catalog-error" role="alert">
            {error}
          </p>
        )}
        {filters.status !== "all" && (
          <button
            type="button"
            className="m5-catalog-button m5-filter-pill"
            aria-label={t.assets.clearFilter(t.assets.statuses[filters.status])}
            onClick={() => filter({ ...filters, status: "all" })}
          >
            <X size={13} /> {t.assets.statuses[filters.status]}
          </button>
        )}
        {matching.length > 0 ? (
          <ul className="m5-catalog-gallery" data-layout={layout} data-filter={filters.kind}>
            {matching.map((asset) => {
              const revision = asset.revisions[0];
              const Icon = kindIcons[asset.kind];
              return (
                <li key={asset.id} className="m5-catalog-card">
                  <button
                    type="button"
                    className="m5-catalog-card-main"
                    onClick={() => onOpen(asset.id)}
                    aria-label={t.assets.open(asset.name)}
                  >
                    <span className="m5-catalog-cover" data-kind={asset.kind}>
                      <Preview revision={revision} />
                    </span>
                    <span className="m5-catalog-card-title">
                      <Icon size={13} />
                      <span className="m5-catalog-truncate" title={asset.name}>
                        {asset.name}
                      </span>
                    </span>
                    {layout === "list" && (
                      <span className="m5-list-generator">
                        {t.assets.generators[revision.generator]}
                      </span>
                    )}
                    <span className="m5-catalog-card-meta">
                      <RevisionStatus status={revision.status} />
                      <span>v{revision.version}</span>
                      <span className="m5-catalog-format">{formats[revision.mime]}</span>
                    </span>
                  </button>
                  <Favorite asset={asset} api={api} card onError={setError} />
                </li>
              );
            })}
          </ul>
        ) : api.loading ? (
          <p className="m5-catalog-empty" role="status">
            {t.assets.loading}
          </p>
        ) : (
          !api.error && (
            <CatalogEmpty
              kind={filters.kind}
              onClear={filteredOut ? () => filter(category) : undefined}
            />
          )
        )}
      </div>
    </>
  );
}

function assetBlob(file: AssetFile) {
  return new Blob([Uint8Array.fromBase64(file.data)], { type: file.mime });
}

function RevisionPreview({ revision, api }: { revision: AssetRevision; api: AssetsApi }) {
  if (revision.kind === "model") return <ModelPreview sample={revision} file={api.file} />;
  if (revision.kind === "music" || revision.kind === "sound") {
    return <AudioPlayer sample={revision} file={api.file} label={`v${revision.version}`} />;
  }
  return (
    <div className="m5-revision-preview" data-kind={revision.kind}>
      <OriginalImage sample={revision} file={api.file} />
    </div>
  );
}

function UploadDialog({
  asset,
  project,
  api,
  close,
}: {
  asset: Asset;
  project: Project;
  api: AssetsApi;
  close: () => void;
}) {
  const t = useMessages();
  const revision = asset.revisions[0];
  const [creatorType, setCreatorType] = useState<"user" | "group">("user");
  const [creatorId, setCreatorId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = creatorId.trim();
  const valid = validCreatorId(id);
  async function upload() {
    setError("");
    setBusy(true);
    try {
      await api.upload(asset, creatorType, id, apiKey.trim());
      close();
    } catch (cause) {
      setError(message(cause, t.assets.operationFailed));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      busy={busy}
      dismiss={close}
      title={t.assets.uploadTitle}
      icon={<Upload size={17} />}
    >
      <form
        className="m5-upload-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !busy) void upload();
        }}
      >
        <div className="m5-upload-preview">
          <span className="m5-catalog-cover" data-kind={asset.kind}>
            <Preview revision={revision} />
          </span>
          <div>
            <strong>
              {asset.name} · v{revision.version}
            </strong>
            <p>{project.name}</p>
          </div>
        </div>
        <p>{t.assets.uploadDetails(formats[revision.mime])}</p>
        <fieldset disabled={busy}>
          <label>
            {t.assets.creatorType}
            <Select<"user" | "group">
              label={t.assets.creatorType}
              value={creatorType}
              items={[
                { value: "user", label: t.assets.user },
                { value: "group", label: t.assets.group },
              ]}
              disabled={busy}
              onValueChange={setCreatorType}
            />
          </label>
          <label>
            {creatorType === "user" ? t.assets.userId : t.assets.groupId}
            <input
              required
              inputMode="numeric"
              aria-invalid={Boolean(id && !valid)}
              value={creatorId}
              onChange={(event) => setCreatorId(event.target.value)}
            />
          </label>
          <label>
            {t.assets.apiKey}
            <input
              type="password"
              autoComplete="off"
              placeholder={t.assets.savedKey}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </label>
        </fieldset>
        {error && (
          <p className="m5-catalog-error" role="alert">
            {error}
          </p>
        )}
        <div className="m5-upload-actions">
          <button type="button" className="secondary" disabled={busy} onClick={close}>
            {t.assets.cancel}
          </button>
          <button type="submit" className="primary" disabled={!valid || busy}>
            {busy ? t.assets.uploading : t.assets.confirmUpload}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RevisionInfo({
  asset,
  revision,
  current,
  project,
  api,
  onLatest,
  onRevise,
  onThread,
}: {
  asset: Asset;
  revision: AssetRevision;
  current: boolean;
  project: Project;
  api: AssetsApi;
  onLatest: () => void;
  onRevise: () => void;
  onThread: (id: ThreadId) => void;
}) {
  const t = useMessages();
  const [upload, showUpload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { status, threadId } = revision;
  const canAccept = current && (status === "review" || status === "draft");
  const supported = robloxFormatSupported(revision.mime);
  const date = new Date(revision.createdAt);
  const created = Number.isNaN(date.valueOf()) ? revision.createdAt : date.toLocaleString(t.tag);
  const generator = t.assets.generators[revision.generator];
  const source = revision.model.toLowerCase().startsWith(generator.toLowerCase())
    ? revision.model
    : [generator, revision.model].filter(Boolean).join(" · ");

  async function run(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(message(cause, t.assets.operationFailed));
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    const file = await api.file(revision.id);
    const url = URL.createObjectURL(assetBlob(file));
    const link = document.createElement("a");
    link.href = url;
    link.download = downloadName(revision, file.mime);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return (
    <div className="m5-revision-info">
      <div className="m5-revision-info-title">
        <h3>
          {t.assets.kinds[asset.kind]} · v{revision.version}
        </h3>
        <RevisionStatus status={status} />
      </div>
      <dl>
        <div>
          <dt>{t.assets.format}</dt>
          <dd>{formats[revision.mime]}</dd>
        </div>
        <div>
          <dt>{t.assets.createdWith}</dt>
          <dd>{source}</dd>
        </div>
        <div>
          <dt>{t.assets.created}</dt>
          <dd>{created}</dd>
        </div>
        <div>
          <dt>{t.assets.seed}</dt>
          <dd>{revision.seed}</dd>
        </div>
        {revision.robloxId && (
          <div>
            <dt>{t.assets.robloxId}</dt>
            <dd>{revision.robloxId}</dd>
          </div>
        )}
      </dl>
      <div className="m5-revision-prompt">
        <h4>{t.assets.prompt}</h4>
        <p>{revision.prompt}</p>
      </div>
      {threadId ? (
        <button
          type="button"
          className="m5-catalog-button m5-revision-thread"
          onClick={() => onThread(threadId)}
        >
          <MessagesSquare size={15} /> {t.assets.sourceThread} <ArrowUpRight size={13} />
        </button>
      ) : (
        <div className="m5-revision-author">{t.assets.createdByYou}</div>
      )}
      <div className="m5-revision-actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void run(download)}
        >
          <Download size={15} /> {t.assets.download}
        </button>
        {current && (
          <button type="button" className="secondary" onClick={onRevise}>
            <RotateCcw size={15} /> {t.assets.revise}
          </button>
        )}
        {!current && (
          <button type="button" className="primary" onClick={onLatest}>
            {t.assets.latest}
          </button>
        )}
        {canAccept && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() =>
              void run(() => api.accept({ assetId: asset.id, version: revision.version }))
            }
          >
            <Check size={15} /> {t.assets.accept(revision.version)}
          </button>
        )}
        {current && status === "accepted" && supported && (
          <button type="button" className="primary" onClick={() => showUpload(true)}>
            <Upload size={15} /> {t.assets.upload}
          </button>
        )}
      </div>
      {current && status === "accepted" && !supported && (
        <p className="m5-revision-note">
          {revision.kind === "model" ? t.assets.requireModel : t.assets.requireAudio}
        </p>
      )}
      {!current && <p className="m5-revision-note">{t.assets.previousRevision}</p>}
      {canAccept && <p className="m5-revision-note">{t.assets.acceptNote}</p>}
      {error && (
        <p className="m5-catalog-error" role="alert">
          {error}
        </p>
      )}
      {upload && current && status === "accepted" && (
        <UploadDialog asset={asset} project={project} api={api} close={() => showUpload(false)} />
      )}
    </div>
  );
}

export function AssetDetail({
  asset,
  version,
  project,
  api,
  onVersion,
  onRevise,
  onThread,
}: {
  asset: Asset;
  version: number | null;
  project: Project;
  api: AssetsApi;
  onVersion: (version: number | null) => void;
  onRevise: () => void;
  onThread: (id: ThreadId) => void;
}) {
  const t = useMessages();
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const latest = asset.revisions[0];
  const revision = asset.revisions.find((item) => item.version === version) ?? latest;
  return (
    <div className="m5-catalog-scroll">
      <div className="m5-asset-detail">
        <div className="m5-asset-detail-title">
          <span>{t.assets.kinds[asset.kind]}</span>
          <ChevronRight size={14} />
          <h2 className="m5-catalog-truncate" ref={heading} tabIndex={-1}>
            {asset.name}
          </h2>
          <Favorite asset={asset} api={api} onError={setError} />
        </div>
        {error && (
          <p className="m5-catalog-error" role="alert">
            {error}
          </p>
        )}
        <div className="m5-revision-layout" data-kind={asset.kind}>
          <div>
            <RevisionPreview key={revision.id} revision={revision} api={api} />
            <div className="m5-revision-versions" role="group" aria-label={t.assets.revisions}>
              <span>{t.assets.revisions}</span>
              {asset.revisions.map(({ version: itemVersion }) => (
                <button
                  type="button"
                  className="m5-catalog-button"
                  key={itemVersion}
                  aria-pressed={itemVersion === revision.version}
                  onClick={() => onVersion(itemVersion === latest.version ? null : itemVersion)}
                >
                  v{itemVersion}
                </button>
              ))}
            </div>
          </div>
          <RevisionInfo
            key={revision.id}
            asset={asset}
            revision={revision}
            current={revision === latest}
            project={project}
            api={api}
            onLatest={() => onVersion(null)}
            onRevise={onRevise}
            onThread={onThread}
          />
        </div>
      </div>
    </div>
  );
}
