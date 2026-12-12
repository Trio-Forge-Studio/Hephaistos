import { Menu } from "@base-ui/react/menu";
import { RegistryContext } from "@effect/atom-react";
import type {
  Asset,
  AssetFile,
  AssetRevision,
  Project,
  ProjectId,
  ThreadId,
} from "@hephaistos/contracts";
import { TargetId } from "@hephaistos/contracts/ipc";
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
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Upload,
  X,
} from "lucide-react";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Modal } from "../Dialogs.tsx";
import {
  downloadName,
  emptyFilters,
  formats,
  generatorLabels,
  kindIcons,
  kindLabels,
  robloxFormatSupported,
  statusLabels,
  typeFilters,
  type CatalogFilters,
  type StatusFilter,
} from "./catalogModel.ts";
import type { AssetsApi } from "./useAssets.ts";
import { OriginalImage } from "./OriginalImage.tsx";

const catalogScroll = Atom.family((_id: ProjectId) => Atom.make(0).pipe(Atom.keepAlive));
const validCreatorId = Schema.is(TargetId);

function message(error: unknown) {
  return error instanceof Error ? error.message : "The asset operation failed.";
}

function RevisionStatus({ status }: { status: AssetRevision["status"] }) {
  return (
    <span className="m5-asset-status" data-status={status}>
      {statusLabels[status]}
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
  const [pending, setPending] = useState(false);
  const label = `${asset.favorite ? "Remove favorite" : "Add favorite"}: ${asset.name}`;
  async function toggle() {
    setPending(true);
    onError("");
    try {
      await api.favorite(asset.id, !asset.favorite);
    } catch (error) {
      onError(message(error));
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
  return (
    <Menu.Root>
      <Menu.Trigger
        className="m5-catalog-button m5-catalog-icon m5-status-trigger"
        data-filtered={status !== "all"}
        aria-label="Filter by status"
        title="Filter by status"
      >
        <SlidersHorizontal size={15} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={5} className="m5-status-positioner">
          <Menu.Popup className="m5-status-menu">
            <Menu.RadioGroup value={status} onValueChange={onStatus}>
              {Object.entries(statusLabels).map(([value, label]) => (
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

  return (
    <>
      <div className="m5-catalog-bar">
        <div className="m5-catalog-types" role="group" aria-label="Asset type">
          {typeFilters.map(({ value, label, Icon }) => (
            <button
              type="button"
              key={value}
              className="m5-catalog-button"
              aria-pressed={filters.kind === value}
              onClick={() => filter({ ...filters, kind: value })}
            >
              <Icon size={15} /> {label}
            </button>
          ))}
        </div>
        <div className="m5-catalog-controls">
          <label className="m5-catalog-search">
            <Search size={14} />
            <input
              type="search"
              aria-label="Search catalog"
              placeholder="Search"
              value={filters.query}
              onChange={(event) => filter({ ...filters, query: event.target.value })}
            />
          </label>
          <StatusMenu
            status={filters.status}
            onStatus={(status) => filter({ ...filters, status })}
          />
          <div className="m5-catalog-layout" role="group" aria-label="Catalog layout">
            <button
              type="button"
              className="m5-catalog-button m5-catalog-icon"
              aria-label="Grid view"
              title="Grid view"
              aria-pressed={layout === "grid"}
              onClick={() => onLayout("grid")}
            >
              <LayoutGrid size={15} />
            </button>
            <button
              type="button"
              className="m5-catalog-button m5-catalog-icon"
              aria-label="List view"
              title="List view"
              aria-pressed={layout === "list"}
              onClick={() => onLayout("list")}
            >
              <List size={15} />
            </button>
          </div>
        </div>
      </div>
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
              aria-label="Dismiss notice"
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
              Retry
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
            aria-label={`Clear filter: ${statusLabels[filters.status]}`}
            onClick={() => filter({ ...filters, status: "all" })}
          >
            <X size={13} /> {statusLabels[filters.status]}
          </button>
        )}
        {matching.length > 0 ? (
          <ul className="m5-catalog-gallery" data-layout={layout}>
            {matching.map((asset) => {
              const revision = asset.revisions[0];
              const Icon = kindIcons[asset.kind];
              return (
                <li key={asset.id} className="m5-catalog-card">
                  <button
                    type="button"
                    className="m5-catalog-card-main"
                    onClick={() => onOpen(asset.id)}
                    aria-label={`Open ${asset.name}`}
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
                    <span className="m5-catalog-card-meta">
                      <RevisionStatus status={revision.status} />
                      <span>· v{revision.version}</span>
                    </span>
                  </button>
                  <Favorite asset={asset} api={api} card onError={setError} />
                </li>
              );
            })}
          </ul>
        ) : api.loading ? (
          <p className="m5-catalog-empty" role="status">
            Loading assets…
          </p>
        ) : (
          !api.error && (
            <div className="m5-catalog-empty">
              {filters.kind !== "all" || filters.status !== "all" || filters.query.trim() ? (
                <>
                  <p>No matching assets</p>
                  <button
                    type="button"
                    className="m5-catalog-button"
                    onClick={() => filter(emptyFilters)}
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <p>No assets yet</p>
              )}
            </div>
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
  const audio = revision.kind === "sound" || revision.kind === "music";
  const [blob, setBlob] = useState<Blob>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const player = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const element = player.current;
    if (!blob || !element) return undefined;
    const url = URL.createObjectURL(blob);
    element.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  async function loadAudio() {
    setLoading(true);
    setError("");
    try {
      setBlob(assetBlob(await api.file(revision.id)));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="m5-revision-preview" data-kind={revision.kind}>
      {revision.mime === "image/png" ? (
        <OriginalImage sample={revision} file={api.file} />
      ) : (
        <Preview revision={revision} />
      )}
      {audio && (
        <div className="m5-audio-preview">
          {blob ? (
            <audio
              controls
              ref={player}
              aria-label={`Preview ${revision.name}`}
              onError={() => setError("Could not play this audio file.")}
            />
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={loading}
              onClick={() => void loadAudio()}
            >
              <Play size={14} /> {loading ? "Loading audio…" : "Preview audio"}
            </button>
          )}
          {error && (
            <p className="m5-catalog-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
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
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open busy={busy} dismiss={close} title="Upload to Roblox?" icon={<Upload size={17} />}>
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
        <p>
          Upload this accepted revision as {formats[revision.mime]} media to the chosen Roblox
          creator.
        </p>
        <fieldset disabled={busy}>
          <label>
            Creator type
            <select
              value={creatorType}
              onChange={(event) =>
                setCreatorType(event.target.value === "group" ? "group" : "user")
              }
            >
              <option value="user">User</option>
              <option value="group">Group</option>
            </select>
          </label>
          <label>
            Roblox {creatorType === "user" ? "user" : "group"} ID
            <input
              required
              inputMode="numeric"
              aria-invalid={Boolean(id && !valid)}
              value={creatorId}
              onChange={(event) => setCreatorId(event.target.value)}
            />
          </label>
          <label>
            Open Cloud API key (optional)
            <input
              type="password"
              autoComplete="off"
              placeholder="Use saved project key"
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
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!valid || busy}>
            {busy ? "Uploading…" : "Confirm upload"}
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
  const [upload, showUpload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { status, threadId } = revision;
  const canAccept = current && (status === "review" || status === "draft");
  const supported = robloxFormatSupported(revision.mime);
  const date = new Date(revision.createdAt);
  const created = Number.isNaN(date.valueOf()) ? revision.createdAt : date.toLocaleString();
  const generator = generatorLabels[revision.generator];

  async function run(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(message(cause));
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
          {kindLabels[asset.kind]} · v{revision.version}
        </h3>
        <RevisionStatus status={status} />
      </div>
      <dl>
        <div>
          <dt>Format</dt>
          <dd>{formats[revision.mime]}</dd>
        </div>
        <div>
          <dt>Created with</dt>
          <dd>
            {revision.model && revision.model.toLowerCase() !== generator.toLowerCase()
              ? `${generator} · ${revision.model}`
              : generator}
          </dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{created}</dd>
        </div>
        <div>
          <dt>Seed</dt>
          <dd>{revision.seed}</dd>
        </div>
        {revision.robloxId && (
          <div>
            <dt>Roblox ID</dt>
            <dd>{revision.robloxId}</dd>
          </div>
        )}
      </dl>
      <div className="m5-revision-prompt">
        <h4>Prompt</h4>
        <p>{revision.prompt}</p>
      </div>
      {threadId ? (
        <button
          type="button"
          className="m5-catalog-button m5-revision-thread"
          onClick={() => onThread(threadId)}
        >
          <MessagesSquare size={15} /> Open source thread <ArrowUpRight size={13} />
        </button>
      ) : (
        <div className="m5-revision-author">Created by you</div>
      )}
      <div className="m5-revision-actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void run(download)}
        >
          <Download size={15} /> Download
        </button>
        {current && (
          <button type="button" className="secondary" onClick={onRevise}>
            <RotateCcw size={15} /> Revise
          </button>
        )}
        {!current && (
          <button type="button" className="primary" onClick={onLatest}>
            Latest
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
            <Check size={15} /> Accept v{revision.version}
          </button>
        )}
        {current && status === "accepted" && supported && (
          <button type="button" className="primary" onClick={() => showUpload(true)}>
            <Upload size={15} /> Upload to Roblox
          </button>
        )}
      </div>
      {current && status === "accepted" && !supported && (
        <p className="m5-revision-note">
          Roblox uploads require {revision.kind === "model" ? "an FBX model" : "an MP3 file"}.
        </p>
      )}
      {!current && <p className="m5-revision-note">Viewing a previous revision.</p>}
      {canAccept && (
        <p className="m5-revision-note">
          Accepting this revision keeps it in the local library. Upload is a separate step.
        </p>
      )}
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
          <span>{kindLabels[asset.kind]}</span>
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
        <div className="m5-revision-layout">
          <div>
            <RevisionPreview key={revision.id} revision={revision} api={api} />
            <div className="m5-revision-versions" role="group" aria-label="Revisions">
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
