import { useMessages, type Messages } from "./i18n/runtime.ts";
import { useAtomValue } from "@effect/atom-react";
import { LoaderCircle, Mic } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DraftKey } from "./drafts.ts";
import {
  composerPhase,
  dictationAtom,
  dictationControlAtom,
  type ComposerPhase,
  type DictationView,
} from "./speech/dictation.ts";
import {
  voicePreferencesAtom,
  type IndicatorLook,
  type IndicatorPosition,
} from "./speech/preferences.ts";
import { AutoLevel, Ink, Scope, type ScopeMode } from "./speech/scope.ts";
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
  const phase = composerPhase(view, target);
  if (phase === "idle") return null;
  return phase === "starting" || phase === "recording" ? "listening" : "processing";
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
 * Hex's dot scope, drawn on the plate that holds it: ember while it listens,
 * grey with bands sweeping through while the text is finished.
 */
function VoiceScope({ plate }: { plate: VoicePlate }) {
  const dictation = useAtomValue(dictationControlAtom);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(plate);
  useLayoutEffect(() => {
    live.current = plate;
  }, [plate]);

  useEffect(() => {
    const surface = canvas.current;
    const element = surface?.parentElement;
    const context = surface?.getContext("2d");
    if (!surface || !element || !context) return undefined;
    const scope = new Scope({}, speaker);
    const ink = new Ink(() => getComputedStyle(element).color);
    const restyled = () => ink.stale(performance.now());
    const theme = new MutationObserver(restyled);
    theme.observe(document.documentElement, { attributes: true });
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", restyled);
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
    let drawn = live.current;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const { mode, look } = live.current;
      if (mode !== drawn.mode || look !== drawn.look) ink.stale(now);
      drawn = live.current;
      scope.setMode(mode);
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
      paint(context, scope, look, ink.read(now), width, height);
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
      theme.disconnect();
      scheme.removeEventListener("change", restyled);
      motion.removeEventListener("change", still);
      element.style.removeProperty("--glow");
    };
  }, [dictation]);

  return <canvas ref={canvas} />;
}

function plateAttributes(position: IndicatorPosition, plate: VoicePlate) {
  return {
    className: "voice-plate",
    "data-position": position,
    "data-mode": plate.mode,
    "data-look": plate.look,
    "data-leaving": plate.leaving || undefined,
  };
}

/** The island on the composer's top border only shows that the composer dictates. */
export function VoiceIsland({ draftKey }: { draftKey: DraftKey }) {
  const plate = useVoicePlate(draftKey, "island");
  return (
    plate && (
      <div {...plateAttributes("island", plate)} aria-hidden="true">
        <VoiceScope plate={plate} />
      </div>
    )
  );
}

/** What a click on the mic does now, for the tooltip and for assistive technology. */
function micAction(t: Messages["appearance"], phase: ComposerPhase, cleanup: boolean) {
  if (phase === "starting" || phase === "recording") return t.stop;
  if (phase === "cleaning" || (phase === "finishing" && cleanup)) return t.raw;
  if (phase === "finishing") return t.transcribing;
  return null;
}

/**
 * The composer's mic: one toggle button that keeps its name and focus. In the
 * composer position the plate takes its place while the composer dictates.
 * During cleanup a click inserts the text as heard.
 */
export function DictationButton({ draftKey, disabled }: { draftKey: DraftKey; disabled: boolean }) {
  const t = useMessages().appearance;
  const dictation = useAtomValue(dictationControlAtom);
  const phase = useAtomValue(dictationAtom, (view) => composerPhase(view, draftKey));
  const cleanup = useAtomValue(voicePreferencesAtom, (preferences) => preferences.cleanup);
  const plate = useVoicePlate(draftKey, "composer");
  const active = phase !== "idle";
  const action = micAction(t, phase, cleanup);
  const processing = phase === "finishing" || phase === "cleaning";
  return (
    <Hint side="top" label={action ?? t.dictateHint}>
      <button
        type="button"
        {...(plate ? plateAttributes("composer", plate) : { className: "thread-mic" })}
        data-phase={phase}
        aria-label={t.dictate}
        aria-pressed={active}
        aria-description={action ?? undefined}
        disabled={disabled && !active}
        onPointerDown={(event) => event.preventDefault()}
        // A plate that collapses belongs to a dictation that ended.
        onClick={() => plate?.leaving || dictation.toggle(draftKey)}
      >
        {plate ? (
          <VoiceScope plate={plate} />
        ) : processing ? (
          <LoaderCircle size={17} className="motion-safe:animate-spin" />
        ) : (
          <Mic size={17} />
        )}
      </button>
    </Hint>
  );
}
