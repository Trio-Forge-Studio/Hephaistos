import { messagesAtom, registry } from "./i18n/runtime.ts";
import { StoryControl, StoryNode, type StoryBundle } from "@rofoundry/contracts";
import * as Schema from "effect/Schema";

type Host = {
  stories: [{ config: { viewport: number[] } }];
  mount(index: number, options: { controls: Record<string, unknown> }): { controls: unknown };
  scene(): unknown;
  frame(dt: number, events: unknown[]): unknown;
  calls: { drop: () => number };
  call(fn: () => number): unknown;
};
interface Runtime {
  load(options: { canvas: HTMLCanvasElement; base: string }): Promise<Host>;
  keyEvents(event: KeyboardEvent, down: boolean): unknown[];
  wheelNotches(event: WheelEvent, height: number): number;
}
declare global {
  interface Window {
    RurHost?: Runtime;
  }
}

const loadScript = (file: string) =>
  new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "story://local/" + file;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => reject(new Error(registry.get(messagesAtom).projects.rendererError)),
      { once: true },
    );
    document.head.append(script);
  });

let scripts: Promise<unknown> | undefined;
const readScene = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(StoryNode),
    layers: Schema.Array(Schema.Struct({ draw: Schema.Array(Schema.Int) })),
  }),
);

function controlValues(controls: readonly StoryControl[]) {
  interface Group {
    [name: string]: Group | StoryControl["value"];
  }
  const values: Group = Object.create(null);
  for (const { path, value } of controls) {
    let group = values;
    for (const name of path.slice(0, -1)) {
      const next: Group | StoryControl["value"] = (group[name] ??= Object.create(null));
      if (typeof next !== "object") throw new Error(registry.get(messagesAtom).projects.overlap);
      group = next;
    }
    const key = path.at(-1);
    if (key !== undefined) group[key] = value;
  }
  return values;
}

const hosts = new WeakMap<HTMLCanvasElement, Promise<Host>>();

export async function mountStory(
  canvas: HTMLCanvasElement,
  bundle: StoryBundle,
  viewport: { width: number; height: number },
  overrides: readonly StoryControl[],
  onError: (message: string) => void,
  signal: AbortSignal,
) {
  scripts ??= Promise.all([loadScript("host.js"), loadScript("rur-web.js")]).catch(
    (error: unknown) => {
      scripts = undefined;
      throw error;
    },
  );
  await scripts;
  const runtime = window.RurHost;
  if (!runtime) throw new Error(registry.get(messagesAtom).projects.runtimeError);
  signal.throwIfAborted();
  let loading = hosts.get(canvas);
  if (!loading) {
    loading = runtime.load({ base: "story://local/" + bundle.id + "/", canvas });
    hosts.set(canvas, loading);
  }
  const host = await loading;
  signal.throwIfAborted();
  host.stories[0].config.viewport = [viewport.width, viewport.height];
  const ready = host.mount(0, { controls: controlValues(overrides) });
  const controls: StoryControl[] = Array.isArray(ready.controls)
    ? ready.controls.filter(Schema.is(StoryControl))
    : [];
  let pending: unknown[] = [];
  let frame = 0;
  let previous = 0;
  const draw = (now: number) => {
    const dt = Math.max(1 / 240, Math.min(0.1, (now - previous) / 1000));
    previous = now;
    try {
      host.frame(dt, pending);
      pending = [];
      frame = requestAnimationFrame(draw);
    } catch (error) {
      onError(String(error));
    }
  };
  const play = () => {
    previous = performance.now();
    frame = requestAnimationFrame(draw);
  };
  const pause = () => {
    cancelAnimationFrame(frame);
    if (pending.length) host.frame(0, pending);
    pending = [];
  };
  const options = { signal };
  const point = (e: MouseEvent) => {
    const box = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) * viewport.width) / box.width,
      y: ((e.clientY - box.top) * viewport.height) / box.height,
    };
  };
  const button = (e: MouseEvent) => (e.button === 2 ? 2 : e.button === 1 ? 3 : 1);
  canvas.addEventListener(
    "pointermove",
    (e) => pending.push({ type: "move", ...point(e) }),
    options,
  );
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      canvas.focus();
      if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
      pending.push({ type: "down", button: button(e), ...point(e) });
    },
    options,
  );
  canvas.addEventListener(
    "pointerup",
    (e) => pending.push({ type: "up", button: button(e), ...point(e) }),
    options,
  );
  canvas.addEventListener("pointerleave", () => pending.push({ type: "leave" }), options);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault(), options);
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      pending.push({
        type: "wheel",
        ...point(e),
        dx: e.deltaX,
        dy: e.deltaY,
        notches: runtime.wheelNotches(e, viewport.height),
        shift: e.shiftKey,
      });
    },
    { ...options, passive: false },
  );
  for (const type of ["keydown", "keyup"] as const)
    canvas.addEventListener(
      type,
      (e) => {
        if (e.key === "Tab" || e.key === "Escape") return;
        e.preventDefault();
        pending.push(...runtime.keyEvents(e, type === "keydown"));
      },
      options,
    );
  play();
  return {
    controls,
    play,
    pause,
    control(change: StoryControl) {
      pending.push({ type: "control", ...change });
    },
    scene() {
      const scene = readScene(host.scene());
      const nodes = new Map(scene.nodes.map((node) => [node.id, node]));
      return scene.layers
        .flatMap((layer) => layer.draw)
        .flatMap((id) => {
          const node = nodes.get(id);
          return node?.visible && node.path !== "CoreGui.RURStory.StoryTarget" ? [node] : [];
        });
    },
    dispose() {
      cancelAnimationFrame(frame);
      host.call(host.calls.drop);
    },
  };
}
