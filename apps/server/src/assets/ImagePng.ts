import { crc32, deflateSync, inflateSync } from "node:zlib";

export interface Raster {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

export const maxImageBytes = 32 * 1024 * 1024;
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function chunk(type: string, data: Uint8Array) {
  const bytes = Buffer.allocUnsafe(data.length + 12);
  bytes.writeUInt32BE(data.length, 0);
  bytes.write(type, 4, "ascii");
  bytes.set(data, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function paeth(left: number, above: number, corner: number) {
  const estimate = left + above - corner;
  const a = Math.abs(estimate - left);
  const b = Math.abs(estimate - above);
  const c = Math.abs(estimate - corner);
  if (a <= b && a <= c) return left;
  return b <= c ? above : corner;
}

export function encodePng({ width, height, pixels }: Raster) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  const stride = 4 * width;
  const filtered = Buffer.allocUnsafe((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    filtered[row + y] = 4;
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? pixels[row + x - 4]! : 0;
      const above = y > 0 ? pixels[row + x - stride]! : 0;
      const corner = x >= 4 && y > 0 ? pixels[row + x - stride - 4]! : 0;
      filtered[row + y + x + 1] = pixels[row + x]! - paeth(left, above, corner);
    }
  }
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(filtered, { level: 4 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const formats: Partial<Record<number, { channels: number; depths: readonly number[] }>> = {
  0: { channels: 1, depths: [1, 2, 4, 8, 16] },
  2: { channels: 3, depths: [8, 16] },
  3: { channels: 1, depths: [1, 2, 4, 8] },
  4: { channels: 2, depths: [8, 16] },
  6: { channels: 4, depths: [8, 16] },
};

const adam7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

function sample(row: Buffer, index: number, depth: number) {
  if (depth === 16) return row.readUInt16BE(index * 2);
  const bit = index * depth;
  return (row[bit >> 3]! >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

function unfilter(row: Buffer, prior: Buffer, distance: number, filter: number) {
  switch (filter) {
    case 1:
      for (let x = distance; x < row.length; x++) {
        row[x] = row[x]! + row[x - distance]!;
      }
      break;
    case 2:
      for (let x = 0; x < row.length; x++) {
        row[x] = row[x]! + prior[x]!;
      }
      break;
    case 3:
      for (let x = 0; x < row.length; x++) {
        const left = x >= distance ? row[x - distance]! : 0;
        row[x] = row[x]! + ((left + prior[x]!) >> 1);
      }
      break;
    case 4:
      for (let x = 0; x < row.length; x++) {
        const left = x >= distance ? row[x - distance]! : 0;
        const above = prior[x]!;
        const corner = x >= distance ? prior[x - distance]! : 0;
        row[x] = row[x]! + paeth(left, above, corner);
      }
      break;
  }
}

export function decodePng(bytes: Buffer): Raster | undefined {
  if (
    bytes.length < 45 ||
    bytes.length > maxImageBytes ||
    !bytes.subarray(0, 8).equals(signature) ||
    bytes.readUInt32BE(8) !== 13 ||
    bytes.toString("ascii", 12, 16) !== "IHDR"
  )
    return undefined;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const depth = bytes[24]!;
  const type = bytes[25]!;
  const interlace = bytes[28]!;
  if (
    width < 1 ||
    height < 1 ||
    width > 4096 ||
    height > 4096 ||
    width * height > 4_194_304 ||
    bytes[26] !== 0 ||
    bytes[27] !== 0 ||
    interlace > 1
  )
    return undefined;
  const format = formats[type];
  if (!format?.depths.includes(depth)) return undefined;
  const { channels } = format;

  const compressed: Buffer[] = [];
  let palette: Buffer | undefined;
  let transparent: Buffer | undefined;
  let ended = false;
  for (let offset = 8, count = 0; offset + 12 <= bytes.length && count < 16_384; count++) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + length + 12;
    if (
      end > bytes.length ||
      crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)
    )
      return undefined;
    const name = bytes.toString("ascii", offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, end - 4);
    if (name === "IDAT") compressed.push(data);
    if (name === "PLTE") palette = data;
    if (name === "tRNS") transparent = data;
    if (name === "IEND") {
      ended = length === 0 && end === bytes.length;
      break;
    }
    offset = end;
  }
  if (!ended || compressed.length === 0) return undefined;
  if (
    type === 3 &&
    (!palette || palette.length === 0 || palette.length > 768 || palette.length % 3 !== 0)
  )
    return undefined;
  if (
    transparent &&
    ((type === 0 && transparent.length !== 2) || (type === 2 && transparent.length !== 6))
  )
    return undefined;
  const transparentGray = type === 0 ? transparent?.readUInt16BE(0) : undefined;
  const transparentRgb =
    type === 2 && transparent
      ? [transparent.readUInt16BE(0), transparent.readUInt16BE(2), transparent.readUInt16BE(4)]
      : undefined;

  const passes = (interlace === 1 ? adam7 : ([[0, 0, 1, 1]] as const))
    .map(([x, y, dx, dy]) => {
      const columns = Math.max(0, Math.ceil((width - x) / dx));
      const rows = Math.max(0, Math.ceil((height - y) / dy));
      return { x, y, dx, dy, columns, rows, stride: Math.ceil((columns * channels * depth) / 8) };
    })
    .filter((pass) => pass.columns > 0 && pass.rows > 0);
  const expected = passes.reduce((sum, pass) => sum + (pass.stride + 1) * pass.rows, 0);
  let data: Buffer;
  try {
    const input = compressed.length === 1 ? compressed[0]! : Buffer.concat(compressed);
    data = inflateSync(input, { maxOutputLength: expected });
  } catch {
    return undefined;
  }
  if (data.length !== expected) return undefined;
  const pixels = new Uint8Array(width * height * 4);
  const distance = Math.ceil((channels * depth) / 8);
  const scale = 255 / ((1 << depth) - 1);
  let position = 0;
  for (const pass of passes) {
    let prior: Buffer = Buffer.alloc(pass.stride);
    for (let y = 0; y < pass.rows; y++) {
      const filter = data[position]!;
      if (filter > 4) return undefined;
      const row = data.subarray(position + 1, position + 1 + pass.stride);
      if (filter !== 0) unfilter(row, prior, distance, filter);
      prior = row;
      position += pass.stride + 1;
      if (type === 6 && depth === 8 && interlace === 0) {
        pixels.set(row, y * width * 4);
        continue;
      }
      if (type === 2 && depth === 8 && interlace === 0 && !transparentRgb) {
        let offset = y * width * 4;
        for (let index = 0; index < row.length; index += 3) {
          pixels[offset] = row[index]!;
          pixels[offset + 1] = row[index + 1]!;
          pixels[offset + 2] = row[index + 2]!;
          pixels[offset + 3] = 255;
          offset += 4;
        }
        continue;
      }
      for (let x = 0; x < pass.columns; x++) {
        const index = x * channels;
        const offset = ((pass.y + y * pass.dy) * width + pass.x + x * pass.dx) * 4;
        const first = sample(row, index, depth);
        let alpha = 255;
        if (type === 3) {
          const paletteOffset = first * 3;
          if (!palette || paletteOffset + 2 >= palette.length) return undefined;
          pixels[offset] = palette[paletteOffset]!;
          pixels[offset + 1] = palette[paletteOffset + 1]!;
          pixels[offset + 2] = palette[paletteOffset + 2]!;
          alpha = transparent?.[first] ?? 255;
        } else if (type === 0 || type === 4) {
          const gray = Math.round(first * scale);
          pixels[offset] = gray;
          pixels[offset + 1] = gray;
          pixels[offset + 2] = gray;
          if (type === 4) alpha = Math.round(sample(row, index + 1, depth) * scale);
          if (first === transparentGray) alpha = 0;
        } else {
          const green = sample(row, index + 1, depth);
          const blue = sample(row, index + 2, depth);
          pixels[offset] = Math.round(first * scale);
          pixels[offset + 1] = Math.round(green * scale);
          pixels[offset + 2] = Math.round(blue * scale);
          if (type === 6) alpha = Math.round(sample(row, index + 3, depth) * scale);
          if (
            transparentRgb &&
            first === transparentRgb[0] &&
            green === transparentRgb[1] &&
            blue === transparentRgb[2]
          )
            alpha = 0;
        }
        pixels[offset + 3] = alpha;
      }
    }
  }
  return { width, height, pixels };
}

function downsample(source: Raster, width: number, height: number): Raster {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const top = Math.floor((y * source.height) / height);
    const bottom = Math.floor(((y + 1) * source.height) / height);
    for (let x = 0; x < width; x++) {
      const left = Math.floor((x * source.width) / width);
      const right = Math.floor(((x + 1) * source.width) / width);
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let row = top; row < bottom; row++) {
        for (let column = left; column < right; column++) {
          const index = (row * source.width + column) * 4;
          const weight = source.pixels[index + 3]!;
          red += source.pixels[index]! * weight;
          green += source.pixels[index + 1]! * weight;
          blue += source.pixels[index + 2]! * weight;
          alpha += weight;
        }
      }
      const index = (y * width + x) * 4;
      if (alpha > 0) {
        pixels[index] = Math.round(red / alpha);
        pixels[index + 1] = Math.round(green / alpha);
        pixels[index + 2] = Math.round(blue / alpha);
      }
      pixels[index + 3] = Math.round(alpha / ((bottom - top) * (right - left)));
    }
  }
  return { width, height, pixels };
}

export function imagePreview(source: Raster) {
  const prefix = "data:image/png;base64,";
  const maxEdge = Math.max(source.width, source.height);
  for (let edge = 256; ; edge = Math.floor(edge * 0.75)) {
    const scale = Math.min(1, edge / maxEdge);
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const preview = encodePng(downsample(source, width, height));
    const urlLength = prefix.length + 4 * Math.ceil(preview.length / 3);
    if (urlLength <= 80 * 1024) return prefix + preview.toString("base64");
  }
}
