import { crc32 } from "node:zlib";

export const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function rgbaHeader(width: number, height: number) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  return header;
}

function chunk(type: "IHDR" | "IDAT" | "IEND", data: Buffer) {
  const prefix = Buffer.allocUnsafe(8);
  prefix.writeUInt32BE(data.length);
  prefix.write(type, 4, "ascii");
  const checksum = Buffer.allocUnsafe(4);
  checksum.writeUInt32BE(crc32(data, crc32(prefix.subarray(4))));
  return [prefix, data, checksum];
}

const end = chunk("IEND", Buffer.alloc(0));

export function packPng(header: Buffer, compressed: Buffer) {
  return Buffer.concat([
    pngSignature,
    ...chunk("IHDR", header),
    ...chunk("IDAT", compressed),
    ...end,
  ]);
}
