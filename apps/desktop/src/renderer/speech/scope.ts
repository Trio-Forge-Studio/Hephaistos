// The recording indicator's simulation, ported from Hex's Dot scope
// (src/rune_hud/dot_scope/scope.rs). It steps the voice at a fixed 240 Hz, so
// any frame rate draws the same field, and keeps one brightness per dot.

const TAU = Math.PI * 2;
export const STEP = 1 / 240;
const HISTORY = 512;
const CHANNELS = 5;
const SPEEDS = [0.8, 1.25, 1.85, 2.6] as const;
const BASE = [0.55, 0.42, 0.3, 0.2] as const;
const SPATIAL = [1.4, 2.4, 3.8, 5.6] as const;
const PHOSPHOR_HEAD = 0.15;
const TAIL_SHARE = 0.55;
const CARRIER_REST = 0.14;
const MAX_FRAME = 0.25;

export interface Tuning {
  readonly columns: number;
  readonly rows: number;
  /** The plate width the voice's history crosses, px. */
  readonly width: number;
  /** How fast the voice travels out from the centre, px/s. */
  readonly historySpeed: number;
  /** How long a lit dot keeps a trace of its light, s. */
  readonly phosphor: number;
}

export const defaultTuning: Tuning = {
  columns: 43,
  rows: 9,
  width: 112,
  historySpeed: 150,
  phosphor: 0.6,
};

export type ScopeMode = "listening" | "processing";

/** The dBFS that `inputLevel` in pcm.ts maps to `level`: −60 dB reads 0, 0 dB reads 1. */
export const loudness = (level: number) => 60 * (Math.min(1, Math.max(0, level)) - 1);

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

const follow = (value: number, target: number, rise: number, fall: number, h: number) =>
  value + (target - value) * (1 - Math.exp(-h / (target > value ? rise : fall)));

const bump = (d: number, width: number) => Math.exp(-(d / width) * (d / width));

const AUTO_MIN_SPAN = 16;
const AUTO_RANGE = 24;
const AUTO_ROOM_MARGIN = 5;
const AUTO_ATTACK = 0.04;
const ROOM_FALL = 0.3;
const ROOM_RISE = 6;
const AUTO_RELEASE = 3;
const NOISE_FLOOR = -60;

/**
 * Hex's auto level: the loudest the speaker has recently been reads as full
 * and the room as silent, so a quiet microphone and a loud one move the
 * scope alike. The peak never sits less than 16 dB above the room or the
 * noise floor, so silence is never boosted to full.
 */
export class AutoLevel {
  peak = -30;
  room = -55;

  /** Steps `h` seconds at `db` dBFS and returns the 0–1 level. */
  step(db: number, h: number) {
    const value = Math.max(db, -120);
    const pull = (from: number, to: number, time: number) =>
      from + (to - from) * (1 - Math.exp(-h / Math.max(time, 1e-3)));
    this.room = pull(this.room, value, value < this.room ? ROOM_FALL : ROOM_RISE);
    const lowest = Math.max(this.room, NOISE_FLOOR) + AUTO_MIN_SPAN;
    this.peak =
      value > this.peak
        ? pull(this.peak, value, AUTO_ATTACK)
        : pull(this.peak, lowest, AUTO_RELEASE);
    this.peak = Math.max(this.peak, lowest);
    return this.level(value);
  }

  /** Where `db` sits in the current window, 0 to 1, without learning from it. */
  level(db: number) {
    const low = Math.max(
      Math.max(this.room, NOISE_FLOOR) + AUTO_ROOM_MARGIN,
      this.peak - AUTO_RANGE,
    );
    return clamp((db - low) / Math.max(this.peak - low, 1), 0, 1);
  }
}

/** The voice's smoothing and the braid's motion, as Hex's Voice and Trace step them. */
class Voice {
  level = 0;
  envelope = 0;
  amplitude = 0;
  velocity = 0;
  glow = 0;
  carrier = 0;
  readonly phasesA = [0, 1.3, 2.1, 4];
  readonly phasesB = [Math.PI, 2.6, 5, 0.7];
  readonly history = new Float32Array(HISTORY * CHANNELS);
  head = 0;

