import { strict as assert } from "node:assert";
import { afterEach, expect, it, vi } from "vitest";

import type { Input } from "./Generate.ts";
import { decodePng, encodePng } from "./ImagePng.ts";
import { localImage, openAIImage } from "./Images.ts";

const prompt = "Snowy mountain lake at sunset";
const seed = 137;

const fetchMock = vi.fn<typeof fetch>();

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

it("decodes opaque 8-bit RGB rows with an Up filter on the second row", () => {
  const rgb = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGPgEpHTMLJhYmRkZGJiAgAIJQDemX4bXgAAAABJRU5ErkJggg==",
    "base64",
  );
  expect(decodePng(rgb)?.pixels).toEqual(
    new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255, 11, 21, 31, 255, 42, 52, 62, 255]),
  );
});

it("applies transparency only to matching 8-bit RGB pixels", () => {
  const transparentRgb = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAABnRSTlMACgAUAB7FNin/AAAAD0lEQVR4nGPgEpHTMLIBAAI3ANNbVlHYAAAAAElFTkSuQmCC",
    "base64",
  );
  expect(decodePng(transparentRgb)?.pixels).toEqual(
    new Uint8Array([10, 20, 30, 0, 40, 50, 60, 255]),
  );
});

it.each([
  ["thumbnail", 1280, 720],
  ["icon", 512, 512],
  ["image", 1024, 1024],
] as const)("renders a %s and a compact PNG preview offline", async (kind, width, height) => {
  vi.stubGlobal("fetch", fetchMock);
  const image = await localImage({ kind, prompt, seed });
  expect(image).toMatchObject({ mime: "image/png", name: prompt });
  expect(image.bytes.length).toBeLessThan(32 * 1024 * 1024);
  expect(image.preview.length).toBeLessThanOrEqual(80 * 1024);
  expect(image.preview).toMatch(/^data:image\/png;base64,/u);
  const png = decodePng(image.bytes);
  const preview = decodePng(Buffer.from(image.preview.split(",")[1]!, "base64"));
  expect(png).toMatchObject({ width, height });
  expect(preview!.width).toBeLessThan(width);
  expect(preview!.height).toBeLessThan(height);
  const colors = new Set<number>();
  const pixels = png!.pixels;
  for (let offset = 0; offset < pixels.length; offset += 400) {
    colors.add((pixels[offset]! << 16) | (pixels[offset + 1]! << 8) | pixels[offset + 2]!);
  }
  expect(colors.size).toBeGreaterThan(100);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("repeats a seed and varies art with prompt and seed", async () => {
  const input = { kind: "thumbnail", prompt, seed } as const;
  const original = await localImage(input);
  const repeated = await localImage(input);
  const otherSeed = await localImage({ ...input, seed: seed + 1 });
  const otherPrompt = await localImage({ ...input, prompt: "Neon purple Saturn in orbit" });
  expect(repeated.bytes.equals(original.bytes)).toBe(true);
  expect(otherSeed.bytes.equals(original.bytes)).toBe(false);
  expect(otherPrompt.bytes.equals(original.bytes)).toBe(false);
});

it("decodes colors and alpha from a 1-bit indexed PNG", () => {
  const palette = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABAQMAAADO7O3JAAAABlBMVEUMIjhOWng4tTmEAAAAAnRSTlMAscr1TiIAAAAKSURBVHicY3AAAABCAEEpN/TvAAAAAElFTkSuQmCC",
    "base64",
  );
  expect(decodePng(palette)?.pixels).toEqual(new Uint8Array([12, 34, 56, 0, 78, 90, 120, 177]));
});

it("rejects an indexed PNG that references a missing palette entry", () => {
  const invalidPalette = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABAQMAAADO7O3JAAAAA1BMVEUMIjgh0DoAAAAAAXRSTlMAQObYZgAAAApJREFUeJxjcAAAAEIAQSk39O8AAAAASUVORK5CYII=",
    "base64",
  );
  expect(decodePng(invalidPalette)).toBeUndefined();
});

function reference(
  right: boolean,
  color: readonly [number, number, number],
): NonNullable<Input["reference"]> {
  const width = 64;
  const height = 32;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.set(
        x >= width / 2 === right ? [...color, 255] : [7, 11, 24, 255],
        (y * width + x) * 4,
      );
    }
  }
  return {
    bytes: encodePng({ width, height, pixels }),
    mime: "image/png",
    prompt: "Reference",
    seed: 1,
  };
}

it("uses the reference pixels to move the focal point and tint the art", async () => {
  const input = { kind: "thumbnail", prompt: "Lightning badge", seed } as const;
  const left = await localImage({ ...input, reference: reference(false, [255, 200, 80]) });
  const right = await localImage({ ...input, reference: reference(true, [255, 200, 80]) });
  const cool = await localImage({ ...input, reference: reference(false, [80, 200, 255]) });
  const measure = (bytes: Buffer) => {
    const { width, height, pixels } = decodePng(bytes)!;
    let total = 0;
    let position = 0;
    let warmth = 0;
    for (let y = 0; y < height; y += 4) {
      for (let x = 0; x < width; x += 4) {
        const index = (y * width + x) * 4;
        const red = pixels[index]!;
        const green = pixels[index + 1]!;
        const blue = pixels[index + 2]!;
        const weight = ((red + green + blue) / (3 * 255)) ** 5;
        position += (x / width) * weight;
        warmth += (red - blue) * weight;
        total += weight;
      }
    }
    return { position: position / total, warmth: warmth / total };
  };
  const first = measure(left.bytes);
  expect(measure(right.bytes).position - first.position).toBeGreaterThan(0.1);
  expect(first.warmth - measure(cool.bytes).warmth).toBeGreaterThan(10);
});

