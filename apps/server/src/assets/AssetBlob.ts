import type { AssetMime } from "@hephaistos/contracts";

export function assetBlob(bytes: Buffer, type: AssetMime): Blob {
  const view =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : Uint8Array.from(bytes);
  return new Blob([view], { type });
}