  step(raw: number, h: number, speed: number) {
    this.level = follow(this.level, raw, 0.035, 0.095, h);
    this.envelope = follow(this.envelope, this.level, 0.022, 0.15, h);
    const w = TAU * 6.5;
    this.velocity += (-w * w * (this.amplitude - this.envelope) - 2 * 0.52 * w * this.velocity) * h;
    this.amplitude += this.velocity * h;
    this.glow = follow(this.glow, this.level, 0.045, 0.3, h);
    const go = (0.6 + 1.1 * Math.min(this.envelope * 1.6, 1)) * speed;
    for (let c = 0; c < SPEEDS.length; c++) {
      const turn = h * TAU * SPEEDS[c]! * go;
      this.phasesA[c] = (this.phasesA[c]! + turn) % TAU;
      this.phasesB[c] = (this.phasesB[c]! - turn * 0.83) % TAU;
    }
    this.carrier = (this.carrier + h * TAU * (CARRIER_REST + 0.5 * this.envelope) * speed) % TAU;
    const amplitude = Math.max(0, this.amplitude);
    const offset = this.head * CHANNELS;
    this.history[offset] = amplitude;
    for (let c = 0; c < BASE.length; c++) this.history[offset + 1 + c] = amplitude * BASE[c]!;
    this.head = (this.head + 1) % HISTORY;
  }

  /** Channel `channel` as it was `delay` seconds ago. */
  past(delay: number, channel: number) {
    const d = Math.min(delay / STEP, HISTORY - 2);
    const i = Math.floor(d);
    const k = d - i;
    const a = (this.head + 2 * HISTORY - 1 - i) % HISTORY;
    const b = (a + HISTORY - 1) % HISTORY;
    return (
      this.history[a * CHANNELS + channel]! * (1 - k) + this.history[b * CHANNELS + channel]! * k
    );
  }
}

/**
 * Hex's Dot scope as a field of `columns` × `rows` dots. Two braided traces
 * follow the voice; what was heard travels out from the centre, so the
 * latest sound is in the middle. While processing, the braid turns grey and
 * bands of light flow through it left to right.
 */
export class Scope {
  readonly tuning: Tuning;
  /** Each dot's brightness, 0 to 1, column by column: dot (i, r) is at `i * rows + r`. */
  readonly dots: Float32Array;
  /** The fresh part of each dot's light, without the phosphor's long tail. */
  readonly fresh: Float32Array;
  readonly #tail: Float32Array;
  readonly #auto: AutoLevel;
  #voice = new Voice();
  #mode: ScopeMode = "listening";
  #still = false;
  #working = 0;
  #pending = 0;
  #steps = 0;

  constructor(tuning: Partial<Tuning> = {}, auto = new AutoLevel()) {
    this.tuning = { ...defaultTuning, ...tuning };
    const size = this.tuning.columns * this.tuning.rows;
    this.dots = new Float32Array(size);
    this.fresh = new Float32Array(size);
    this.#tail = new Float32Array(size);
    this.#auto = auto;
  }

  get columns() {
    return this.tuning.columns;
  }

  get rows() {
    return this.tuning.rows;
  }

  get mode() {
    return this.#mode;
  }

  /** The glow behind the voice, 0 to 1. None while processing. */
  get glow() {
    return this.#mode === "processing" ? 0 : Math.min(1, this.#voice.glow * 2);
  }

