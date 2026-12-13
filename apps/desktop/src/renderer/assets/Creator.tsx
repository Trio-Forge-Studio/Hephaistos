import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  type Asset,
  type AssetGenerator,
  AssetKind,
  type AssetSample,
  type Project,
} from "@hephaistos/contracts";
import {
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderInput,
  ImagePlus,
  Layers,
  LayoutGrid,
  LoaderCircle,
  PanelRight,
  PanelRightClose,
  Play,
  Scan,
  Sparkles,
} from "lucide-react";
import { type KeyboardEvent, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { formats, generatorLabels, kindIcons, kindLabels } from "./catalogModel.ts";
import { useApiKeyStatus } from "../ApiKeys.tsx";
import {
  type CreationSession,
  type CreatorStart,
  batchSizes,
  canReference,
  creatorState,
  generators,
  generateBatch,
  online,
  makeRequest,
  maxKept,
  saveItems,
  sessionFor,
  sessionKey,
  startCreation,
  toggleKept,
} from "./creatorState.ts";
import type { AssetsApi } from "./useAssets.ts";
import { OriginalImage } from "./OriginalImage.tsx";
import "./creator.css";

type Props = {
  project: Project;
  api: AssetsApi;
  active: boolean;
  start: CreatorStart | null;
  onCatalog: (saved?: readonly Asset[]) => void;
};

const labels = {
  ...generatorLabels,
  blender: "Blender presets",
} satisfies Record<AssetGenerator, string>;

const examplePrompts = {
  thumbnail: "Describe the scene, subject and mood…",
  icon: "Describe the symbol, shape and colors…",
  image: "Describe the subject, composition and style…",
  model: "Describe the object and its silhouette…",
  sound: "Describe the sound and its duration…",
  music: "Describe the music, tempo and mood…",
} satisfies Record<AssetKind, string>;

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function Art({ sample, full = false }: { sample: AssetSample; full?: boolean }) {
  const Icon = kindIcons[sample.kind];
  return sample.preview.startsWith("data:image/png;base64,") ? (
    <img src={sample.preview} alt={full ? sample.name : ""} draggable={false} />
  ) : (
    <Icon aria-hidden="true" size={full ? 36 : 20} />
  );
}

function FocusMedia({ sample, file }: { sample: AssetSample; file: AssetsApi["file"] }) {
  const currentUrl = useRef<string | null>(null);
  const present = useRef(false);
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const audio = sample.mime === "audio/wav" || sample.mime === "audio/mpeg";

  useLayoutEffect(() => {
    present.current = true;
    return () => {
      present.current = false;
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
    };
  }, []);

  async function loadAudio() {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const { data, mime } = await file(sample.id);
      if (present.current) {
        const href = URL.createObjectURL(new Blob([Uint8Array.fromBase64(data)], { type: mime }));
        currentUrl.current = href;
        setUrl(href);
      }
    } catch (failure) {
      if (present.current) setError(message(failure));
    } finally {
      if (present.current) setLoading(false);
    }
  }

  return (
    <div className="creator-media" data-kind={sample.kind}>
      {sample.mime === "image/png" ? (
        <OriginalImage sample={sample} file={file} />
      ) : (
        <Art sample={sample} full />
      )}
      {audio && (
        <div className="creator-audio">
          {url ? (
            <audio
              controls
              autoPlay
              aria-label={sample.name}
              src={url}
              onError={() => setError("This audio preview could not be played.")}
            />
          ) : (
            <button type="button" className="creator-button" onClick={loadAudio} disabled={loading}>
              {loading ? <LoaderCircle className="animate-spin" size={14} /> : <Play size={14} />}
              {loading ? "Loading audio…" : "Play preview"}
            </button>
          )}
          {error && <span role="alert">{error}</span>}
        </div>
      )}
    </div>
  );
}

