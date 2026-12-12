import { setImmediate } from "node:timers/promises";

import { problem } from "../threads/Conversation.ts";
import type { Input, Output } from "./Generate.ts";
import { drawImage } from "./ImageArt.ts";
import { decodePng, encodePng, imagePreview, maxImageBytes, type Raster } from "./ImagePng.ts";

const openAIModel = "gpt-image-2.5-flare-2026-09-08";
const maxEncodedBytes = 4 * Math.ceil(maxImageBytes / 3);
const maxResponseBytes = maxEncodedBytes + 64 * 1024;
const composition = {
  thumbnail: "Create a 16:9 game thumbnail with a readable silhouette and a clear focal point.",
  icon: "Create a square game icon with one bold, legible subject and room around the edges.",
  image: "Create a square standalone game illustration.",
} as const;

function imageKind(kind: Input["kind"]) {
  if (kind === "image" || kind === "icon" || kind === "thumbnail") return kind;
  throw problem("Choose image, icon or thumbnail for image generation.");
}

function checkCancelled(signal: AbortSignal | undefined) {
  if (signal?.aborted) throw problem("Image generation was cancelled.");
}

function output(input: Input, model: string, bytes: Buffer, raster: Raster): Output {
  if (bytes.length > maxImageBytes) throw problem("The generated image exceeds 32 MiB.");
  const label = input.prompt
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
  const name = Array.from(label).slice(0, 40).join("").trimEnd().replace(/\.+$/u, "").trimEnd();
  return {
    bytes,
    mime: "image/png",
    model,
    name: name || input.kind,
    preview: imagePreview(raster),
  };
}

function referenceImage(reference: NonNullable<Input["reference"]>) {
  const raster = reference.mime === "image/png" ? decodePng(reference.bytes) : undefined;
  if (!raster) throw problem("Choose a valid PNG image as the reference.");
  return raster;
}

export async function localImage(input: Input, signal?: AbortSignal): Promise<Output> {
  imageKind(input.kind);
  checkCancelled(signal);
  await setImmediate();
  checkCancelled(signal);
  const reference = input.reference ? referenceImage(input.reference) : undefined;
  const raster = drawImage(input, reference);
  await setImmediate();
  checkCancelled(signal);
  return output(input, "hephaistos-procedural-image-v1", encodePng(raster), raster);
}

async function readEncodedImage(response: Response) {
  if (!response.body) return undefined;
  const parts: Uint8Array[] = [];
  let length = 0;
  for await (const part of response.body) {
    length += part.length;
    if (length > maxResponseBytes) return undefined;
    parts.push(part);
  }
  const body: unknown = JSON.parse(Buffer.concat(parts, length).toString("utf8"));
  if (typeof body !== "object" || body === null || !("data" in body) || !Array.isArray(body.data))
    return undefined;
  const first: unknown = body.data[0];
  if (
    typeof first === "object" &&
    first !== null &&
    "b64_json" in first &&
    typeof first.b64_json === "string"
  ) {
    return first.b64_json;
  }
  return undefined;
}

export async function openAIImage(input: Input, signal?: AbortSignal): Promise<Output> {
  const kind = imageKind(input.kind);
  checkCancelled(signal);
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw problem("Set OPENAI_API_KEY to generate images with OpenAI.");
  const width = kind === "thumbnail" ? 1536 : 1024;
  const height = kind === "thumbnail" ? 864 : 1024;
  const fields = {
    model: openAIModel,
    prompt: `${composition[kind]}\n\n${input.prompt}`,
    n: 1,
    size: `${width}x${height}`,
    quality: "medium",
    output_format: "png",
  };
  const reference = input.reference;
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  let body: string | FormData;
  if (reference) {
    referenceImage(reference);
    body = new FormData();
    for (const [field, value] of Object.entries(fields)) body.set(field, String(value));
    body.append(
      "image[]",
      new Blob([Uint8Array.from(reference.bytes)], { type: "image/png" }),
      "reference.png",
    );
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(fields);
  }
  const deadline = AbortSignal.timeout(180_000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const endpoint = reference ? "edits" : "generations";
  let response: Response;
  try {
    response = await fetch(`https://api.openai.com/v1/images/${endpoint}`, {
      method: "POST",
      headers,
      body,
      signal: requestSignal,
      redirect: "error",
    });
  } catch {
    checkCancelled(signal);
    if (deadline.aborted) throw problem("OpenAI image generation timed out.");
    throw problem("Could not reach OpenAI image generation.");
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 403)
      throw problem("OpenAI rejected the API key or model access.");
    if (response.status === 429) throw problem("OpenAI reached its image API rate or quota limit.");
    throw problem(`OpenAI image generation failed (HTTP ${response.status}).`);
  }
  let encoded: string | undefined;
  try {
    encoded = await readEncodedImage(response);
  } catch {
    checkCancelled(signal);
    if (deadline.aborted) throw problem("OpenAI image generation timed out.");
  }
  checkCancelled(signal);
  if (!encoded || encoded.length > maxEncodedBytes)
    throw problem("OpenAI did not return valid PNG image data within 32 MiB.");
  const bytes = Buffer.from(encoded, "base64");
  const raster = decodePng(bytes);
  if (!raster || raster.width !== width || raster.height !== height)
    throw problem("OpenAI did not return a PNG at the requested size.");
  return output(input, openAIModel, bytes, raster);
}
