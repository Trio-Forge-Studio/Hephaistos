import { createHash } from "node:crypto";

import type { Input } from "./Generate.ts";

export const sampleRate = 44_100;
const tau = 2 * Math.PI;

const soundPresets = [
  { name: "Footsteps", match: /\b(footsteps?|walking|boots?|steps?)\b/i },
  { name: "Impact", match: /\b(impact|slam|hit|explosion|crash|thud)\b/i },
  { name: "Whoosh", match: /\b(whoosh|swoosh|swish|sweep|swing|dash)\b/i },
  { name: "Rain", match: /\b(rain|drizzle|storm|waterfall)\b/i },
  { name: "Chime", match: /\b(chime|coin|pickup|collect|bell|reward|sparkle|notification)\b/i },
] as const;

const musicPresets = [
  {
    name: "Chiptune",
    match: /\b(chiptune|pixel|retro|arcade|8[- ]bit)\b/i,
    bpm: 132,
    minor: false,
    progression: [0, 7, 9, 5],
    lead: 0.26,
    beat: 0.24,
  },
  {
    name: "Adventure",
    match: /\b(adventure|epic|battle|heroic|action|orchestral)\b/i,
    bpm: 112,
    minor: true,
    progression: [0, 8, 3, 10],
    lead: 0.2,
    beat: 0.32,
  },
  {
    name: "Electronic",
    match: /\b(electronic|techno|dance|drums?|upbeat|synthwave)\b/i,
    bpm: 120,
    minor: true,
    progression: [0, 3, 8, 7],
    lead: 0.19,
    beat: 0.42,
  },
  {
    name: "Ambient",
    match: /\b(ambient|relaxing|calm|soft|cozy|lofi|lo-fi|peaceful)\b/i,
    bpm: 76,
    minor: false,
    progression: [0, 9, 5, 7],
    lead: 0.11,
    beat: 0.03,
  },
] as const;

function randomSource({ kind, prompt, seed, reference }: Input) {
  const hash = createHash("sha256").update(JSON.stringify([kind, prompt, seed]));
  if (reference)
    hash.update(JSON.stringify([reference.prompt, reference.seed])).update(reference.bytes);
  let state = hash.digest().readUInt32LE() || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  };
}

function synthesizeSound(
  name: (typeof soundPresets)[number]["name"],
  anchor: number,
  random: () => number,
) {
  const pitch = 0.85 + anchor * 0.3;
  let low = 0;
  let slow = 0;
  const noise = () => {
    const white = random() * 2 - 1;
    low += 0.17 * (white - low);
    slow += 0.019 * (white - slow);
    return white;
  };
  let seconds: number;
  let sample: (time: number) => number;

  switch (name) {
    case "Footsteps": {
      const interval = 0.3 + random() * 0.11;
      seconds = 2 * interval + 0.27;
      sample = (time) => {
        const step = Math.min(2, Math.floor(time / interval));
        const age = time - step * interval;
        const crunch = noise() * 0.14 + low * 0.63;
        const heel = Math.sin(tau * (70 - step * 6) * pitch * age);
        const toe = Math.max(0, age - 0.045);
        return (
          (0.25 * heel + crunch) * Math.exp(-age * 42) + crunch * 8 * toe * Math.exp(-toe * 38)
        );
      };
      break;
    }
    case "Impact":
      seconds = 0.78;
      sample = (time) => {
        const crack = noise() * 0.34 + low * 0.5;
        const phase = tau * pitch * (40 * time + 2.8 * (1 - Math.exp(-30 * time)));
        return Math.sin(phase) * Math.exp(-13 * time) + crack * Math.exp(-43 * time);
      };
      break;
    case "Whoosh":
      seconds = 0.6 + random() * 0.45;
      sample = (time) => {
        const progress = time / seconds;
        const white = noise();
        const sweep = Math.sin(tau * pitch * time * (110 + progress * 370));
        return (
          Math.sin(Math.PI * progress) ** 3 * (low - slow + white * progress * 0.24 + sweep * 0.09)
        );
      };
      break;
    case "Rain": {
      let droplet = 0;
      seconds = 3;
      sample = (time) => {
        const white = noise();
        droplet = droplet * 0.975 + (random() > 0.999 ? random() * 0.3 : 0);
        return (white - low) * (0.12 + droplet) + slow * (0.5 + 0.25 * Math.sin(tau * time));
      };
      break;
    }
    case "Chime": {
      seconds = 1.05;
      const interval = 0.08 + random() * 0.045;
      sample = (time) => {
        const bell = (age: number, frequency: number) =>
          (Math.sin(tau * frequency * age) +
            0.33 * Math.sin(tau * frequency * 2.76 * age) * Math.exp(-11 * age)) *
          Math.exp(-7 * age) *
          Math.min(1, age * 360);
        return (
          0.6 * bell(time, 659.25 * pitch) + bell(Math.max(0, time - interval), 987.77 * pitch)
        );
      };
      break;
    }
  }

  const frames = Math.round(seconds * sampleRate);
  const buffer = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    const time = frame / sampleRate;
    const fade = Math.min(1, time * 250, (frames - 1 - frame) / (sampleRate * 0.05));
    buffer[frame] = sample(time) * fade;
  }
  return buffer;
}

const frequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function synthesizeMusic(
  preset: (typeof musicPresets)[number],
  anchor: number,
  random: () => number,
) {
  const beat = Math.round((60 * sampleRate) / preset.bpm);
  const tonic = 48 + Math.floor(anchor * 8);
  const scale = preset.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const buffer = new Float32Array(16 * beat);
  const motifs = Array.from({ length: 8 }, () => Math.floor(random() * 3));

  function mix(
    start: number,
    length: number,
    gain: number,
    voice: (time: number, age: number) => number,
  ) {
    let index = start;
    for (let offset = 0; offset < length; offset++) {
      const time = offset / sampleRate;
      const age = offset / length;
      buffer[index] = buffer[index]! + gain * voice(time, age);
      index++;
      if (index === buffer.length) index = 0;
    }
  }

  for (const [bar, degree] of preset.progression.entries()) {
    const start = bar * 4 * beat;
    const root = tonic + degree;
    const third = scale.includes((degree + 4) % 12) ? 4 : 3;
    const chord = [root, root + third, root + 7];
    const angles = chord.map((note) => tau * frequency(note));
    const length = 5 * beat;
    for (let offset = 0; offset < length; offset++) {
      const time = offset / sampleRate;
      const swell = Math.sin(Math.PI * (offset / length)) ** 2;
      const index = (start + offset) % buffer.length;
      for (const angle of angles) {
        const tone = swell * (Math.sin(angle * time) + 0.27 * Math.sin(angle * 2.004 * time));
        buffer[index] = buffer[index]! + 0.1 * tone;
      }
    }

    for (let step = 0; step < 8; step++) {
      const at = start + Math.round((step * beat) / 2);
      if (step % 4 === 0) {
        const bass = tau * frequency(root - 12);
        mix(
          at,
          Math.round(1.7 * beat),
          0.27,
          (time, age) => Math.sin(bass * time) * Math.min(1, age * 25) * (1 - age) ** 2,
        );
        mix(
          at,
          Math.round(0.22 * beat),
          preset.beat,
          (time, age) =>
            Math.sin(tau * (48 * time + 2 * (1 - Math.exp(-46 * time)))) * (1 - age) ** 3,
        );
      } else if (step % 2 === 0) {
        mix(
          at,
          Math.round(0.16 * beat),
          preset.beat * 0.46,
          (time, age) =>
            (0.3 * Math.sin(tau * 180 * time) + random() * 2 - 1) *
            Math.min(1, age * 45) *
            (1 - age) ** 3,
        );
      }

      const interval = chord[motifs[step]!]!;
      const angle = tau * frequency(interval + 12);
      const duration = Math.round(beat * (step % 4 === 3 ? 0.66 : 0.44));
      mix(at, duration, preset.lead, (time, age) => {
        const phase = angle * time;
        const harmonic =
          preset.name === "Chiptune" ? Math.sin(3 * phase) * 0.33 : Math.sin(2 * phase) * 0.22;
        return (Math.sin(phase) + harmonic) * Math.min(1, age * 28) * (1 - age) ** 2;
      });
    }
  }
  return buffer;
}

function findPreset<Preset extends { readonly match: RegExp }>(
  presets: readonly Preset[],
  fallback: Preset,
  input: Input,
) {
  return (
    presets.find(({ match }) => match.test(input.prompt)) ??
    presets.find(({ match }) => match.test(input.reference?.prompt ?? "")) ??
    fallback
  );
}

export function synthesize(input: Input, kind: "sound" | "music") {
  const random = randomSource(input);
  const anchor = input.reference ? randomSource({ kind, ...input.reference })() : random();
  const sound = findPreset(soundPresets, soundPresets[4], input);
  const music = findPreset(musicPresets, musicPresets[3], input);
  const samples =
    kind === "music"
      ? synthesizeMusic(music, anchor, random)
      : synthesizeSound(sound.name, anchor, random);
  let peak = 0;
  for (let index = 0; index < samples.length; index++) {
    peak = Math.max(peak, Math.abs(samples[index]!));
  }
  const pcm = Buffer.alloc(samples.length * 2);
  const gain = (0.82 * 32767) / peak;
  for (let index = 0; index < samples.length; index++) {
    pcm.writeInt16LE(Math.round(samples[index]! * gain), index * 2);
  }
  return { pcm, name: kind === "music" ? `${music.name} Loop` : sound.name };
}
