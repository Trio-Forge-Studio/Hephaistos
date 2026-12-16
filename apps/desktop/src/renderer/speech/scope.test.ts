import { describe, expect, it } from "vitest";
import { AutoLevel, Ink, loudness, Scope, STEP } from "./scope.ts";

const TAU = Math.PI * 2;

/** Hex's HUD Lab voice: phrases of syllables with breaths between, as `Capture.level()` reads it. */
function speech(time: number) {
  const phrase = Math.floor(time / 2.4);
  const t = time - phrase * 2.4;
  if (t > 1.7) return 1 + (-58 + 28 * 0.04) / 60;
  const shape = Math.sin((Math.PI * t) / 1.7) ** 0.4;
  const syllable = 0.5 + 0.5 * Math.sin(TAU * (4.3 + 0.6 * Math.sin(phrase * 1.7)) * t + phrase);
  const stress = 0.75 + 0.25 * Math.sin(TAU * 1.1 * t + 2 * phrase);
  const level = Math.min(1, 0.08 + 0.82 * shape * syllable ** 1.6 * stress);
  return 1 + (-58 + 28 * level) / 60;
}

const run = (scope: Scope, seconds: number, level: (time: number) => number, dt = 1 / 60) => {
  for (let n = 0; n < Math.round(seconds / dt); n++) scope.step(level(n * dt), dt);
};

const column = (field: Float32Array, scope: Scope, i: number) =>
  Math.max(...field.subarray(i * scope.rows, (i + 1) * scope.rows));

const columns = (field: Float32Array, scope: Scope) =>
  Array.from({ length: scope.columns }, (_, i) => column(field, scope, i));

const SILENT = 0;
const LOUD = 0.6;

describe("Scope", () => {
  it("rests as a dim line in silence", () => {
    const scope = new Scope();
    run(scope, 1.5, () => SILENT);
    const brightest = Math.max(...scope.dots);
    expect(brightest).toBeGreaterThan(0.2);
    expect(brightest).toBeLessThan(0.4);
    const centre = (scope.columns - 1) / 2;
    expect(column(scope.dots, scope, centre)).toBeGreaterThan(0.2);
    const lit = scope.dots.filter((dot) => dot > 0.2).length;
    expect(lit / scope.dots.length).toBeLessThan(0.2);
    expect(scope.glow).toBe(0);
  });

  it("lights the columns while the voice is loud", () => {
    const scope = new Scope();
    run(scope, 1, () => SILENT);
    run(scope, 1.5, () => LOUD);
    const lit = columns(scope.dots, scope).filter((brightness) => brightness > 0.7);
    expect(lit.length).toBeGreaterThan(scope.columns / 2);
    expect(Math.max(...scope.dots)).toBeGreaterThan(0.9);
    expect(scope.glow).toBeGreaterThan(0.5);
  });

  it("follows speech with a moving field", () => {
    const scope = new Scope();
    run(scope, 0.8, speech);
    const before = Float32Array.from(scope.dots);
    run(scope, 0.2, (time) => speech(0.8 + time));
    const changed = scope.dots.filter((dot, n) => Math.abs(dot - before[n]!) > 0.05).length;
    expect(changed).toBeGreaterThan(scope.dots.length / 10);
  });

  it("carries a sound out from the centre column to the edges", () => {
    const scope = new Scope();
    run(scope, 1, () => SILENT);
    const centre = (scope.columns - 1) / 2;
    const reached = new Map<number, number>();
    for (let tick = 0; tick < 240; tick++) {
      scope.step(tick < 15 ? 0.7 : SILENT, STEP);
      for (const i of [centre, 0, scope.columns - 1])
        if (!reached.has(i) && column(scope.fresh, scope, i) > 0.6) reached.set(i, tick);
    }
    const middle = reached.get(centre);
    const left = reached.get(0);
    const right = reached.get(scope.columns - 1);
    expect(middle).toBeDefined();
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    // The edges are 56 px from the centre and the voice travels 150 px/s.
    expect(left! - middle!).toBeGreaterThan(0.3 / STEP);
    expect(right! - middle!).toBeGreaterThan(0.3 / STEP);
  });

  it("sweeps bands of light rightward while processing", () => {
    const scope = new Scope();
    run(scope, 0.5, speech);
    scope.setMode("processing");
    expect(scope.glow).toBe(0);
    run(scope, 0.3, () => LOUD);
    const before = columns(scope.fresh, scope);
    run(scope, 0.05, () => LOUD);
    const after = columns(scope.fresh, scope);
    expect(Math.max(...after) / Math.min(...after)).toBeGreaterThan(2);
    const overlap = (shift: number) => {
      let sum = 0;
      for (let i = 10; i < scope.columns - 10; i++) sum += before[i]! * after[i + shift]!;
      return sum;
    };
    const shifts = Array.from({ length: 17 }, (_, n) => n - 8);
    const best = shifts.reduce((a, b) => (overlap(b) > overlap(a) ? b : a));
    expect(best).toBeGreaterThan(0);
  });

  it("draws the same field for the same input", () => {
    const frames = Array.from({ length: 400 }, (_, n) => ({
      level: speech(n / 61),
      dt: (n % 3) / 120 + 1 / 240,
    }));
    const [a, b] = [new Scope(), new Scope()];
    for (const [n, { level, dt }] of frames.entries()) {
      for (const scope of [a, b]) {
        if (n === 300) scope.setMode("processing");
        scope.step(level, dt);
      }
    }
    expect(Array.from(a.dots)).toEqual(Array.from(b.dots));
    expect(Math.max(...a.dots)).toBeGreaterThan(0.5);
  });

  it("draws the same field at any frame rate", () => {
    const voice = (time: number) => (time > 0.5 - 1e-9 && time < 1 - 1e-9 ? LOUD : SILENT);
    const [slow, fast] = [new Scope(), new Scope()];
    run(slow, 1.5, voice, 1 / 30);
    run(fast, 1.5, voice, 1 / 120);
    expect(Array.from(slow.dots)).toEqual(Array.from(fast.dots));
  });

  it("holds a still braid whose brightness follows the voice", () => {
    const scope = new Scope();
    scope.setStill(true);
    run(scope, 1, () => SILENT);
    const quiet = Float32Array.from(scope.dots);
    run(scope, 1, () => LOUD);
    const loud = Float32Array.from(scope.dots);
    run(scope, 0.5, () => LOUD);
    expect(Array.from(scope.dots)).toEqual(Array.from(loud));
    expect(Math.max(...loud)).toBeGreaterThan(Math.max(...quiet) + 0.3);
    const gains = Array.from(quiet.entries())
      .filter(([, dot]) => dot > 0.05)
      .map(([n, dot]) => loud[n]! / dot);
    expect(Math.max(...gains) - Math.min(...gains)).toBeLessThan(1e-4);
  });

  it("starts again from silence after a reset", () => {
    const scope = new Scope();
    run(scope, 1, () => LOUD);
    scope.setMode("processing");
    scope.reset();
    expect(scope.mode).toBe("listening");
    expect(Math.max(...scope.dots)).toBe(0);
    run(scope, 1.5, () => SILENT);
    expect(Math.max(...scope.dots)).toBeLessThan(0.4);
  });
});

