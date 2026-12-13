import { promisify } from "node:util";
import { deflate } from "node:zlib";
import * as Schema from "effect/Schema";
import { packPng, rgbaHeader } from "../Png.ts";

const compress = promisify(deflate);

const dimension = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4096 }));
export const Pixels = Schema.Struct({ width: dimension, height: dimension, rgba: Schema.String });

export async function encodePng({ width, height, rgba }: typeof Pixels.Type) {
  const stride = width * 4;
  const pixels = Buffer.from(rgba, "base64");
  if (pixels.length !== stride * height || pixels.toString("base64") !== rgba) return undefined;
  const header = rgbaHeader(width, height);
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++)
    pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const png = packPng(header, await compress(rows, { level: 1 }));
  return { width, height, mimeType: "image/png" as const, data: png.toString("base64") };
}
