import { useMessages } from "../i18n/runtime.ts";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { type Asset, AssetKind, type AssetSample, type Project } from "@rofoundry/contracts";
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
  AudioLines,
  Maximize2,
  Minimize2,
  Scan,
  Sparkles,
} from "lucide-react";
import { type KeyboardEvent, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { formats, kindIcons } from "./catalogModel.ts";
import { ModelSetting } from "../ModelSetting.tsx";
import { availableScriptModel } from "../modelPreferences.ts";
import { setScriptModel, usePreferences } from "../providers.ts";
import { useApiKeyStatus } from "../ApiKeys.tsx";
import { Select } from "../ui/select.tsx";
import {
  type CreationSession,
  type CreatorStart,
  batchSizes,
  canReference,
  creatorState,
  generators,
  generateBatch,
  online,
  type SessionGenerator,
  makeRequest,
  maxKept,
  saveItems,
  sessionFor,
  sessionKey,
  startCreation,
  toggleKept,
} from "./creatorState.ts";
import type { AssetsApi } from "./useAssets.ts";
import { AudioPlayer } from "./AudioPlayer.tsx";
import { ModelPreview } from "./ModelPreview.tsx";
import { OriginalImage } from "./OriginalImage.tsx";
import "./creator.css";

type Props = {
  project: Project;
  api: AssetsApi;
  active: boolean;
  start: CreatorStart | null;
  onCatalog: (saved?: readonly Asset[]) => void;
};

const suggestions = {
  thumbnail: [
    ["island", "Tropical island on a turquoise sea at sunrise"],
    ["space", "Violet planets in deep space with a glowing orbit"],
    ["lake", "Golden sunset over a mountain lake"],
  ],
  icon: [
    ["lightning", "Golden lightning bolt badge"],
    ["leaf", "Bright emerald leaf on a dark forest badge"],
    ["star", "A violet magic star with a silver outline"],
  ],
  image: [
    ["winter", "Snowy peaks at the frozen lake"],
    ["canyon", "Red canyon at dusk with layered cliffs"],
    ["coast", "Turquoise ocean and a lush green island"],
  ],
  model: [
    ["crystals", "Purple crystal cluster on a rock base"],
    ["mushrooms", "A cluster of red mushrooms with white spots"],
    ["pine", "A low-poly evergreen pine tree"],
  ],
  music: [
    ["village", "A cozy ambient village theme with warm keys and a gentle melody"],
    ["arcade", "An upbeat chiptune loop for a retro arcade level"],
    ["battle", "An epic battle theme with driving drums and a tense melody"],
  ],
  sound: [
    ["coin", "A bright two-note chime for collecting a coin"],
    ["dash", "A short, airy whoosh for a quick dash"],
    ["rain", "Soft rain falling on a rooftop, seamless loop"],
  ],
} as const;

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function Art({ sample }: { sample: AssetSample }) {
  const Icon = kindIcons[sample.kind];
  return sample.preview.startsWith("data:image/png;base64,") ? (
    <img src={sample.preview} alt="" draggable={false} />
  ) : (
    <Icon aria-hidden="true" size={20} />
  );
}

function FocusMedia({ sample, file }: { sample: AssetSample; file: AssetsApi["file"] }) {
  if (sample.kind === "model") return <ModelPreview sample={sample} file={file} />;
  return (
    <div className="creator-media" data-kind={sample.kind}>
      <OriginalImage sample={sample} file={file} />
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
  const t = useMessages();
  return (
    <button
      type="button"
      className="creator-button creator-keep"
      aria-pressed={kept || saved}
      aria-label={saved ? t.assets.isSaved(sample.name) : t.assets.keepNamed(sample.name)}
      title={saved ? t.assets.savedCatalog : kept ? t.assets.removeKeptKey : t.assets.keepKey}
      onClick={() => toggle(sample)}
      disabled={disabled || saved}
    >
      {saved ? <Check size={14} /> : kept ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
      {!compact && (saved ? t.assets.saved : kept ? t.assets.selected : t.assets.keep)}
    </button>
  );
}

export function Creator({ project, api, active, start, onCatalog }: Props) {
  const t = useMessages();
  const registry = useContext(RegistryContext);
  const labels = { ...t.assets.generators, blender: t.assets.blenderPresets };
  const atom = creatorState(project.id);
  const state = useAtomValue(atom);
  const { kind, revision, tray } = state;
  const [expandedFor, setExpandedFor] = useState<CreatorStart | null>(null);
  const expanded = !!start && expandedFor === start;
  const key = sessionKey(state);
  const session = sessionFor(state);
  const scriptModel = availableScriptModel(usePreferences());
  const agent = kind === "model" && !!scriptModel;
  const provider =
    session.generator === "openai" || session.generator === "elevenlabs" ? session.generator : null;
  const keys = useApiKeyStatus(project.id, !!provider && active);
  const source = provider && keys?.ok ? keys.sources[provider] : undefined;
  const needsKey = !!provider && (!source || source === "missing");
  const { prompt, batches, kept, pending, reference, board } = session;
  const results = batches.flatMap((batch) => batch.results);
  const variations = revision ? [revision.source, ...results] : results;
  const index = variations.findIndex((sample) => sample.id === session.selected);
  const selected = variations[index];
  const audio = kind === "sound" || kind === "music";
  const shortlist = audio && !revision && results.length > 1;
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
    if (active && audio) {
      stage.current
        ?.querySelector('.audio-row[data-current="true"]')
        ?.scrollIntoView({ block: "nearest" });
    }
    const current = strip.current;
    const tile = current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (current && tile) {
      current.scrollLeft = tile.offsetLeft - (current.clientWidth - tile.clientWidth) / 2;
    }
  }, [active, audio, board, expanded, tray, selected?.id]);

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
    const request = makeRequest(current.kind, from, scriptModel);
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
    const direct = audio && !shortlist && selected && !base && !from.saved.includes(selected.id);
    const items = saveItems(direct ? [selected] : from.kept, api.assets, current.revision);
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
    if (
      event.target instanceof Element &&
      event.target.closest('[role="listbox"], [role="combobox"]')
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (expanded) {
        setExpandedFor(null);
      } else if (board) {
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
    if (audio && event.key === " " && event.target === stage.current) {
      event.preventDefault();
      if (!event.repeat) stage.current.querySelector<HTMLButtonElement>(".audio-play")?.click();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    } else if (
      event.key.toLowerCase() === "k" &&
      selected &&
      !base &&
      (!audio || shortlist) &&
      !event.repeat
    ) {
      event.preventDefault();
      keep(selected);
    }
  }

  const saveButton = (
    <button
      type="button"
      className="creator-primary"
      disabled={!!pending || !kept.length}
      onClick={save}
      title={revision ? t.assets.saveRevisionHint : t.assets.saveDraftsHint}
    >
      {pending === "save" ? (
        <LoaderCircle className="animate-spin" size={15} />
      ) : (
        <FolderInput size={15} />
      )}
      {pending === "save"
        ? t.assets.saving
        : revision
          ? t.assets.saveRevision
          : t.assets.saveCatalog}
    </button>
  );

  const empty = (
    <div className="creator-start">
      {audio ? <AudioLines size={32} /> : <TypeIcon size={32} />}
      <h2>
        {pending === "generate"
          ? kind === "music"
            ? t.assets.composing
            : t.assets.generatingVariations
          : t.assets.create[kind]}
      </h2>
      {pending !== "generate" && (
        <>
          <p>
            {kind === "music"
              ? t.assets.musicHint
              : kind === "sound"
                ? t.assets.soundHint
                : t.assets.firstBatch}
          </p>
          <div>
            {suggestions[kind].map(([title, text]) => (
              <button
                type="button"
                key={title}
                className="creator-button"
                onClick={() => {
                  edit({ prompt: text });
                  field.current?.focus();
                }}
              >
                {t.assets.suggestions[title]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );

  return (
    <div
      className="creator"
      data-kind={kind}
      data-audio={audio}
      data-expanded={expanded && !audio && !board && !!selected}
      onKeyDown={handleKeys}
    >
      <div className="creator-typebar">
        <div className="creator-types" role="group" aria-label={t.assets.assetType}>
          {AssetKind.literals.map((value) => {
            const Icon = kindIcons[value];
            return (
              <button
                type="button"
                key={value}
                className="creator-button"
                aria-pressed={value === kind}
                onClick={() => {
                  setExpandedFor(null);
                  const current = registry.get(atom);
                  if (current.kind !== value) {
                    registry.set(atom, { ...current, kind: value, revision: null });
                  }
                }}
              >
                <Icon size={15} />
                {value === "model" ? "3D" : t.assets.kinds[value]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="creator-body">
        <div
          className="creator-stage"
          ref={stage}
          tabIndex={-1}
          aria-label={t.assets.assetVariations}
        >
          {((!audio && selected) || revision) && (
            <div className="creator-stagebar">
              <h2 className="creator-clip">
                {revision
                  ? t.assets.reviseVersion(revision.name, revision.previous.version)
                  : board
                    ? t.assets.allBatches
                    : batch >= 0
                      ? t.assets.batch((batch + 1).toLocaleString(t.tag))
                      : t.assets.createKind(t.assets.kinds[kind])}
              </h2>
              {!!results.length && !revision && (
                <span className="creator-subtle">
                  · {t.assets.variations(results.length, t.tag)}
                </span>
              )}
              {revision && (
                <button
                  type="button"
                  className="creator-button"
                  onClick={() => {
                    setExpandedFor(null);
                    registry.set(atom, { ...registry.get(atom), revision: null });
                  }}
                >
                  {t.assets.exitRevision}
                </button>
              )}
              <div className="creator-grow" />
              {!audio && (
                <>
                  {!board && (
                    <button
                      className="creator-button creator-expand"
                      type="button"
                      aria-label={expanded ? t.assets.exitExpanded : t.assets.expand}
                      title={expanded ? t.assets.exitExpandedKey : t.assets.expand}
                      onClick={() => setExpandedFor(expanded ? null : start)}
                    >
                      {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                    </button>
                  )}
                  <div className="creator-views" role="group" aria-label={t.assets.variationView}>
                    <button
                      type="button"
                      className="creator-button"
                      aria-label={t.assets.focusView}
                      title={t.assets.focusView}
                      aria-pressed={!board}
                      onClick={() => edit({ board: false })}
                    >
                      <Scan size={15} /> {t.assets.focus}
                    </button>
                    <button
                      type="button"
                      className="creator-button"
                      aria-label={t.assets.allVariations}
                      title={t.assets.allVariations}
                      aria-pressed={board}
                      disabled={!results.length}
                      onClick={() => {
                        setExpandedFor(null);
                        edit({ board: true });
                      }}
                    >
                      <LayoutGrid size={15} /> {t.assets.board}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="creator-button creator-kept-toggle"
                    ref={trayToggle}
                    aria-expanded={tray}
                    aria-controls={trayId}
                    onClick={() => setTray(!tray)}
                  >
                    <PanelRight size={15} /> {t.assets.kept}{" "}
                    <span className="creator-count">{kept.length}</span>
                  </button>
                  {!tray && kept.length > 0 && saveButton}
                </>
              )}
            </div>
          )}
          {audio ? (
            <div className="creator-listen">
              {selected ? (
                <>
                  {active && (
                    <AudioPlayer
                      sample={selected}
                      file={api.file}
                      label={
                        base
                          ? t.assets.original
                          : t.assets.take((index + (revision ? 0 : 1)).toLocaleString(t.tag))
                      }
                      actions={
                        <>
                          <button
                            type="button"
                            className="creator-button"
                            title={t.assets.download}
                            aria-label={t.assets.downloadNamed(selected.name)}
                            onClick={() => download(selected)}
                          >
                            <Download size={16} />
                          </button>
                          {!base && (
                            <button
                              type="button"
                              className="creator-button audio-save"
                              disabled={
                                !!pending ||
                                (shortlist ? !kept.length : session.saved.includes(selected.id))
                              }
                              onClick={save}
                            >
                              {pending === "save" ? (
                                <LoaderCircle size={15} className="animate-spin" />
                              ) : (
                                <FolderInput size={15} />
                              )}
                              {pending === "save"
                                ? t.assets.saving
                                : revision
                                  ? t.assets.saveRevision
                                  : shortlist
                                    ? t.assets.saveKept(kept.length)
                                    : session.saved.includes(selected.id)
                                      ? t.assets.saved
                                      : t.assets.saveCatalog}
                            </button>
                          )}
                        </>
                      }
                    />
                  )}
                  {variations.length > 1 && (
                    <div className="audio-takes">
                      <div className="audio-takes-title">
                        <h3>
                          {t.assets.takes}{" "}
                          <span className="creator-count">
                            {results.length.toLocaleString(t.tag)}
                          </span>
                        </h3>
                        <span>
                          {revision
                            ? t.assets.selectTake
                            : atLimit
                              ? t.assets.saveTakes
                              : t.assets.keepTakes}
                        </span>
                      </div>
                      <div className="audio-rows" role="group" aria-label={t.assets.audioTakes}>
                        {variations.map((sample, position) => {
                          const number = position + (revision ? 0 : 1);
                          const current = sample.id === selected.id;
                          return (
                            <div key={sample.id} className="audio-row" data-current={current}>
                              <button
                                type="button"
                                aria-pressed={current}
                                onClick={() => show(sample)}
                                title={t.assets.selectTakeHint(sample.prompt)}
                              >
                                <span>
                                  {current ? <AudioLines size={16} /> : <TypeIcon size={15} />}
                                </span>
                                <strong>
                                  {number
                                    ? t.assets.take(number.toLocaleString(t.tag))
                                    : t.assets.original}
                                </strong>
                                <span className="creator-clip">{sample.prompt}</span>
                                <small>{labels[sample.generator]}</small>
                              </button>
                              {shortlist && (
                                <KeepButton
                                  sample={sample}
                                  kept={isKept(sample)}
                                  toggle={keep}
                                  disabled={keepDisabled(sample)}
                                  saved={session.saved.includes(sample.id)}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                empty
              )}
            </div>
          ) : board ? (
            <div className="creator-board">
              {batches.toReversed().map((group, offset) => (
                <section key={group.results[0]?.id}>
                  <h3 title={group.prompt}>
                    <Layers size={14} />
                    {t.assets.batch((batches.length - offset).toLocaleString(t.tag))}
                    <span className="creator-clip">{group.prompt}</span>
                  </h3>
                  <div className="creator-grid">
                    {group.results.map((sample) => (
                      <div className="creator-tile" key={sample.id}>
                        <button
                          type="button"
                          className="creator-art"
                          aria-label={t.assets.view(sample.name)}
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
              <div className="creator-frame" data-single={variations.length === 1}>
                <button
                  type="button"
                  className="creator-button creator-pager"
                  aria-label={t.assets.previous}
                  title={t.assets.previousKey}
                  disabled={variations.length < 2}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft size={17} />
                </button>
                {active && <FocusMedia key={selected.id} sample={selected} file={api.file} />}
                <button
                  type="button"
                  className="creator-button creator-pager"
                  aria-label={t.assets.next}
                  title={t.assets.nextKey}
                  disabled={variations.length < 2}
                  onClick={() => step(1)}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
              <div className="creator-caption">
                <span className="creator-subtle" aria-live="polite">
                  {base
                    ? t.assets.baseRevision
                    : `${(index + (revision ? 0 : 1)).toLocaleString(t.tag)} / ${results.length.toLocaleString(t.tag)}`}
                </span>
                <strong className="creator-clip" title={selected.name}>
                  {selected.name}
                </strong>
                <span className="creator-subtle">{formats[selected.mime]}</span>
                <button
                  type="button"
                  className="creator-button"
                  title={t.assets.downloadVariation}
                  aria-label={t.assets.downloadNamed(selected.name)}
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
                  aria-label={t.assets.filmstrip}
                >
                  {variations.map((sample, position) => (
                    <button
                      type="button"
                      key={sample.id}
                      className="creator-art"
                      title={revision && position === 0 ? t.assets.original : sample.name}
                      aria-label={t.assets.viewVariation(
                        (position + 1).toLocaleString(t.tag),
                        sample.name,
                      )}
                      aria-pressed={sample.id === selected.id}
                      onClick={() => show(sample)}
                    >
                      <Art sample={sample} />
                      {revision && position === 0 && (
                        <span className="creator-original">v{revision.previous.version}</span>
                      )}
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
            empty
          )}
          {expanded && session.error && (
            <p className="creator-error" role="alert">
              {session.error}
            </p>
          )}
          <form
            className="creator-prompt"
            onSubmit={(event) => {
              event.preventDefault();
              void generate();
            }}
          >
            <div className="creator-prompt-label">
              <strong>{t.assets.promptFor(t.assets.kinds[kind])}</strong>
              {!audio && (
                <span>
                  {kind === "model" ? "FBX" : kind === "thumbnail" ? "16:9 · PNG" : t.assets.square}
                </span>
              )}
              {kind === "music" && <span>{t.assets.loopLength}</span>}
            </div>
            <textarea
              ref={field}
              aria-label={t.assets.generationPrompt}
              placeholder={agent ? t.assets.modelPrompt : t.assets.placeholders[kind]}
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
                    reference ? t.assets.removeReference(reference.name) : t.assets.referenceHint
                  }
                  onClick={() => edit({ reference: reference ? null : (selected ?? null) })}
                >
                  {reference ? (
                    <Check size={14} />
                  ) : audio ? (
                    <AudioLines size={14} />
                  ) : (
                    <ImagePlus size={14} />
                  )}
                  <span className="creator-clip">
                    {reference ? reference.name : t.assets.reference}
                  </span>
                </button>
              )}
              <div className="creator-grow" />
              {kind === "model" ? (
                <ModelSetting
                  scope="script"
                  value={scriptModel}
                  onChange={setScriptModel}
                  disabled={!!pending}
                />
              ) : (
                <Select<SessionGenerator>
                  label={t.assets.generator}
                  disabled={!!pending}
                  value={session.generator}
                  items={generators[kind].map((value) => ({ value, label: labels[value] }))}
                  onValueChange={(generator) =>
                    edit({
                      generator,
                      reference: null,
                      count: online(generator) ? 1 : 4,
                      error: "",
                    })
                  }
                />
              )}
              <Select
                label={t.assets.batchSize}
                disabled={!!pending}
                value={String(session.count)}
                items={batchSizes.map((count) => ({
                  value: String(count),
                  label: t.assets.results(count),
                }))}
                onValueChange={(next) => {
                  const count = batchSizes.find((value) => String(value) === next);
                  if (count) edit({ count });
                }}
              />
              <button
                type="submit"
                className="creator-primary"
                title={t.assets.generateKey}
                aria-keyshortcuts="Control+Enter Meta+Enter"
                disabled={!!pending || !prompt.trim() || needsKey}
              >
                {pending === "generate" ? (
                  <LoaderCircle className="animate-spin" size={15} />
                ) : (
                  <Sparkles size={15} />
                )}
                {pending === "generate" ? t.assets.generating : t.assets.generate}
              </button>
            </div>
            {needsKey ? (
              <p className="creator-subtle mt-2" role="status">
                {!keys ? t.assets.checkingKeys : !keys.ok ? t.assets.keyError : t.assets.addKey}
              </p>
            ) : (
              online(session.generator) && (
                <p className="creator-subtle mt-2">
                  {t.assets.recipient(
                    session.generator === "openai" || session.generator === "chatgpt"
                      ? "OpenAI"
                      : labels[session.generator],
                    !!reference,
                  )}{" "}
                  {session.generator === "chatgpt"
                    ? t.assets.plan
                    : t.assets.charges(source === "override", session.count)}
                </p>
              )
            )}
            {!expanded && session.error && (
              <p className="creator-error" role="alert">
                {session.error}
              </p>
            )}
          </form>
        </div>
        {!audio && selected && (
          <aside
            className="creator-tray"
            id={trayId}
            aria-label={t.assets.keptVariations}
            hidden={!tray}
          >
            <div className="creator-trayhead">
              <Bookmark size={15} />
              <h2>{t.assets.kept}</h2>
              <span className="creator-count">{kept.length}</span>
              <div className="creator-grow" />
              <button
                type="button"
                className="creator-button"
                aria-label={t.assets.closeKept}
                title={t.assets.closeKept}
                onClick={() => setTray(false)}
              >
                <PanelRightClose size={15} />
              </button>
            </div>
            <div className="creator-traylist">
              {!kept.length && <p className="creator-kept-empty">{t.assets.keepHint}</p>}
              {kept.map((sample) => (
                <div className="creator-traytile" key={sample.id}>
                  <button
                    type="button"
                    className="creator-art"
                    aria-label={t.assets.viewKept(sample.name)}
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
                      aria-label={t.assets.removeNamed(sample.name)}
                      title={t.assets.removeKept}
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
              {saveButton}
              <p>
                {revision
                  ? t.assets.keepOne
                  : atLimit
                    ? t.assets.makeRoom(maxKept)
                    : t.assets.saveHint}
              </p>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
