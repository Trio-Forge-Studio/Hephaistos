import type { SpeechModelId } from "@hephaistos/contracts";

export interface SpeechModelEntry {
  readonly id: SpeechModelId;
  readonly name: string;
  readonly repository: string;
  readonly revision: string;
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
}

export const DEFAULT_SPEECH_MODEL: SpeechModelEntry = {
  id: "parakeet-unified-en-0.6b",
  name: "Parakeet Unified English 0.6B",
  repository: "handy-computer/parakeet-unified-en-0.6b-gguf",
  revision: "7e948f21b7bdbac698d3318db9d350f1096f3b6c",
  file: "parakeet-unified-en-0.6b-Q8_0.gguf",
  bytes: 731_357_568,
  sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
};

export const SPEECH_MODELS: ReadonlyArray<SpeechModelEntry> = [DEFAULT_SPEECH_MODEL];
