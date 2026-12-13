import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  storyViewport,
  type StoryCommand,
  type StoryControl,
  type StoryEvent,
  type StoryNode,
  type StoryReady,
  type ThreadId,
} from "@hephaistos/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Stream from "effect/Stream";
import { MessageSquarePlus, PanelsTopLeft, Play, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { runtime, Session } from "./atoms.ts";
import { Modal } from "./Dialogs.tsx";
import { draftMessage } from "./drafts.ts";
import { createScene, hits, pick } from "./storyScene.ts";

type Props = { threadId: ThreadId; dismiss: () => void };

const list = Atom.family((threadId: ThreadId) =>
  runtime
    .atom(Session.use(({ client }) => client.listStories({ threadId })))
    .pipe(Atom.setIdleTTL(0)),
);
function describe(cause: Cause.Cause<unknown>) {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : "The story session ended.";
}

export default function StoryDialog(props: Props) {
  const stories = useAtomValue(list(props.threadId));
  const [selected, select] = useState("");
  const [revision, restart] = useState(0);
  const story = selected || (AsyncResult.isSuccess(stories) ? stories.value[0] : undefined);
  return (
    <Modal
      open
      wide="preview"
      title="Stories"
      icon={<PanelsTopLeft size={17} />}
      dismiss={props.dismiss}
    >
      <div className="space-y-3 p-5">
        {AsyncResult.isFailure(stories) ? (
          <p role="alert" className="text-danger">
            {describe(stories.cause)}
          </p>
        ) : AsyncResult.isSuccess(stories) ? (
          story ? (
            <>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Story"
                  className="min-w-0 flex-1 rounded-md border border-edge bg-input px-3 py-2 font-mono text-xs text-ink"
                  value={story}
                  onChange={(e) => {
                    select(e.target.value);
                    restart(0);
                  }}
                >
                  {stories.value.map((path) => (
                    <option key={path}>{path}</option>
                  ))}
                </select>
                <button className="secondary" onClick={() => restart(revision + 1)}>
                  <RefreshCw size={14} />
                  Rebuild
                </button>
              </div>
              <SessionView
                key={story + ":" + revision}
                {...props}
                story={story}
                rebuild={revision > 0}
              />
            </>
          ) : (
            <p className="text-muted">
              No stories in this worktree. Add a Vide or UI Labs .story.luau or .story.tsx file and
              reopen Stories.
            </p>
          )
        ) : (
          <p>Finding stories…</p>
        )}
      </div>
    </Modal>
  );
}

const watchStory = (threadId: ThreadId, story: string, rebuild: boolean) =>
  runtime
    .atom(
      Stream.unwrap(
        Session.useSync(({ client }) => client.watchStory({ threadId, story, rebuild })),
      ),
    )
    .pipe(Atom.setIdleTTL(0));

function SessionView({
  threadId,
  story,
  rebuild,
  dismiss,
}: Props & { story: string; rebuild: boolean }) {
  const [watch] = useState(() => watchStory(threadId, story, rebuild));
  const result = useAtomValue(watch);
  if (AsyncResult.isFailure(result))
    return (
      <p role="alert" className="break-all text-danger">
        {describe(result.cause)}
      </p>
    );
  if (!AsyncResult.isSuccess(result))
    return (
      <p role="status" className="text-muted">
        Preparing the game and mounting the story…
      </p>
    );
  return (
    <Preview
      key={result.value.sessionId}
      threadId={threadId}
      story={story}
      ready={result.value}
      dismiss={dismiss}
    />
  );
}

function point(event: MouseEvent<HTMLCanvasElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return {
    x: ((event.clientX - box.left) * storyViewport.width) / box.width,
    y: ((event.clientY - box.top) * storyViewport.height) / box.height,
  };
}

type Mode =
  | { kind: "play" }
  | { kind: "comment"; selection?: { target: StoryNode; layers: readonly StoryNode[] } };

function Preview({
  threadId,
  story,
  ready,
  dismiss,
}: Props & { story: string; ready: StoryReady }) {
  const { sessionId } = ready;
  const step = useMemo(
    () =>
      runtime.fn((command: StoryCommand) =>
        Session.use(({ client }) => client.stepStory({ threadId, sessionId, command })),
      ),
    [threadId, sessionId],
  );
  const send = useAtomSet(step, { mode: "promiseExit" });
  const setDraft = useAtomSet(draftMessage(threadId));
  const [mode, setMode] = useState<Mode>({ kind: "play" });
  const [controls, setControls] = useState(ready.controls);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene] = useState(() => createScene(ready.scene));
  const nodes = useRef(scene.initial);
  const events = useRef<StoryEvent[]>([]);
  const changes = useRef<StoryControl[]>([]);
  const frozen = useRef<readonly StoryNode[] | null>(null);
  const play = mode.kind === "play";
  const selection = mode.kind === "comment" ? mode.selection : undefined;
  const target = selection?.target;
  useEffect(() => {
    const view = canvas.current;
    if (!view) return undefined;
    let disposed = false;
    let frame = 0;
    let last = performance.now();
    scene.paint(view, nodes.current);
    const tick = async (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!frozen.current) {
        const control = changes.current.shift();
        const result = await send(
          control
            ? { cmd: "control", ...control }
            : { cmd: "frame", dt: Math.max(0, dt), events: events.current.splice(0, 256) },
        );
        if (disposed) return;
        if (Exit.isFailure(result)) {
          setError(describe(result.cause));
          return;
        }
        if (result.value) {
          nodes.current = scene.apply(result.value);
          if (!frozen.current) scene.paint(view, nodes.current);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
    };
  }, [scene, send]);
  const changeMode = (next: Mode) => {
    frozen.current = next.kind === "comment" ? (frozen.current ?? nodes.current) : null;
    setMode(next);
    if (canvas.current)
      scene.paint(
        canvas.current,
        frozen.current ?? nodes.current,
        next.kind === "comment" ? next.selection?.target : undefined,
      );
  };
  if (error)
    return (
      <p role="alert" className="break-all text-danger">
        {error}
      </p>
    );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={play ? "primary" : "secondary"}
          aria-pressed={play}
          onClick={() => changeMode({ kind: "play" })}
        >
          <Play size={14} />
          Play
        </button>
        <button
          className={!play ? "primary" : "secondary"}
          aria-pressed={!play}
          onClick={() => changeMode({ kind: "comment" })}
        >
          <MessageSquarePlus size={14} />
          Comment
        </button>
        <span className="ml-auto text-xs text-muted">
          {play
            ? "Live preview"
            : target
              ? "Paused for comment"
              : "Select an element to comment"} ·{" "}
          {storyViewport.width} × {storyViewport.height}
        </span>
      </div>
      <canvas
        ref={canvas}
        aria-label="Story preview"
        {...storyViewport}
        tabIndex={0}
        className={
          "mx-auto block max-h-[52vh] w-auto max-w-full touch-none rounded-lg " +
          (play ? "" : "cursor-crosshair")
        }
        onPointerMove={(e) => {
          const { x, y } = point(e);
          if (!play) {
            if (!target && frozen.current)
              scene.paint(e.currentTarget, frozen.current, pick(frozen.current, x, y));
            return;
          }
          const queue = events.current;
          if (queue.at(-1)?.type === "move") queue.pop();
          queue.push({ type: "move", x, y });
        }}
        onPointerLeave={(e) => {
          if (play) events.current.push({ type: "leave" });
          else if (!target && frozen.current) scene.paint(e.currentTarget, frozen.current);
        }}
        onPointerDown={(e) => {
          const { x, y } = point(e);
          if (!play) {
            const layers = hits(frozen.current ?? [], x, y);
            if (layers[0])
              changeMode({ kind: "comment", selection: { target: layers[0], layers } });
            return;
          }
          e.currentTarget.focus();
          if (e.nativeEvent.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
          events.current.push({ type: "down", button: e.button + 1, x, y });
        }}
        onPointerUp={(e) => {
          if (play) events.current.push({ type: "up", button: e.button + 1, ...point(e) });
        }}
        onWheel={(e) => {
          if (play) events.current.push({ type: "wheel", dx: e.deltaX, dy: e.deltaY, ...point(e) });
        }}
        onKeyDown={(e) => {
          if (!play || e.key === "Tab" || e.key === "Escape") return;
          e.preventDefault();
          events.current.push({ type: "key", key: e.code.replace(/^(Key|Arrow)/, ""), down: true });
          if (e.key.length === 1) events.current.push({ type: "text", text: e.key });
        }}
        onKeyUp={(e) => {
          if (play)
            events.current.push({
              type: "key",
              key: e.code.replace(/^(Key|Arrow)/, ""),
              down: false,
            });
        }}
      />
      {play && controls.length > 0 && (
        <div className="flex flex-wrap items-center gap-4">
          {controls.map(({ path, value }, i) => {
            const update = (next: StoryControl["value"]) => {
              const control = { path, value: next };
              changes.current.push(control);
              setControls((current) => current.with(i, control));
            };
            return (
              <label key={JSON.stringify(path)} className="flex items-center gap-2 text-sm">
                {path.join(" / ")}
                {typeof value === "boolean" ? (
                  <input
                    className="mt-0 size-4 accent-ember"
                    type="checkbox"
                    checked={value}
                    onChange={(e) => update(e.target.checked)}
                  />
                ) : (
                  <input
                    className="mt-0 max-w-48"
                    type={typeof value === "number" ? "number" : "text"}
                    defaultValue={value}
                    onChange={(e) => {
                      if (typeof value === "string") update(e.target.value);
                      else if (Number.isFinite(e.target.valueAsNumber))
                        update(e.target.valueAsNumber);
                    }}
                  />
                )}
              </label>
            );
          })}
        </div>
      )}
      {target && selection && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!note.trim()) return;
            const context = [
              "Story " + story,
              target.path +
                " (" +
                target.class +
                ") at [" +
                target.rect.map(Math.round).join(", ") +
                "] in " +
                storyViewport.width +
                "×" +
                storyViewport.height,
              target.props?.text && "Text " + JSON.stringify(target.props.text),
              ...controls.map((c) => c.path.join(".") + " = " + JSON.stringify(c.value)),
              note.trim(),
            ]
              .filter(Boolean)
              .join("\n");
            setDraft((current) => (current ? current + "\n\n" + context : context));
            dismiss();
          }}
        >
          <label className="flex items-center gap-2 text-xs text-muted">
            Element
            <select
              className="min-w-0 max-w-full rounded-md bg-input px-2 py-1 font-mono text-ink"
              value={target.id}
              onChange={(e) => {
                const layer = selection.layers.find((item) => item.id === Number(e.target.value));
                if (layer)
                  changeMode({ kind: "comment", selection: { ...selection, target: layer } });
              }}
            >
              {selection.layers.map((layer) => (
                <option key={layer.id} value={layer.id}>
                  {layer.path.replace(/^CoreGui\.RURStory\.StoryTarget\./, "")} · {layer.class}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-2">
            <input
              aria-label="Comment on selection"
              placeholder="What should change?"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button className="primary" type="submit" disabled={!note.trim()}>
              Add to draft
            </button>
          </div>
        </form>
      )}
    </>
  );
}