describe("AutoLevel", () => {
  const speak = (auto: AutoLevel, peak: number, room: number, seconds: number) =>
    Array.from({ length: Math.round(seconds / STEP) }, (_, n) => {
      const syllable = Math.max(0, Math.sin(TAU * 4 * n * STEP));
      return auto.step(room + (peak - room) * Math.sqrt(syllable), STEP);
    });
  const high = (levels: number[]) => levels.toSorted((a, b) => a - b)[(levels.length * 9) / 10]!;

  it("moves a quiet microphone as far as a loud one", () => {
    const quiet = new AutoLevel();
    speak(quiet, -36, -58, 4);
    const loud = new AutoLevel();
    speak(loud, -14, -50, 4);
    expect(high(speak(quiet, -36, -58, 2))).toBeGreaterThan(0.8);
    expect(high(speak(loud, -14, -50, 2))).toBeGreaterThan(0.8);
  });

  it("never boosts the room", () => {
    const fan = new AutoLevel();
    speak(fan, -30, -55, 2);
    const levels = Array.from({ length: 20 / STEP }, () => fan.step(-48, STEP));
    expect(levels.at(-1)).toBeLessThan(0.05);
    expect(fan.peak).toBeGreaterThanOrEqual(fan.room + 16 - 0.01);
    const silent = new AutoLevel();
    const quiet = Array.from({ length: 20 / STEP }, () => silent.step(loudness(0), STEP));
    expect(quiet.at(-1)).toBe(0);
  });

  it("reads the capture level as dBFS", () => {
    expect(loudness(0)).toBe(-60);
    expect(loudness(1)).toBe(0);
    expect(loudness(0.5)).toBe(-30);
  });
});

describe("Ink", () => {
  it("reads the plate's colour once, then only for a moment after something changed it", () => {
    let reads = 0;
    let colour = "ember";
    const ink = new Ink(() => {
      reads += 1;
      return colour;
    });
    expect(ink.read(0)).toBe("ember");
    for (let now = 16; now < 2_000; now += 16) ink.read(now);
    expect(reads).toBe(1);

    colour = "grey";
    ink.stale(2_000);
    for (let now = 2_000; now < 2_400; now += 16) expect(ink.read(now)).toBeTypeOf("string");
    expect(ink.read(2_400)).toBe("grey");
    const settled = reads;
    for (let now = 2_416; now < 4_000; now += 16) ink.read(now);
    expect(reads).toBe(settled);
  });
});
