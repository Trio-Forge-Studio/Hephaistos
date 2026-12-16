const ZERO_CROSSINGS = 16;
const ROLLOFF = 0.9;
const CHUNKS_PER_SECOND = 10;

const greatestCommonDivisor = (a: number, b: number): number =>
  b === 0 ? a : greatestCommonDivisor(b, a % b);

const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

const blackman = (t: number) =>
  0.42 + 0.5 * Math.cos(Math.PI * t) + 0.08 * Math.cos(2 * Math.PI * t);

const filterWeights = (phase: number, up: number, half: number, cutoff: number) => {
  const weights = Float64Array.from({ length: 2 * half }, (_, tap) => {
    const x = tap - half + 1 - phase / up;
    return cutoff * sinc(cutoff * x) * blackman(x / half);
  });
  const gain = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / gain);
};

export class PcmEncoder {
  readonly #up: number;
  readonly #down: number;
  readonly #half: number;
  readonly #kernels: ReadonlyArray<Float64Array>;
  readonly #chunkSamples: number;
  readonly #onChunk: (pcm: Uint8Array<ArrayBuffer>) => void;
  #input = new Float32Array(8192);
  #inputStart: number;
  #inputLength: number;
  #received = 0;
  #base = 0;
  #phase = 0;
  #chunk: DataView<ArrayBuffer>;
  #chunkLength = 0;

  constructor(
    inputRate: number,
    outputRate: number,
    onChunk: (pcm: Uint8Array<ArrayBuffer>) => void,
  ) {
    const divisor = greatestCommonDivisor(inputRate, outputRate);
    this.#up = outputRate / divisor;
    this.#down = inputRate / divisor;
    const cutoff = this.#up < this.#down ? (ROLLOFF * this.#up) / this.#down : 1;
    const half = Math.ceil(ZERO_CROSSINGS / cutoff);
    this.#half = half;
    this.#kernels = Array.from({ length: this.#up }, (_, phase) =>
      filterWeights(phase, this.#up, half, cutoff),
    );
    this.#inputStart = 1 - half;
    this.#inputLength = half - 1;
    this.#chunkSamples = outputRate / CHUNKS_PER_SECOND;
    this.#chunk = new DataView(new ArrayBuffer(2 * this.#chunkSamples));
    this.#onChunk = onChunk;
  }

  push(samples: Float32Array) {
    this.#append(samples);
    this.#received += samples.length;
    this.#drain();
  }

  flush() {
    this.#append(new Float32Array(this.#half));
    this.#drain();
    if (this.#chunkLength > 0) this.#emit();
  }

  #append(samples: Float32Array) {
    if (this.#inputLength + samples.length > this.#input.length) {
      const consumed = this.#base - this.#half + 1 - this.#inputStart;
      const kept = this.#inputLength - consumed;
      if (kept + samples.length > this.#input.length) {
        const input = new Float32Array(2 * (kept + samples.length));
        input.set(this.#input.subarray(consumed, this.#inputLength));
        this.#input = input;
      } else {
        this.#input.copyWithin(0, consumed, this.#inputLength);
      }
      this.#inputStart += consumed;
      this.#inputLength = kept;
    }
    this.#input.set(samples, this.#inputLength);
    this.#inputLength += samples.length;
  }

  #drain() {
    const end = this.#inputStart + this.#inputLength;
    while (
      this.#base + this.#half < end &&
      this.#base * this.#up + this.#phase < this.#received * this.#up
    ) {
      const kernel = this.#kernels[this.#phase] ?? [];
      const offset = this.#base - this.#half + 1 - this.#inputStart;
      let sample = 0;
      for (let tap = 0; tap < kernel.length; tap++) {
        sample += (kernel[tap] ?? 0) * (this.#input[offset + tap] ?? 0);
      }
      this.#write(sample);
      this.#phase += this.#down;
      this.#base += Math.floor(this.#phase / this.#up);
      this.#phase %= this.#up;
    }
  }

  #write(sample: number) {
    const value = Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));
    this.#chunk.setInt16(2 * this.#chunkLength, value, true);
    this.#chunkLength++;
    if (this.#chunkLength === this.#chunkSamples) this.#emit();
  }

  #emit() {
    this.#onChunk(new Uint8Array(this.#chunk.buffer, 0, 2 * this.#chunkLength));
    this.#chunk = new DataView(new ArrayBuffer(2 * this.#chunkSamples));
    this.#chunkLength = 0;
  }
}

export const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x2000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x2000));
  }
  return btoa(binary);
};

export const inputLevel = (samples: Float32Array) => {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  const decibels = 10 * Math.log10(energy / samples.length);
  return Math.min(1, Math.max(0, 1 + decibels / 60));
};