function KeepButton({
  sample,
  kept,
  toggle,
  compact = false,
  disabled,
  saved,
}: {
  sample: AssetSample;
  kept: boolean;
  toggle: (sample: AssetSample) => void;
  compact?: boolean;
  disabled: boolean;
  saved: boolean;
}) {
  return (
    <button
      type="button"
      className="creator-button creator-keep"
      aria-pressed={kept || saved}
      aria-label={saved ? `${sample.name} is saved` : `Keep ${sample.name}`}
      title={saved ? "Saved to catalog" : kept ? "Remove from Kept (K)" : "Keep variation (K)"}
      onClick={() => toggle(sample)}
      disabled={disabled || saved}
    >
      {saved ? <Check size={14} /> : kept ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
      {!compact && (saved ? "Saved" : kept ? "Kept" : "Keep")}
    </button>
  );
}

export function Creator({ project, api, active, start, onCatalog }: Props) {
  const registry = useContext(RegistryContext);
  const atom = creatorState(project.id);
  const state = useAtomValue(atom);
  const { kind, revision, tray } = state;
  const key = sessionKey(state);
  const session = sessionFor(state);
  const provider =
    session.generator === "openai" ||
    session.generator === "meshy" ||
    session.generator === "elevenlabs"
      ? session.generator
      : null;
  const keys = useApiKeyStatus(project.id, !!provider && active);
  const source = provider && keys?.ok ? keys.sources[provider] : undefined;
  const needsKey = !!provider && (!source || source === "missing");
  const { prompt, batches, kept, pending, reference, board } = session;
  const results = batches.flatMap((batch) => batch.results);
  const variations = revision ? [revision.source, ...results] : results;
  const index = variations.findIndex((sample) => sample.id === session.selected);
  const selected = variations[index];
  const base = !!revision && selected?.id === revision.source.id;
  const isKept = (sample: AssetSample) => kept.some(({ id }) => id === sample.id);
  const atLimit = kept.length >= maxKept;
  const keepDisabled = (sample: AssetSample) => pending === "save" || (atLimit && !isKept(sample));
  const batch = batches.findIndex((group) => group.results.some(({ id }) => id === selected?.id));

  const stage = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const trayToggle = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const trayId = useId();
  const TypeIcon = kindIcons[kind];

  useLayoutEffect(() => {
    if (!active) return;
    const current = registry.get(atom);
    if (start && current.start !== start) {
      registry.set(atom, startCreation(current, start));
      field.current?.focus({ preventScroll: true });
    } else if (current.completed?.start === start) {
      registry.set(atom, { ...current, completed: null });
      onCatalog(current.completed.saved);
    }
  }, [active, atom, onCatalog, registry, start, state.completed]);

  useLayoutEffect(() => {
    const current = strip.current;
    const tile = current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (current && tile) {
      current.scrollLeft = tile.offsetLeft - (current.clientWidth - tile.clientWidth) / 2;
    }
  }, [active, board, selected?.id]);

  function writeSession(id: string, change: (previous: CreationSession) => CreationSession) {
    const current = registry.get(atom);
    const existing = current.sessions[id];
    if (!existing && sessionKey(current) !== id) return;
    const next = change(existing ?? sessionFor(current));
    registry.set(atom, { ...current, sessions: { ...current.sessions, [id]: next } });
  }

  function edit(changes: Partial<CreationSession>) {
    writeSession(key, (old) => ({ ...old, ...changes }));
  }

  function show(sample: AssetSample) {
    edit({ selected: sample.id, board: false });
    stage.current?.focus({ preventScroll: true });
  }

  function step(direction: number) {
    if (variations.length < 2) return;
    const next = variations[(index + direction + variations.length) % variations.length];
    if (next) show(next);
  }

  function keep(sample: AssetSample) {
    writeSession(key, (old) =>
      old.pending === "save" ? old : { ...old, kept: toggleKept(old, sample, !!revision) },
    );
  }

  function setTray(open: boolean) {
    const current = registry.get(atom);
    registry.set(atom, { ...current, tray: open });
    if (!open) trayToggle.current?.focus({ preventScroll: true });
  }

  async function generate() {
    const current = registry.get(atom);
    if (sessionKey(current) !== key) return;
    const from = sessionFor(current);
    const request = makeRequest(current.kind, from);
    if (!request.prompt || from.pending || needsKey) return;
    writeSession(key, (old) => ({ ...old, pending: "generate", error: "" }));
    const { results: samples, error } = await generateBatch(request, api.generate);
    const first = samples[0];
    if (!first) {
      writeSession(key, (old) => ({
        ...old,
        pending: null,
        error,
      }));
      return;
    }
    writeSession(key, (old) => ({
      ...old,
      pending: null,
      error,
      batches: [...old.batches, { prompt: request.prompt, results: samples }],
      selected: first.id,
      board: false,
      reference: old.reference === from.reference ? null : old.reference,
    }));
  }

  async function save() {
    const current = registry.get(atom);
    if (sessionKey(current) !== key) return;
    const from = sessionFor(current);
    const items = saveItems(from.kept, api.assets, current.revision);
    if (!items.length || from.pending) return;
    writeSession(key, (old) => ({ ...old, pending: "save", error: "" }));
    try {
      const saved = await api.save(items);
      writeSession(key, (old) => ({
        ...old,
        pending: null,
        kept: [],
        saved: [...old.saved, ...items.map(({ sampleId }) => sampleId)],
      }));
      const latest = registry.get(atom);
      if (sessionKey(latest) === key && latest.start === current.start) {
        const sessions = { ...latest.sessions };
        if (latest.revision) {
          delete sessions[key];
        }
        registry.set(atom, {
          ...latest,
          revision: null,
          sessions,
          completed: { start: current.start, saved },
        });
      }
    } catch (error) {
      writeSession(key, (old) => ({ ...old, pending: null, error: message(error) }));
    }
  }

  async function download(sample: AssetSample) {
    try {
      const { data, mime } = await api.file(sample.id);
      const href = URL.createObjectURL(new Blob([Uint8Array.fromBase64(data)], { type: mime }));
      const link = document.createElement("a");
      link.href = href;
      link.download = `${sample.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_")}.${formats[mime].toLowerCase()}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (error) {
      writeSession(key, (old) => ({ ...old, error: message(error) }));
    }
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (!active || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (board) {
        edit({ board: false });
        stage.current?.focus({ preventScroll: true });
      } else {
        onCatalog();
      }
      return;
    }
    if (
      !(event.target instanceof HTMLElement) ||
      !stage.current?.contains(event.target) ||
      event.target.closest("textarea, input, select, audio, [contenteditable]")
    )
      return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    } else if (event.key.toLowerCase() === "k" && selected && !base && !event.repeat) {
      event.preventDefault();
      keep(selected);
    }
  }

  return (
    <div className="creator" onKeyDown={handleKeys}>
      <div className="creator-typebar">
        <div className="creator-types" role="group" aria-label="Asset type">
          {AssetKind.literals.map((value) => {
            const Icon = kindIcons[value];
            return (
              <button
                type="button"
                key={value}
                className="creator-button"
                aria-pressed={value === kind}
                onClick={() => {
                  const current = registry.get(atom);
                  if (current.kind !== value) {
                    registry.set(atom, { ...current, kind: value, revision: null });
                  }
                }}
              >
                <Icon size={15} />
                {value === "model" ? "3D" : kindLabels[value]}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="creator-button creator-kept-toggle"
          ref={trayToggle}
          aria-expanded={tray}
          aria-controls={trayId}
          onClick={() => setTray(!tray)}
        >
          <PanelRight size={15} /> Kept <span className="creator-count">{kept.length}</span>
        </button>
      </div>
      <div className="creator-body">
        <div className="creator-stage" ref={stage} tabIndex={-1} aria-label="Asset variations">
          <div className="creator-stagebar">
            <h2 className="creator-clip">
              {revision
                ? `Revise ${revision.name} · v${revision.previous.version}`
                : board
                  ? "All batches"
                  : batch >= 0
                    ? `Batch ${batch + 1}`
                    : `Create ${kindLabels[kind].toLowerCase()}`}
            </h2>
            {!!results.length && !revision && (
              <span className="creator-subtle">
                · {results.length} {results.length === 1 ? "variation" : "variations"}
              </span>
            )}
            {revision && (
              <button
                type="button"
                className="creator-button"
                onClick={() => registry.set(atom, { ...registry.get(atom), revision: null })}
              >
                Exit revision
              </button>
            )}
            <div className="creator-grow" />
            <div className="creator-views" role="group" aria-label="Variation view">
              <button
                type="button"
                className="creator-button"
                aria-label="Focus view"
                title="Focus view"
                aria-pressed={!board}
                onClick={() => edit({ board: false })}
              >
                <Scan size={15} />
              </button>
              <button
                type="button"
                className="creator-button"
                aria-label="All variations"
                title="All variations"
                aria-pressed={board}
                disabled={!results.length}
                onClick={() => edit({ board: true })}
              >
                <LayoutGrid size={15} />
              </button>
            </div>
          </div>
          {board ? (
            <div className="creator-board">
              {batches.toReversed().map((group, offset) => (
                <section key={group.results[0]?.id}>
                  <h3 title={group.prompt}>
                    <Layers size={14} />
                    Batch {batches.length - offset}
                    <span className="creator-clip">{group.prompt}</span>
                  </h3>
                  <div className="creator-grid">
                    {group.results.map((sample) => (
                      <div className="creator-tile" key={sample.id}>
                        <button
                          type="button"
                          className="creator-art"
                          aria-label={`View ${sample.name}`}
                          aria-pressed={selected?.id === sample.id}
                          onClick={() => show(sample)}
                        >
                          <Art sample={sample} />
                        </button>
                        <KeepButton
                          sample={sample}
                          kept={isKept(sample)}
                          toggle={keep}
                          disabled={keepDisabled(sample)}
                          saved={session.saved.includes(sample.id)}
                          compact
                        />
                        <p className="creator-clip" title={sample.name}>
                          {sample.name}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : selected ? (
            <>
              <div className="creator-frame">
                <button
                  type="button"
                  className="creator-button creator-pager"
                  aria-label="Previous variation"
                  title="Previous variation (←)"
                  disabled={variations.length < 2}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft size={17} />
                </button>
                {active && <FocusMedia key={selected.id} sample={selected} file={api.file} />}
                <button
                  type="button"
                  className="creator-button creator-pager"
                  aria-label="Next variation"
                  title="Next variation (→)"
                  disabled={variations.length < 2}
                  onClick={() => step(1)}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
              <div className="creator-caption">
                <span className="creator-subtle" aria-live="polite">
                  {base ? "Base revision" : `${index + (revision ? 0 : 1)} / ${results.length}`}
                </span>
                <strong className="creator-clip">{selected.name}</strong>
                <span className="creator-subtle">{formats[selected.mime]}</span>
                <button
                  type="button"
                  className="creator-button"
                  title="Download variation"
                  aria-label={`Download ${selected.name}`}
                  onClick={() => download(selected)}
                >
                  <Download size={15} />
                </button>
                {!base && (
                  <KeepButton
                    sample={selected}
                    kept={isKept(selected)}
                    toggle={keep}
                    disabled={keepDisabled(selected)}
                    saved={session.saved.includes(selected.id)}
                  />
                )}
              </div>
              {variations.length > 1 && (
                <div
                  className="creator-strip"
                  ref={strip}
                  role="group"
                  aria-label="Variation filmstrip"
                >
                  {variations.map((sample, position) => (
                    <button
                      type="button"
                      key={sample.id}
                      className="creator-art"
                      title={sample.name}
                      aria-label={`View variation ${position + 1}: ${sample.name}`}
                      aria-pressed={sample.id === selected.id}
                      onClick={() => show(sample)}
                    >
                      <Art sample={sample} />
                      {isKept(sample) && (
                        <span className="creator-pin">
                          <Check size={10} />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="creator-empty">
              <TypeIcon size={28} />
              <p>
                {pending === "generate"
                  ? "Generating variations…"
                  : "Your first batch will appear here"}
              </p>
            </div>
          )}
          <form
            className="creator-prompt"
            onSubmit={(event) => {
              event.preventDefault();
              void generate();
            }}
          >
            <textarea
              ref={field}
              aria-label="Generation prompt"
              placeholder={
                session.generator === "blender"
                  ? "Describe a crate, pine, mushroom, crystal, barrel or boulder and its color…"
                  : examplePrompts[kind]
              }
              value={prompt}
              rows={2}
              maxLength={2000}
              onChange={(event) => edit({ prompt: event.target.value })}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  (event.ctrlKey || event.metaKey) &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  void generate();
                }
              }}
            />
            <div className="creator-prompttools">
              {canReference(kind, session.generator) && (selected || reference) && (
                <button
                  type="button"
                  className="creator-button creator-reference"
                  aria-pressed={!!reference}
                  title={
                    reference
                      ? `Remove reference: ${reference.name}`
                      : "Use the selected variation as a reference"
                  }
                  onClick={() => edit({ reference: reference ? null : (selected ?? null) })}
                >
                  {reference ? <Check size={14} /> : <ImagePlus size={14} />}
                  <span className="creator-clip">
                    {reference ? reference.name : "Use as reference"}
                  </span>
                </button>
              )}
              <div className="creator-grow" />
              <select
                aria-label="Generator"
                disabled={!!pending}
                className="creator-select"
                value={session.generator}
                onChange={(event) => {
                  const choices: readonly AssetGenerator[] = generators[kind];
                  const generator = choices.find((value) => value === event.target.value);
                  if (generator)
                    edit({
                      generator,
                      reference: null,
                      count: online(generator) ? 1 : 4,
                      error: "",
                    });
                }}
              >
                {generators[kind].map((generator) => (
                  <option value={generator} key={generator}>
                    {labels[generator]}
                  </option>
                ))}
              </select>
              <select
                aria-label="Batch size"
                disabled={!!pending}
                className="creator-select"
                value={session.count}
                onChange={(event) => {
                  const count = batchSizes.find((value) => String(value) === event.target.value);
                  if (count) edit({ count });
                }}
              >
                {batchSizes.map((count) => (
                  <option value={count} key={count}>
                    {count} {count === 1 ? "result" : "results"}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="creator-primary"
                title="Generate (Ctrl+Enter)"
                aria-keyshortcuts="Control+Enter Meta+Enter"
                disabled={!!pending || !prompt.trim() || needsKey}
              >
                {pending === "generate" ? (
                  <LoaderCircle className="animate-spin" size={15} />
                ) : (
                  <Sparkles size={15} />
                )}
                {pending === "generate" ? "Generating…" : "Generate"}
              </button>
            </div>
            {needsKey ? (
              <p className="creator-subtle mt-2" role="status">
                {!keys
                  ? "Checking API keys…"
                  : !keys.ok
                    ? "Could not read the API key settings."
                    : "Add a key in Settings → API keys or set an override in Settings → Projects."}
              </p>
            ) : (
              online(session.generator) && (
                <p className="creator-subtle mt-2">
                  {session.generator === "openai" || session.generator === "chatgpt"
                    ? "OpenAI"
                    : labels[session.generator]}{" "}
                  will receive your prompt
                  {reference ? " and selected reference" : ""}.{" "}
                  {session.generator === "chatgpt"
                    ? "Uses your ChatGPT plan through Codex. Plan limits apply. No API key fallback."
                    : `Using the ${source === "override" ? "project" : "default"} API key. Charges may apply for ${session.count} ${session.count === 1 ? "result" : "results"}.`}
                </p>
              )
            )}
            {session.error && (
              <p className="creator-error" role="alert">
                {session.error}
              </p>
            )}
          </form>
        </div>
        <aside className="creator-tray" id={trayId} aria-label="Kept variations" hidden={!tray}>
          <div className="creator-trayhead">
            <Bookmark size={15} />
            <h2>Kept</h2>
            <span className="creator-count">{kept.length}</span>
            <div className="creator-grow" />
            <button
              type="button"
              className="creator-button"
              aria-label="Close kept panel"
              title="Close kept panel"
              onClick={() => setTray(false)}
            >
              <PanelRightClose size={15} />
            </button>
          </div>
          <div className="creator-traylist">
            {!kept.length && (
              <p className="creator-kept-empty">Use Keep to shortlist a variation.</p>
            )}
            {kept.map((sample) => (
              <div className="creator-traytile" key={sample.id}>
                <button
                  type="button"
                  className="creator-art"
                  aria-label={`View kept variation ${sample.name}`}
                  aria-pressed={selected?.id === sample.id}
                  onClick={() => show(sample)}
                >
                  <Art sample={sample} />
                </button>
                <div className="creator-traycaption">
                  <span className="creator-clip" title={sample.name}>
                    {sample.name}
                  </span>
                  <button
                    type="button"
                    className="creator-button"
                    aria-label={`Remove ${sample.name} from Kept`}
                    title="Remove from Kept"
                    disabled={pending === "save"}
                    onClick={() => keep(sample)}
                  >
                    <BookmarkCheck size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="creator-trayfoot">
            <button
              type="button"
              className="creator-primary"
              disabled={!!pending || !kept.length}
              onClick={save}
            >
              {pending === "save" ? (
                <LoaderCircle className="animate-spin" size={15} />
              ) : (
                <FolderInput size={15} />
              )}
              {pending === "save" ? "Saving…" : revision ? "Save revision" : "Save to catalog"}
            </button>
            <p>
              {revision
                ? "Keep one variation."
                : atLimit
                  ? `Save the ${maxKept} kept variations to make room for more.`
                  : "Saves as drafts."}
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