it("preserves the transparent sample when scaling 2-bit grayscale to RGBA", () => {
  const gray = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAABAgAAAACW50iwAAAAAnRSTlMAApidrBQAAAAKSURBVHicY5AGAAAdAByO9PUhAAAAAElFTkSuQmCC",
    "base64",
  );
  expect(decodePng(gray)?.pixels).toEqual(
    new Uint8Array([0, 0, 0, 255, 85, 85, 85, 255, 170, 170, 170, 0, 255, 255, 255, 255]),
  );
});

it("scales 16-bit grayscale and alpha independently", () => {
  const gray = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABEAQAAAAOu2tCAAAAEUlEQVR4nGNgYPj/v6HBwQEADz4Df2Emj7sAAAAASUVORK5CYII=",
    "base64",
  );
  expect(decodePng(gray)?.pixels).toEqual(new Uint8Array([0, 0, 0, 255, 128, 128, 128, 64]));
});

it("rejects malformed or non-image references and unsupported output kinds", async () => {
  const valid = reference(false, [255, 200, 80]);
  const corrupt = Buffer.from(valid.bytes);
  corrupt[45] = corrupt[45]! ^ 1;
  const input = { kind: "icon", prompt, seed } as const;
  await expect(
    localImage({ ...input, reference: { ...valid, bytes: corrupt } }),
  ).rejects.toMatchObject({ reason: "Choose a valid PNG image as the reference." });
  await expect(
    localImage({ ...input, reference: { ...valid, mime: "audio/wav" } }),
  ).rejects.toMatchObject({ reason: "Choose a valid PNG image as the reference." });
  await expect(localImage({ ...input, kind: "sound" })).rejects.toMatchObject({
    reason: "Choose image, icon or thumbnail for image generation.",
  });
});

it("returns a cancellation error when interrupted before local encoding", async () => {
  const controller = new AbortController();
  const rendering = localImage({ kind: "thumbnail", prompt, seed }, controller.signal);
  controller.abort(new Error("private cancellation details"));
  await expect(rendering).rejects.toMatchObject({ reason: "Image generation was cancelled." });
});

function providerResponse(width: number, height: number) {
  const pixels = new Uint8Array(width * height * 4).fill(255);
  const png = encodePng({ width, height, pixels });
  fetchMock.mockResolvedValue(Response.json({ data: [{ b64_json: png.toString("base64") }] }));
  vi.stubGlobal("fetch", fetchMock);
  return png;
}

it("requests one 16:9 PNG on the pinned OpenAI generation endpoint", async () => {
  const png = providerResponse(1536, 864);
  const generated = await openAIImage("fixture-key", { kind: "thumbnail", prompt, seed });
  const [url, options] = fetchMock.mock.calls[0]!;
  expect(url).toBe("https://api.openai.com/v1/images/generations");
  expect(options).toMatchObject({
    method: "POST",
    headers: { Authorization: "Bearer fixture-key", "Content-Type": "application/json" },
  });
  const body = options?.body;
  assert(typeof body === "string");
  expect(JSON.parse(body)).toEqual({
    model: "gpt-image-2.5-flare-2026-09-08",
    prompt: expect.stringContaining(prompt),
    n: 1,
    size: "1536x864",
    quality: "medium",
    output_format: "png",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(generated.model).toBe("gpt-image-2.5-flare-2026-09-08");
  expect(generated.bytes.equals(png)).toBe(true);
  expect(generated.preview.length).toBeLessThanOrEqual(80 * 1024);
});

it("sends the reference PNG as multipart data to the OpenAI edits endpoint", async () => {
  providerResponse(1024, 1024);
  const asset = reference(false, [255, 200, 80]);
  await openAIImage("fixture-key", { kind: "icon", prompt, seed, reference: asset });
  const [url, options] = fetchMock.mock.calls[0]!;
  expect(url).toBe("https://api.openai.com/v1/images/edits");
  expect(options?.headers).toEqual({ Authorization: "Bearer fixture-key" });
  const form = options?.body;
  assert(form instanceof FormData);
  expect(form.get("size")).toBe("1024x1024");
  const file = form.get("image[]");
  assert(file instanceof File);
  expect(file.type).toBe("image/png");
  expect(Buffer.from(await file.arrayBuffer()).equals(asset.bytes)).toBe(true);
});

it("rejects provider output at unexpected dimensions", async () => {
  providerResponse(180, 90);
  await expect(openAIImage("fixture-key", { kind: "icon", prompt, seed })).rejects.toMatchObject({
    reason: "OpenAI did not return a PNG at the requested size.",
  });
});

it("reports missing credentials and discards private provider errors", async () => {
  vi.stubGlobal("fetch", fetchMock);
  const input = { kind: "image", prompt, seed } as const;
  await expect(openAIImage("", input)).rejects.toMatchObject({
    reason: "Add an OpenAI API key in Settings → Connectors or override it in Settings → Projects.",
  });
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValue(
    new Response("Private upstream diagnostic with fixture-key", { status: 401 }),
  );
  await expect(openAIImage("fixture-key", input)).rejects.toMatchObject({
    reason: "OpenAI rejected the API key or model access.",
  });
});

it("propagates cancellation to the provider request and sanitizes its reason", async () => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), {
          once: true,
        });
      }),
  );
  const controller = new AbortController();
  const response = openAIImage("fixture-key", { kind: "image", prompt, seed }, controller.signal);
  controller.abort(new Error("private cancellation details"));
  expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await expect(response).rejects.toMatchObject({ reason: "Image generation was cancelled." });
});
