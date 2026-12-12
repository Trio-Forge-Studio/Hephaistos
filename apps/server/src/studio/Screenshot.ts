import { crc32, deflate } from "node:zlib";
import * as Schema from "effect/Schema";
import { promisify } from "node:util";

const compress = promisify(deflate);

const dimension = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4096 }));
export const Pixels = Schema.Struct({ width: dimension, height: dimension, rgba: Schema.String });

function chunk(name: string, data: Buffer) {
  const block = Buffer.alloc(data.length + 12);
  block.writeUInt32BE(data.length);
  block.write(name, 4, "ascii");
  data.copy(block, 8);
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
  return block;
}

export async function encodePng({ width, height, rgba }: typeof Pixels.Type) {
  const stride = width * 4;
  const pixels = Buffer.from(rgba, "base64");
  if (pixels.length !== stride * height || pixels.toString("base64") !== rgba) return undefined;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++)
    pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", await compress(rows, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { width, height, mimeType: "image/png" as const, data: png.toString("base64") };
}
