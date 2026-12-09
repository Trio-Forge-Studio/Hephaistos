import { inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Bytes per pixel for the PNG colour types this reader accepts, all at 8 bits per channel. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export interface ColourCount {
	width: number;
	height: number;
	/** The number of different colours among the sampled pixels. */
	distinct: number;
}

/**
 * Counts the different colours in a PNG, on a grid of one pixel every `step` pixels.
 * A blank capture has one colour, so the count tells a real frame from an empty one.
 */
export function countColours(png: Buffer, step = 8): ColourCount {
	if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("The image is not a PNG");

	let width = 0;
	let height = 0;
	let channels = 0;
	const data: Buffer[] = [];

	for (let offset = 8; offset < png.length; ) {
		const length = png.readUInt32BE(offset);
		const type = png.toString("latin1", offset + 4, offset + 8);
		const body = png.subarray(offset + 8, offset + 8 + length);

		if (type === "IHDR") {
			width = body.readUInt32BE(0);
			height = body.readUInt32BE(4);
			const bitDepth = body[8];
			const colourType = body[9];
			const interlace = body[12];
			channels = CHANNELS[colourType] ?? 0;
			if (bitDepth !== 8 || channels === 0 || interlace !== 0) {
				throw new Error(`Unsupported PNG: bit depth ${bitDepth}, colour type ${colourType}, interlace ${interlace}`);
			}
		} else if (type === "IDAT") {
			data.push(body);
		} else if (type === "IEND") {
			break;
		}

		offset += 12 + length;
	}

	const raw = inflateSync(Buffer.concat(data));
	const stride = width * channels;
	const pixels = Buffer.alloc(stride * height);

	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		const out = pixels.subarray(y * stride, (y + 1) * stride);
		const above = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;

		for (let x = 0; x < stride; x++) {
			const left = x >= channels ? out[x - channels] : 0;
			const up = above ? above[x] : 0;
			const upLeft = above && x >= channels ? above[x - channels] : 0;

			let predicted = 0;
			if (filter === 1) predicted = left;
			else if (filter === 2) predicted = up;
			else if (filter === 3) predicted = (left + up) >> 1;
			else if (filter === 4) {
				const estimate = left + up - upLeft;
				const distLeft = Math.abs(estimate - left);
				const distUp = Math.abs(estimate - up);
				const distUpLeft = Math.abs(estimate - upLeft);
				predicted = distLeft <= distUp && distLeft <= distUpLeft ? left : distUp <= distUpLeft ? up : upLeft;
			}

			out[x] = (line[x] + predicted) & 0xff;
		}
	}

	const colourBytes = Math.min(channels, 3);
	const colours = new Set<number>();
	for (let y = 0; y < height; y += step) {
		for (let x = 0; x < width; x += step) {
			const at = y * stride + x * channels;
			let colour = 0;
			for (let c = 0; c < colourBytes; c++) colour = (colour << 8) | pixels[at + c];
			colours.add(colour);
		}
	}

	return { width, height, distinct: colours.size };
}
