import { messagesAtom, registry, useMessages } from "../i18n/runtime.ts";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { StoryBundle, StoryControl, StoryNode, ThreadId } from "@rofoundry/contracts";
import * as Cause from "effect/Cause";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  LoaderCircle,
  MessageSquarePlus,
  Monitor,
  MousePointer2,
  Pin,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { runtime, Session } from "../atoms.ts";
import { draftMessage } from "../drafts.ts";
import { mountStory } from "../storyPlayer.ts";
import {
  hits,
  pick,
  pathOf,
  appendStoryComments,
  type StoryComment,
  type Selection,
} from "../storyScene.ts";
import { Select } from "../ui/select.tsx";
import "./storyViewer.css";

type Props = {
  threadId: ThreadId;
  story: string;
  onThread: (id: ThreadId) => void;
};

const devices = {
  Desktop: { width: 960, height: 540, icon: Monitor },
  Tablet: { width: 1024, height: 768, icon: Tablet },
  Phone: { width: 390, height: 844, icon: Smartphone },
} as const;
type Device = keyof typeof devices;
type Player = Awaited<ReturnType<typeof mountStory>>;
type SessionState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "play"; player: Player }
  | { kind: "comment"; player: Player; nodes: readonly StoryNode[]; selection?: Selection };
function Loading({ children }: { children: string }) {
  return (
    <div role="status" className="story-status">
      <LoaderCircle size={16} className="animate-spin" />
      {children}
    </div>
  );
}

const storySource = (threadId: ThreadId, story: string, rebuild: boolean) =>
  runtime
    .atom(
      Stream.unwrap(
        Session.useSync(({ client }) => client.storyBundle({ threadId, story, rebuild })),
      ),
    )
    .pipe(Atom.setIdleTTL(0));

export default function StoryViewer(props: Props) {
  const t = useMessages();
  const { threadId, story } = props;
  const [revision, restart] = useState(0);
  const source = useMemo(
    () => storySource(threadId, story, revision > 0),
    [threadId, story, revision],
  );
  const result = useAtomValue(source);
  const [pins, setPins] = useState<readonly StoryComment[]>([]);
  const setDraft = useAtomSet(draftMessage(threadId));
  function toDraft(current?: StoryComment) {
    const comments = current ? [...pins, current] : pins;

    setDraft((previous) => appendStoryComments(previous, story, comments));
    setPins([]);
    props.onThread(threadId);
  }
  const failure = AsyncResult.isFailure(result) ? Cause.squash(result.cause) : undefined;
  return (
    <section className="story-viewer" aria-label={t.projects.story}>
      <div className="m5-catalog-bar">
        <h2 className="truncate font-mono text-xs" title={story}>
          {story}
        </h2>
        <button
          className="m5-catalog-button"
          disabled={AsyncResult.isInitial(result)}
          onClick={() => restart(revision + 1)}
        >
          <RefreshCw size={14} />
          {t.projects.rebuild}
        </button>
      </div>
      {AsyncResult.isSuccess(result) ? (
        <Preview
          key={revision}
          bundle={result.value}
          pins={pins}
          setPins={setPins}
          toDraft={toDraft}
        />
      ) : failure ? (
        <p role="alert" className="story-status">
          {failure instanceof Error ? failure.message : t.projects.storyError}
        </p>
      ) : (
        <Loading>{t.projects.preparingStory}</Loading>
      )}
    </section>
  );
}

