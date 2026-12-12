import type { AssetKind, AssetMime } from "@hephaistos/contracts";
export interface Input {
  readonly kind: AssetKind;
  readonly prompt: string;
  readonly seed: number;
  readonly reference?: {
    readonly bytes: Buffer;
    readonly mime: AssetMime;
    readonly prompt: string;
    readonly seed: number;
  };
}
export interface Output {
  readonly bytes: Buffer;
  readonly mime: AssetMime;
  readonly preview: string;
  readonly model: string;
  readonly name: string;
}