  /** Processing restarts the flowing bands from the left edge. */
  setMode(mode: ScopeMode) {
    if (mode === this.#mode) return;
    this.#mode = mode;
    this.#working = 0;
  }

  /** A still scope holds its braid in place and only its brightness follows the voice. */
  setStill(still: boolean) {
    this.#still = still;
  }

  /** Starts again from silence. The auto level keeps what it learnt about the speaker. */
  reset() {
    this.#voice = new Voice();
    this.#mode = "listening";
    this.#working = 0;
    this.#pending = 0;
    this.#steps = 0;
    this.dots.fill(0);
    this.fresh.fill(0);
    this.#tail.fill(0);
  }

  /**
   * Advances `dt` seconds in fixed 240 Hz steps with the microphone at
   * `level`, the 0–1 scale of `Capture.level()`. Processing ignores it.
   */
  step(level: number, dt: number) {
    this.#pending += clamp(dt, 0, MAX_FRAME) / STEP;
    const db = loudness(level);
    while (this.#pending >= 1 - 1e-6) {
      this.#pending -= 1;
      this.#tick(db);
    }
  }

  #tick(db: number) {
    const listening = this.#mode === "listening";
    const heard = listening ? this.#auto.step(db, STEP) : 0;
    this.#voice.step(heard, STEP, this.#still ? 0 : 1);
    if (!listening && !this.#still) this.#working += STEP;
    this.#steps += 1;
    if (this.#steps % 2 === 0) this.#beam(2 * STEP);
  }

  /** Draws both traces into the field and decays the phosphor. */
  #beam(hb: number) {
    const { columns, rows, width, historySpeed, phosphor } = this.tuning;
    const voice = this.#voice;
    const headKeep = Math.exp(-hb / PHOSPHOR_HEAD);
    const tailKeep = Math.exp(-hb / phosphor);
    const middle = (columns - 1) / 2;
    const centre = (rows - 1) / 2;
    const processing = this.#mode === "processing";
    const still = this.#still;
    const t = this.#working;
    const offset = ((t * 1.6) % 1.4) - 0.7;
    for (let i = 0; i < columns; i++) {
      const xn = middle === 0 ? 0 : (i - middle) / middle;
      let a: number;
      let b: number;
      let light: number;
      if (processing) {
        const rest = 0.22 * Math.sin(1.6 * Math.PI * xn + t * 3);
        a = rest;
        b = -rest;
        const d = ((((xn - offset + 0.35) % 0.7) + 0.7) % 0.7) - 0.35;
        light = still ? 0.5 : 0.25 + 0.75 * bump(d, 0.12);
      } else if (still) {
        a = 0.1 * Math.sin(1.6 * Math.PI * xn);
        b = -a;
        light = 0.35 + 0.65 * Math.min(1, voice.envelope * 2.2);
      } else {
        const delay = (Math.abs(xn) * width) / 2 / historySpeed;
        const taper = 1 - 0.55 * Math.abs(xn) ** 3;
        const rest = 0.1 * Math.sin(1.6 * Math.PI * xn + voice.carrier);
        let spreadA = 0;
        let spreadB = 0;
        for (let c = 0; c < SPATIAL.length; c++) {
          const past = voice.past(delay, c + 1);
          spreadA += past * Math.sin(SPATIAL[c]! * xn * 2 + voice.phasesA[c]!);
          spreadB += past * Math.sin(SPATIAL[c]! * xn * 2 + voice.phasesB[c]!);
        }
        const amplitude = voice.past(delay, 0);
        a = clamp((rest + 0.9 * spreadA + 0.55 * amplitude) * taper, -1, 1);
        b = clamp((-rest + 0.9 * spreadB - 0.55 * amplitude) * taper, -1, 1);
        light = 0.35 + 0.65 * Math.min(1, amplitude * 2.2);
      }
      const low = Math.min(a, b);
      const high = Math.max(a, b);
      for (let r = 0; r < rows; r++) {
        const y = centre === 0 ? 0 : (r - centre) / centre;
        const onTrace = Math.max(bump(y - a, 0.2), bump(y - b, 0.2));
        const between = y >= low && y <= high ? 0.55 : 0;
        const lit = Math.max(onTrace, between) * light;
        const n = i * rows + r;
        const head = Math.max(this.fresh[n]! * headKeep, lit);
        const tail = Math.max(this.#tail[n]! * tailKeep, lit);
        this.fresh[n] = head;
        this.#tail[n] = tail;
        this.dots[n] = Math.min(1, Math.max(head, TAIL_SHARE * tail));
      }
    }
  }
}

/**
 * The plate's colour from its style. Reading the computed style each frame is
 * slow, so the colour is read once and again only for a moment after a change
 * of mode, look or theme, long enough to follow the CSS colour transition.
 */
export class Ink {
  readonly #read: () => string;
  readonly #settle: number;
  #colour = "";
  #until = -Infinity;

  constructor(read: () => string, settle = 300) {
    this.#read = read;
    this.#settle = settle;
  }

  stale(now: number) {
    this.#until = now + this.#settle;
  }

  read(now: number) {
    if (!this.#colour || now <= this.#until) this.#colour = this.#read();
    return this.#colour;
  }
}