function Preview({
  bundle,
  pins,
  setPins,
  toDraft,
}: {
  bundle: StoryBundle;
  pins: readonly StoryComment[];
  setPins: (pins: readonly StoryComment[]) => void;
  toDraft: (current?: StoryComment) => void;
}) {
  const t = useMessages();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [session, setSession] = useState<SessionState>({ kind: "loading" });
  const [device, setDevice] = useState<Device>("Desktop");
  const [zoom, setZoom] = useState("Fit");
  const [overrides, setOverrides] = useState<readonly StoryControl[]>([]);
  const [controls, setControls] = useState<readonly StoryControl[]>([]);
  const [note, setNote] = useState("");
  const [hover, setHover] = useState<StoryNode>();
  const viewport = devices[device];
  const { width, height, icon: DeviceIcon } = viewport;
  const playing = session.kind === "play";
  const commenting = session.kind === "comment";
  const selection = commenting ? session.selection : undefined;
  const target = selection?.target;
  const highlight = hover ?? target;
  const current =
    selection && note.trim() ? { selection, viewport, controls, message: note.trim() } : undefined;

  useEffect(() => {
    const view = canvas.current;
    if (!view) return undefined;
    const abort = new AbortController();
    let player: Player | undefined;
    const fail = (message: string) => {
      if (!abort.signal.aborted) setSession({ kind: "error", message });
    };
    async function start(element: HTMLCanvasElement) {
      try {
        player = await mountStory(element, bundle, viewport, overrides, fail, abort.signal);
        if (abort.signal.aborted) player.dispose();
        else {
          setControls(overrides.length ? overrides : player.controls);
          setSession({ kind: "play", player });
        }
      } catch (error) {
        fail(
          error instanceof Error ? error.message : registry.get(messagesAtom).projects.startError,
        );
      }
    }
    void start(view);
    return () => {
      abort.abort();
      player?.dispose();
    };
  }, [bundle, viewport, overrides]);

  function inspect() {
    if (!playing) return;
    const { player } = session;
    try {
      player.pause();
      setSession({ kind: "comment", player, nodes: player.scene() });
    } catch (error) {
      setSession({
        kind: "error",
        message: error instanceof Error ? error.message : t.projects.pauseError,
      });
    }
  }

  function play() {
    if (!commenting) return;
    if (current) setPins([...pins, current]);
    setHover(undefined);
    setNote("");
    session.player.play();
    setSession({ kind: "play", player: session.player });
  }

  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) * width) / box.width,
      y: ((event.clientY - box.top) * height) / box.height,
    };
  }

  return (
    <div className="story-layout">
      <div className="story-main">
        <div className="story-tools">
          <DeviceIcon size={15} />
          <Select<Device>
            label={t.projects.device}
            variant="ghost"
            value={device}
            disabled={commenting}
            items={(["Desktop", "Tablet", "Phone"] as const).map((name) => ({
              value: name,
              label:
                t.projects.devices[name] +
                " · " +
                devices[name].width +
                " × " +
                devices[name].height,
            }))}
            onValueChange={(next) => {
              if (device !== next) {
                setSession({ kind: "loading" });
                setOverrides(controls);
                setDevice(next);
              }
            }}
          />
          <Select
            label={t.projects.zoom}
            variant="ghost"
            value={zoom}
            items={["Fit", "50", "75", "100", "125", "150", "200"].map((value) => ({
              value,
              label: value === "Fit" ? t.projects.fit : t.projects.percent(Number(value)),
            }))}
            onValueChange={setZoom}
          />
          <div className="ml-auto flex gap-1">
            <button
              type="button"
              className="m5-catalog-button"
              aria-pressed={playing}
              onClick={play}
              disabled={!playing && !commenting}
            >
              <Play size={14} />
              {t.projects.play}
            </button>
            <button
              type="button"
              className="m5-catalog-button"
              aria-pressed={commenting}
              onClick={inspect}
              disabled={!playing && !commenting}
            >
              <MessageSquarePlus size={14} />
              {t.projects.comment}
            </button>
          </div>
        </div>
        <div className="story-stage">
          {session.kind === "loading" && <Loading>{t.projects.startingPreview}</Loading>}
          {session.kind === "error" && (
            <p role="alert" className="story-status">
              {session.message}
            </p>
          )}
          <div
            className="story-frame"
            style={{
              width:
                zoom === "Fit"
                  ? "min(100cqw, " + (100 * width) / height + "cqh)"
                  : (width * Number(zoom)) / 100,
              aspectRatio: width + "/" + height,
              visibility: playing || commenting ? "visible" : "hidden",
            }}
          >
            <canvas
              key={bundle.id}
              ref={canvas}
              aria-label={t.projects.storyPreview}
              data-ready={playing || commenting}
              tabIndex={playing ? 0 : -1}
            />
            {commenting && (
              <div
                className="story-picker"
                aria-label={t.projects.selectElement}
                onPointerMove={(event) => {
                  const { x, y } = point(event);
                  setHover(pick(session.nodes, x, y));
                }}
                onPointerLeave={() => setHover(undefined)}
                onPointerDown={(event) => {
                  const { x, y } = point(event);
                  const layers = hits(session.nodes, x, y);
                  const top = layers[0];
                  if (!top) return;
                  if (current) setPins([...pins, current]);
                  setNote("");
                  setHover(undefined);
                  setSession({
                    ...session,
                    selection: { id: crypto.randomUUID(), target: top, layers, x, y },
                  });
                }}
              >
                {highlight && (
                  <div
                    className="story-highlight"
                    style={{
                      left: (100 * highlight.rect[0]) / width + "%",
                      top: (100 * highlight.rect[1]) / height + "%",
                      width: (100 * highlight.rect[2]) / width + "%",
                      height: (100 * highlight.rect[3]) / height + "%",
                      transform: "rotate(" + highlight.rotation + "deg)",
                    }}
                  />
                )}
                {pins.map(
                  (pin, index) =>
                    pin.viewport === viewport &&
                    pin.controls === controls && (
                      <span
                        key={pin.selection.id}
                        className="story-pin"
                        style={{
                          left: (100 * pin.selection.x) / width + "%",
                          top: (100 * pin.selection.y) / height + "%",
                        }}
                      >
                        {(index + 1).toLocaleString(t.tag)}
                      </span>
                    ),
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      <aside className="story-inspector">
        {commenting ? (
          <section>
            <h3>
              <MousePointer2 size={15} />
              {t.projects.selection}
            </h3>
            {selection && target ? (
              <>
                <Select
                  label={t.projects.element}
                  value={String(target.id)}
                  items={selection.layers.map((layer) => ({
                    value: String(layer.id),
                    label: pathOf(layer),
                  }))}
                  onValueChange={(id) => {
                    const layer = selection.layers.find((item) => String(item.id) === id);
                    if (layer)
                      setSession({ ...session, selection: { ...selection, target: layer } });
                  }}
                />
                <div className="story-properties">
                  <strong>{target.class}</strong>
                  <span>
                    {Math.round(target.rect[2])} × {Math.round(target.rect[3])}
                  </span>
                </div>
                {target.props?.text && (
                  <p aria-label={t.projects.elementText}>{target.props.text}</p>
                )}
                <textarea
                  aria-label={t.projects.commentSelection}
                  placeholder={t.projects.change}
                  rows={3}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
                <button
                  type="button"
                  className="m5-catalog-button self-start"
                  disabled={!current}
                  onClick={() => {
                    if (current) {
                      setPins([...pins, current]);
                      setNote("");
                      setSession({ kind: "comment", player: session.player, nodes: session.nodes });
                    }
                  }}
                >
                  <Pin size={14} />
                  {t.projects.pinComment}
                </button>
              </>
            ) : (
              <p>{t.projects.commentHint}</p>
            )}
          </section>
        ) : (
          <section>
            <h3>
              <SlidersHorizontal size={15} />
              {t.projects.controls}
            </h3>
            {controls.length === 0 && <p>{t.projects.noControls}</p>}
            {controls.map(({ path, value }, index) => {
              const label = path.join(" / ");
              function update(next: StoryControl["value"]) {
                if (next === value || session.kind !== "play") return;
                const control = { path, value: next };
                session.player.control(control);
                setControls(controls.with(index, control));
              }
              return (
                <label className="story-control" key={JSON.stringify(path)}>
                  {label}
                  {typeof value === "boolean" ? (
                    <input
                      aria-label={label}
                      type="checkbox"
                      checked={value}
                      onChange={(event) => update(event.target.checked)}
                    />
                  ) : (
                    <input
                      aria-label={label}
                      type={typeof value === "number" ? "number" : "text"}
                      defaultValue={value}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      onBlur={(event) => {
                        if (typeof value === "string") update(event.target.value);
                        else if (Number.isFinite(event.target.valueAsNumber))
                          update(event.target.valueAsNumber);
                        else event.target.value = String(value);
                      }}
                    />
                  )}
                </label>
              );
            })}
          </section>
        )}
        {pins.length > 0 && (
          <section>
            <h3>
              {t.projects.comments}{" "}
              <span className="m5-catalog-count">{pins.length.toLocaleString(t.tag)}</span>
            </h3>
            {pins.map((pin, index) => (
              <div className="story-comment" key={pin.selection.id}>
                <span className="story-pin">{(index + 1).toLocaleString(t.tag)}</span>
                <div className="min-w-0">
                  <strong>{pin.selection.target.name}</strong>
                  <p>{pin.message}</p>
                </div>
                <button
                  className="m5-catalog-button m5-catalog-icon"
                  aria-label={t.projects.removeComment((index + 1).toLocaleString(t.tag))}
                  onClick={() => setPins(pins.filter((item) => item !== pin))}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </section>
        )}
        {(commenting || pins.length > 0) && (
          <footer>
            <button
              type="button"
              className="primary w-full"
              disabled={!pins.length && !current}
              onClick={() => toDraft(current)}
            >
              {t.projects.addToDraft}
            </button>
          </footer>
        )}
      </aside>
    </div>
  );
}
