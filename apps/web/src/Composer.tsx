import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Ink, Scope } from "../../desktop/src/renderer/speech/scope.ts";

const PREFIX = "Make each stone fall";
const REQUEST = `${PREFIX} one second after I step on it.`;
const WORDS = REQUEST.slice(PREFIX.length).trim().replace(/\.$/, "").split(" ");
const LETTER_MS = 72;
const WORD_MS = 410;
const LISTEN_AT = PREFIX.length * LETTER_MS + 350;
const PROCESS_AT = LISTEN_AT + (WORDS.length + 1) * WORD_MS;
const FINISH_AT = PROCESS_AT + 800;
const UNCONFIRMED_WORDS = 2;

type Phase = "typing" | "listening" | "processing" | "ready";

const phaseAt = (elapsed: number): Phase =>
  elapsed >= FINISH_AT
    ? "ready"
    : elapsed < LISTEN_AT
      ? "typing"
      : elapsed >= PROCESS_AT
        ? "processing"
        : "listening";

function draftAt(elapsed: number, phase: Phase, still: boolean) {
  if (still || phase === "ready") return { text: REQUEST, preview: "" };
  if (phase === "typing") {
    return { text: PREFIX.slice(0, Math.floor(elapsed / LETTER_MS) + 1), preview: "" };
  }
  const count = Math.min(WORDS.length, Math.floor((elapsed - LISTEN_AT) / WORD_MS));
  const confirmed = Math.max(0, count - UNCONFIRMED_WORDS);
  return {
    text: [PREFIX, ...WORDS.slice(0, confirmed)].join(" "),
    preview: " " + (count ? WORDS.slice(confirmed, count).join(" ") : "Listening…"),
  };
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function useReducedMotion() {
  return useSyncExternalStore(
    (change) => {
      const query = matchMedia(REDUCED_MOTION);
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
    () => matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

function usePageHidden() {
  return useSyncExternalStore(
    (change) => {
      document.addEventListener("visibilitychange", change);
      return () => document.removeEventListener("visibilitychange", change);
    },
    () => document.hidden,
    () => true,
  );
}

const noChange = () => () => {};

function useHydrated() {
  return useSyncExternalStore(
    noChange,
    () => true,
    () => false,
  );
}

type Clock = { elapsed: number; dt: number; take: number; still: boolean };

function syntheticVoiceLevel(elapsed: number) {
  const beat = ((elapsed - LISTEN_AT) / WORD_MS) * Math.PI;
  return 0.13 + 0.52 * Math.abs(Math.sin(beat) * Math.cos(beat * 1.65));
}

function scopePainter(plate: HTMLElement, canvas: HTMLCanvasElement) {
  const scope = new Scope();
  const ink = new Ink(() => getComputedStyle(plate).color);
  const context = canvas.getContext("2d")!;
  const pitchX = (canvas.width * 0.84) / (scope.columns - 1);
  const pitchY = (canvas.height * 0.72) / (scope.rows - 1);
  let take = -1;
  let shown: Phase | undefined;
  return (clock: Clock, phase: Phase) => {
    if (clock.take !== take) {
      take = clock.take;
      scope.reset();
      if (clock.still) {
        scope.step(0.6, 0.25);
        scope.step(0.45, 0.25);
      }
    }
    if (phase !== shown) {
      shown = phase;
      scope.setMode(phase === "processing" ? "processing" : "listening");
      ink.stale(performance.now());
    }
    if (phase === "typing" || phase === "ready") return;
    scope.step(syntheticVoiceLevel(clock.elapsed), clock.dt);
    plate.style.setProperty("--glow", scope.glow.toFixed(2));
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = ink.read(performance.now());
    for (let i = 0; i < scope.columns; i += 2) {
      const offset = i * scope.rows;
      const column = scope.fresh.subarray(offset, offset + scope.rows);
      const first = column.findIndex((value) => value > 0.3);
      const last = column.findLastIndex((value) => value > 0.3);
      const top = first < 0 ? (scope.rows - 1) / 2 : first;
      const width = pitchX * 0.95;
      const height = Math.max(width, (last - first + 0.8) * pitchY);
      const x = canvas.width * 0.08 + i * pitchX - width / 2;
      const y = canvas.height * 0.14 + (top - 0.4) * pitchY;
      context.globalAlpha =
        0.3 + 0.7 * Math.max(...scope.dots.subarray(offset, offset + scope.rows));
      context.beginPath();
      context.roundRect(x, y, width, height, width / 2);
      context.fill();
    }
  };
}

const PLAYBACK_ICON = {
  replay: "M3 11a9 9 0 1 1 2.5 7M3 4v7h7",
  resume: "M6 4l13 8-13 8z",
  pause: "M8 5v14m8-14v14",
};

export function Composer() {
  const still = useReducedMotion();
  const pageHidden = usePageHidden();
  const hydrated = useHydrated();
  const [visible, setVisible] = useState(false);
  const [clock, setClock] = useState<Clock>({ elapsed: 0, dt: 0, take: 0, still: false });
  const [paused, setPaused] = useState(false);
  const composer = useRef<HTMLDivElement>(null);
  const plate = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const paint = useRef<ReturnType<typeof scopePainter>>(null);

  const start = (at: number) => {
    setClock((current) => ({ elapsed: at, dt: 0, take: current.take + 1, still }));
    setPaused(false);
  };
  if (clock.still !== still) start(still ? LISTEN_AT : 0);

  const phase = phaseAt(clock.elapsed);
  const done = phase === "ready";
  const typing = phase === "typing";
  const processing = phase === "processing";
  const running = hydrated && visible && !pageHidden && !paused && !done && !still;
  const { text, preview } = draftAt(clock.elapsed, phase, still);

  useEffect(() => {
    paint.current = scopePainter(plate.current!, canvas.current!);
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(!!entry && entry.intersectionRatio >= 0.7),
      { threshold: 0.7 },
    );
    observer.observe(composer.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => paint.current!(clock, phase), [clock, phase]);

  useEffect(() => {
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      setClock((current) => ({ ...current, elapsed: current.elapsed + dt, dt: dt / 1000 }));
      frame = requestAnimationFrame(tick);
    };
    if (running) frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running]);

  const playback = done ? "replay" : paused ? "resume" : "pause";

  return (
    <figure
      className="request-example"
      aria-label="Rofoundry composer demo"
      data-phase={hydrated ? phase : undefined}
    >
      <div
        ref={composer}
        className="composer"
        {...(hydrated && { role: "img", "aria-label": `Example request in Rofoundry. ${REQUEST}` })}
      >
        <div
          ref={plate}
          className="voice-plate"
          data-position="island"
          data-leaving={!hydrated || typing || done ? "" : undefined}
          data-mode={hydrated ? (processing ? "processing" : "listening") : undefined}
          aria-hidden="true"
        >
          <canvas ref={canvas} width="440" height="80"></canvas>
        </div>
        <div className="draft">
          {hydrated ? (
            <>
              {text}
              <span className="tentative">{preview}</span>
            </>
          ) : (
            <>
              <span>{PREFIX}</span>
              {REQUEST.slice(PREFIX.length)}
            </>
          )}
        </div>
        <div className="composer-bar" aria-hidden="true">
          <span className="composer-model">Opus 5.5</span>
          <span className="composer-effort">
            <svg viewBox="0 0 20 14">
              <path d="M1 12v-2" />
              <path opacity=".36" d="M5.5 12V8M10 12V6M14.5 12V4M19 12V2" />
            </svg>
            Low
          </span>
          <svg className="chevron" viewBox="0 0 24 24">
            <path d="m6 15 6-6 6 6" />
          </svg>
          <span className="composer-permission">
            <svg viewBox="0 0 24 24">
              <rect x="3" y="11" width="18" height="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span>Supervised</span>
            <svg className="chevron" viewBox="0 0 24 24">
              <path d="m6 15 6-6 6 6" />
            </svg>
          </span>
          <span className="composer-mic">
            <svg viewBox="0 0 24 24">
              <rect x="9" y="2" width="6" height="13" rx="3" />
              <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3" />
            </svg>
            <svg
              className="transcribing"
              viewBox="0 0 24 24"
              style={
                processing && !still
                  ? { transform: `rotate(${(clock.elapsed - PROCESS_AT) * 0.45}deg)` }
                  : undefined
              }
            >
              <path d="M21 12a9 9 0 1 1-9-9" />
            </svg>
          </span>
          <span className="composer-send">
            <svg viewBox="0 0 24 24">
              <path d="M12 20V4m-7 7 7-7 7 7" />
            </svg>
          </span>
        </div>
      </div>
      <figcaption hidden={!hydrated}>
        <button
          type="button"
          className="demo-type"
          aria-label="Show typing"
          aria-pressed={typing}
          onClick={() => start(0)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2" y="5" width="20" height="14" rx="2" />
            <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M9 15h6" />
          </svg>
          Typing
        </button>
        <button
          type="button"
          className="demo-voice"
          aria-label="Show voice input"
          aria-pressed={!typing && !done}
          onClick={() => start(LISTEN_AT)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 10v4m4.5-8v12M12 2v20m4.5-15v10M21 9v6" />
          </svg>
          Voice
        </button>
        <button
          type="button"
          className="demo-playback"
          hidden={still}
          onClick={() => (done ? start(0) : setPaused(!paused))}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={PLAYBACK_ICON[playback]} />
          </svg>
          <span>{done ? "Replay demo" : paused ? "Resume" : "Pause"}</span>
        </button>
      </figcaption>
    </figure>
  );
}
