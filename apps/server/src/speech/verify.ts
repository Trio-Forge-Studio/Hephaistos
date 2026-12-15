import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import * as Effect from "effect/Effect";

import { correctSpelling, vocabularyFor } from "./Dictionary.ts";
import { SpeechEngine } from "./Engine.ts";

const { values } = parseArgs({
  options: {
    model: { type: "string" },
    wav: { type: "string" },
    expected: { type: "string" },
    words: { type: "string", default: "" },
    cpu: { type: "boolean", default: false },
    worker: { type: "string", default: join(import.meta.dirname, "engineWorker.ts") },
  },
});
if (!values.model || !values.wav || !values.expected) {
  console.error(
    "Usage: node apps/server/src/speech/verify.ts --model <gguf> --wav <wav> --expected <txt> [--words a,b,c] [--cpu] [--worker <entry>]",
  );
  process.exit(2);
}
const model = resolve(values.model);
const words = values.words.split(",").filter(Boolean);
const vocabulary = vocabularyFor(words);
const expected = readFileSync(values.expected, "utf8");

const wav = readFileSync(values.wav);
if (wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 16_000)
  throw new Error("Expected a 16 kHz mono WAV.");
let offset = 12;
while (wav.toString("ascii", offset, offset + 4) !== "data")
  offset += 8 + wav.readUInt32LE(offset + 4);
const pcm = Int16Array.from({ length: wav.readUInt32LE(offset + 4) / 2 }, (_, index) =>
  wav.readInt16LE(offset + 8 + index * 2),
);
const chunks = Array.from({ length: Math.ceil(pcm.length / 1_600) }, (_, index) =>
  pcm.slice(index * 1_600, (index + 1) * 1_600),
);

const tokens = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
const wordErrorRate = (reference: string, hypothesis: string) => {
  const want = tokens(reference);
  const got = tokens(hypothesis);
  let previous = Array.from({ length: got.length + 1 }, (_, index) => index);
  for (const [row, word] of want.entries()) {
    const current = [row + 1];
    for (const [column, candidate] of got.entries())
      current.push(
        Math.min(
          (previous[column + 1] ?? 0) + 1,
          (current[column] ?? 0) + 1,
          (previous[column] ?? 0) + (word === candidate ? 0 : 1),
        ),
      );
    previous = current;
  }
  return (100 * (previous[got.length] ?? 0)) / want.length;
};

const program = Effect.gen(function* () {
  const engine = yield* SpeechEngine;
  const loadStart = performance.now();
  const device = yield* engine.warm(model);
  const loadMs = performance.now() - loadStart;
  const { text, previews, finishMs } = yield* Effect.scoped(
    Effect.gen(function* () {
      const stream = yield* engine.open(model, vocabulary);
      let count = 0;
      let lastFeed = 0;
      for (const chunk of chunks) {
        lastFeed = performance.now();
        if (yield* stream.feed(chunk)) count++;
      }
      const final = yield* stream.finish;
      return { text: final, previews: count, finishMs: performance.now() - lastFeed };
    }),
  );
  console.log(`device: ${device.name} (${device.kind})`);
  console.log(`load: ${loadMs.toFixed(0)} ms`);
  console.log(`audio: ${(pcm.length / 16_000).toFixed(1)} s in ${chunks.length} chunks`);
  console.log(`previews: ${previews}`);
  console.log(`last feed to final text: ${finishMs.toFixed(0)} ms`);
  console.log(`words: ${words.length ? words.join(", ") : "none"}`);
  const corrected = correctSpelling(text, vocabulary);
  console.log(`text: ${text}`);
  console.log(`corrected: ${corrected}`);
  console.log(`expected: ${expected.trim()}`);
  console.log(`WER: ${wordErrorRate(expected, text).toFixed(1)}%`);
  console.log(`corrected WER: ${wordErrorRate(expected, corrected).toFixed(1)}%`);
});

await Effect.runPromise(
  program.pipe(
    Effect.provide(
      SpeechEngine.layer({ workerPath: values.worker, acceleration: values.cpu ? "cpu" : "auto" }),
    ),
  ),
);
