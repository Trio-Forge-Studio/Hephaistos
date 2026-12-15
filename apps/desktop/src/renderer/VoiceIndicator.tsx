import { useAtomValue } from "@effect/atom-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DraftKey } from "./drafts.ts";
import { dictationAtom, dictationControlAtom, type DictationView } from "./speech/dictation.ts";
import {
  voicePreferencesAtom,
  type IndicatorLook,
  type IndicatorPosition,
} from "./speech/preferences.ts";
import { AutoLevel, Scope, type ScopeMode } from "./speech/scope.ts";
import { Hint } from "./ui/tooltip.tsx";
import "./voice-indicator.css";

const EXIT_MS = 160;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)");
// One speaker dictates at a time, so every plate learns the same microphone level.
const speaker = new AutoLevel();

export interface VoicePlate {
  readonly mode: ScopeMode;
  readonly leaving: boolean;
  readonly look: IndicatorLook;
}

export function indicatorMode(view: DictationView, target: DraftKey): ScopeMode | null {
  if (view.phase === "idle" || view.target !== target) return null;
  return view.phase === "starting" || view.phase === "recording" ? "listening" : "processing";
}

/**
 * The plate a composer shows at `position` while it dictates, kept a moment
 * after dictation ends so the plate can collapse.
 */
export function useVoicePlate(draftKey: DraftKey, position: IndicatorPosition): VoicePlate | null {
  const mode = useAtomValue(dictationAtom, (view) => indicatorMode(view, draftKey));
  const preferences = useAtomValue(voicePreferencesAtom);
  const [kept, setKept] = useState(mode);
  if (mode && mode !== kept) setKept(mode);
  useEffect(() => {
    if (mode) return undefined;
    const timer = setTimeout(() => setKept(null), reducedMotion().matches ? 0 : EXIT_MS);
    return () => clearTimeout(timer);
  }, [mode]);
  const shown = mode ?? kept;
  if (!shown || preferences.position !== position) return null;
  return { mode: shown, leaving: !mode, look: preferences.look };
}

function paint(
  context: CanvasRenderingContext2D,
  scope: Scope,
  look: IndicatorLook,
  color: string,
  width: number,
  height: number,
) {
  const { columns, rows, dots, fresh } = scope;
  context.clearRect(0, 0, width, height);
  context.fillStyle = color;
  const pitchX = (width * 0.84) / (columns - 1);
  const pitchY = (height * 0.72) / (rows - 1);
  const left = (width - pitchX * (columns - 1)) / 2;
  const top = (height - pitchY * (rows - 1)) / 2;
  if (look === "dots") {
    const radius = Math.min(pitchX, pitchY) * 0.31;
    for (let i = 0; i < columns; i++) {
      for (let r = 0; r < rows; r++) {
        context.globalAlpha = 0.1 + 0.9 * Math.min(1, dots[i * rows + r]!);
        context.beginPath();
        context.arc(left + i * pitchX, top + r * pitchY, radius, 0, Math.PI * 2);
        context.fill();
      }
    }
  } else {
    const dash = pitchX * 0.95;
    for (let i = 0; i < columns; i += 2) {
      let first = -1;
      let last = -1;
      let peak = 0;
      for (let r = 0; r < rows; r++) {
        if (fresh[i * rows + r]! > 0.3) {
          if (first < 0) first = r;
          last = r;
        }
        peak = Math.max(peak, dots[i * rows + r]!);
      }
      if (first < 0) first = last = (rows - 1) / 2;
      const y = top + first * pitchY - pitchY * 0.4;
      const length = Math.max(dash, (last - first + 0.8) * pitchY);
      context.globalAlpha = 0.3 + 0.7 * Math.min(1, peak);
      context.beginPath();
      context.roundRect(left + i * pitchX - dash / 2, y, dash, length, dash / 2);
      context.fill();
    }
  }
  context.globalAlpha = 1;
}

/**
 * Hex's dot scope on a small plate: ember while it listens, grey with bands
 * sweeping through while the text is finished. In the composer position it
 * replaces the mic as the stop control; as an island on the composer's top
 * border it only shows.
 */
export function VoiceIndicator({
  draftKey,
  position,
  plate,
}: {
  draftKey: DraftKey;
  position: IndicatorPosition;
  plate: VoicePlate;
}) {
  const dictation = useAtomValue(dictationControlAtom);
  const [element, setElement] = useState<HTMLElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(plate);
  useLayoutEffect(() => {
    live.current = plate;
  }, [plate]);

  useEffect(() => {
    const surface = canvas.current;
    const context = surface?.getContext("2d");
    if (!element || !surface || !context) return undefined;
    const scope = new Scope({}, speaker);
    const motion = reducedMotion();
    const still = () => scope.setStill(motion.matches);
    still();
    motion.addEventListener("change", still);
    let size = { width: 0, height: 0 };
    const sizes = new ResizeObserver(([entry]) => {
      if (entry) size = entry.contentRect;
    });
    sizes.observe(surface);
    let frame = 0;
    let last = performance.now();
    let glow = -1;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      scope.setMode(live.current.mode);
      scope.step(dictation.level(), (now - last) / 1000);
      last = now;
      const scale = Math.max(2, window.devicePixelRatio || 1);
      const width = Math.round(size.width * scale);
      const height = Math.round(size.height * scale);
      if (!width || !height) return;
      if (surface.width !== width || surface.height !== height) {
        surface.width = width;
        surface.height = height;
      }
      paint(context, scope, live.current.look, getComputedStyle(element).color, width, height);
      const next = Math.round(scope.glow * 40) / 40;
      if (next !== glow) element.style.setProperty("--glow", String((glow = next)));
    };
    let running = false;
    const run = (visible: boolean) => {
      if (visible === running) return;
      running = visible;
      cancelAnimationFrame(frame);
      last = performance.now();
      if (visible) frame = requestAnimationFrame(draw);
    };
    const sight = new IntersectionObserver(([entry]) => run(!!entry?.isIntersecting));
    sight.observe(element);
    run(true);
    return () => {
      run(false);
      sight.disconnect();
      sizes.disconnect();
      motion.removeEventListener("change", still);
    };
  }, [element, dictation]);

  const attributes = {
    ref: setElement,
    className: "voice-plate",
    "data-position": position,
    "data-mode": plate.mode,
    "data-look": plate.look,
    "data-leaving": plate.leaving || undefined,
  };
  const field = <canvas ref={canvas} />;
  if (position === "island")
    return (
      <div {...attributes} aria-hidden="true">
        {field}
      </div>
    );
  return (
    <Hint side="top" label="Stop dictation">
      <button
        {...attributes}
        type="button"
        aria-label="Stop dictation"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => dictation.toggle(draftKey)}
      >
        {field}
      </button>
    </Hint>
  );
}

export function VoiceIsland({ draftKey }: { draftKey: DraftKey }) {
  const plate = useVoicePlate(draftKey, "island");
  return plate && <VoiceIndicator draftKey={draftKey} position="island" plate={plate} />;
}
