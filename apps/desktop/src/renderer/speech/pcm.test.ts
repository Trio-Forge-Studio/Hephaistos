import { Int16PcmBase64, SPEECH_SAMPLE_RATE } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import { inputLevel, PcmEncoder, toBase64 } from "./pcm.ts";

const encode = (inputRate: number, signal: Float32Array, blocks: ReadonlyArray<number> = [128]) => {
  const chunks: Uint8Array[] = [];
  const encoder = new PcmEncoder(inputRate, SPEECH_SAMPLE_RATE, (pcm) => chunks.push(pcm));
  for (let start = 0, block = 0; start < signal.length; block++) {
    const size = blocks[block % blocks.length] ?? 128;
    encoder.push(signal.subarray(start, start + size));
    start += size;
  }
  encoder.flush();
  return chunks;
};

const decode = (chunks: ReadonlyArray<Uint8Array>) =>
  chunks.flatMap((chunk) => {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    return Array.from({ length: chunk.length / 2 }, (_, i) => view.getInt16(2 * i, true));
  });

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (byte) => byte.charCodeAt(0));

const sine = (rate: number, frequency: number, amplitude: number, seconds: number) =>
  Float32Array.from(
    { length: rate * seconds },
    (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / rate),
  );

const steady = (samples: ReadonlyArray<number>) =>
  samples.slice(1000, -1000).map((sample) => sample / 32768);

const amplitude = (samples: ReadonlyArray<number>) =>
  Math.sqrt((2 * samples.reduce((sum, sample) => sum + sample * sample, 0)) / samples.length);

const frequency = (samples: ReadonlyArray<number>) => {
  const crossings: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1] ?? 0;
    const after = samples[i] ?? 0;
    if (before < 0 && after >= 0) crossings.push(i - 1 + before / (before - after));
  }
  const first = crossings[0] ?? 0;
  const last = crossings.at(-1) ?? 0;
  return ((crossings.length - 1) * SPEECH_SAMPLE_RATE) / (last - first);
};

describe("PcmEncoder", () => {
  for (const rate of [48_000, 44_100]) {
    for (const tone of [440, 3000]) {
      it(`keeps the frequency and amplitude of a ${tone} Hz sine resampled from ${rate} Hz`, () => {
        const samples = decode(encode(rate, sine(rate, tone, 0.5, 1)));
        expect(samples).toHaveLength(SPEECH_SAMPLE_RATE);
        expect(frequency(steady(samples))).toBeCloseTo(tone, 1);
        expect(amplitude(steady(samples))).toBeCloseTo(0.5, 2);
      });
    }

    it(`removes a 12 kHz tone from ${rate} Hz audio instead of folding it under 8 kHz`, () => {
      const samples = decode(encode(rate, sine(rate, 12_000, 0.5, 1)));
      expect(amplitude(steady(samples))).toBeLessThan(0.001);
    });
  }

  it("clips samples beyond full scale to the Int16 range", () => {
    const signal = Float32Array.of(1.5, -1.5, 1, -1, 0.5, -0.5, 0);
    expect(decode(encode(SPEECH_SAMPLE_RATE, signal))).toEqual([
      32767, -32768, 32767, -32768, 16384, -16384, 0,
    ]);
  });

  it("delivers every sample once, in 100 ms chunks and a shorter last one", () => {
    const ramp = Float32Array.from({ length: 2 * 1600 + 777 }, (_, i) => (i - 2000) / 32768);
    const chunks = encode(SPEECH_SAMPLE_RATE, ramp, [1, 127, 128, 1000, 333, 2500]);
    expect(chunks.map((chunk) => chunk.length / 2)).toEqual([1600, 1600, 777]);
    expect(decode(chunks)).toEqual(Array.from(ramp, (sample) => sample * 32768));
  });

  it("resamples the same way whatever block sizes the audio arrives in", () => {
    const noise = Float32Array.from({ length: 48_000 + 7 }, (_, i) => Math.sin(i * i) * 0.8);
    const whole = decode(encode(48_000, noise, [noise.length]));
    expect(whole).toHaveLength(Math.ceil(noise.length / 3));
    expect(decode(encode(48_000, noise, [128, 1, 77, 4096]))).toEqual(whole);
  });

  it("emits nothing when it heard nothing", () => {
    expect(encode(48_000, new Float32Array(0))).toEqual([]);
  });
});

describe("toBase64", () => {
  it("encodes a chunk as base64 that the dictation contract accepts and that decodes back", () => {
    for (const chunk of encode(48_000, sine(48_000, 440, 0.9, 0.25))) {
      const text = toBase64(chunk);
      expect(Schema.is(Int16PcmBase64)(text)).toBe(true);
      expect(fromBase64(text)).toEqual(chunk);
    }
  });

  it("round-trips a buffer of any length", () => {
    const bytes = Uint8Array.from({ length: 70_001 }, (_, i) => (i * 31) % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});

describe("inputLevel", () => {
  it("reads silence as 0, -30 dBFS as half and full scale as 1", () => {
    expect(inputLevel(new Float32Array(2048))).toBe(0);
    expect(inputLevel(new Float32Array(2048).fill(10 ** (-30 / 20)))).toBeCloseTo(0.5, 5);
    expect(inputLevel(new Float32Array(2048).fill(-1))).toBe(1);
  });
});
