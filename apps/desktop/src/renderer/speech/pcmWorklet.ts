import { PcmEncoder } from "./pcm.ts";

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: new (options: { processorOptions: { outputRate: number } }) => AudioWorkletProcessor,
): void;

class PcmCapture extends AudioWorkletProcessor {
  readonly #encoder: PcmEncoder;
  #stopped = false;

  constructor(options: { processorOptions: { outputRate: number } }) {
    super();
    this.#encoder = new PcmEncoder(sampleRate, options.processorOptions.outputRate, (pcm) =>
      this.port.postMessage(pcm, [pcm.buffer]),
    );
    this.port.addEventListener("message", () => {
      if (this.#stopped) return;
      this.#stopped = true;
      this.#encoder.flush();
      this.port.postMessage("stopped", []);
    });
    this.port.start();
  }

  process(inputs: ReadonlyArray<ReadonlyArray<Float32Array>>) {
    const samples = inputs[0]?.[0];
    if (!this.#stopped && samples !== undefined) this.#encoder.push(samples);
    return !this.#stopped;
  }
}

registerProcessor("hephaistos-pcm-capture", PcmCapture);
