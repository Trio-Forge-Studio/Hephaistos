import * as Schema from "effect/Schema";
import { encodeRgbaPng } from "../Png.ts";

const dimension = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4096 }));
export const Pixels = Schema.Struct({ width: dimension, height: dimension, rgba: Schema.String });

export async function encodePng({ width, height, rgba }: typeof Pixels.Type) {
  const pixels = Buffer.from(rgba, "base64");
  if (pixels.length !== width * 4 * height || pixels.toString("base64") !== rgba) return undefined;
  const png = await encodeRgbaPng(width, height, pixels);
  return { width, height, mimeType: "image/png" as const, data: png.toString("base64") };
}
