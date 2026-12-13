import { problem } from "../threads/Conversation.ts";
import type { Input, Output } from "./Generate.ts";

const sampleRate = 44_100;
const maxBytes = 32 * 1024 * 1024;
const mime = "audio/mpeg";

function audioKind(input: Input) {
  if (input.kind !== "sound" && input.kind !== "music") {
    throw problem("Choose sound or music to generate audio.");
  }
  return input.kind;
}

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw problem("Audio generation was cancelled.");
}

const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];

function mp3FrameLength(data: Buffer, offset: number) {
  if (offset + 4 > data.length) return 0;
  if (data.readUInt16BE(offset) >>> 1 !== 0x7ffd) return 0;
  const format = data.readUInt8(offset + 2);
  if ((format & 0x0c) !== 0) return 0;
  const bitrate = bitrates[format >> 4];
  return bitrate ? Math.floor((144_000 * bitrate) / sampleRate) + ((format >> 1) & 1) : 0;
}

function isMp3(data: Buffer) {
  let offset = 0;
  if (data.length >= 10 && data.toString("ascii", 0, 3) === "ID3") {
    offset = 10;
    let size = 0;
    for (const byte of data.subarray(6, 10)) {
      if (byte > 0x7f) return false;
      size = size * 128 + byte;
    }
    offset += size + (data[3] === 4 && data.readUInt8(5) & 0x10 ? 10 : 0);
  }
  const firstFrame = mp3FrameLength(data, offset);
  const next = offset + firstFrame;
  const secondFrame = mp3FrameLength(data, next);
  return firstFrame > 0 && secondFrame > 0 && next + secondFrame <= data.length;
}

async function readAudio(response: Response) {
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const audio =
    contentType === mime ||
    contentType === "audio/mp3" ||
    contentType === "application/octet-stream";
  if (
    !response.ok ||
    !response.body ||
    !audio ||
    Number(response.headers.get("content-length")) > maxBytes
  ) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) return undefined;
    if (chunk.byteLength > 0) chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function elevenLabsAudio(
  key: string,
  input: Input,
  signal?: AbortSignal,
): Promise<Output> {
  const kind = audioKind(input);
  checkCancelled(signal);
  if (input.reference) throw problem("ElevenLabs sound and music generation use a text prompt.");
  if (!key)
    throw problem(
      "Add an ElevenLabs API key in Settings → Connectors or override it in Settings → Projects.",
    );

  const model = kind === "music" ? "music_v1" : "eleven_text_to_sound_v3";
  const path = kind === "music" ? "music" : "sound-generation";
  const url = `https://api.elevenlabs.io/v1/${path}?output_format=mp3_44100_128`;
  const body =
    kind === "music"
      ? {
          model_id: model,
          prompt: `${input.prompt}\nCompose an instrumental game music loop that repeats smoothly.`,
          music_length_ms: 12_000,
          force_instrumental: true,
        }
      : {
          model_id: model,
          text: input.prompt,
          loop: /\b(loop|looping|seamless)\b/i.test(input.prompt),
        };
  const timeout = AbortSignal.timeout(120_000);
  const fetchSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  let bytes: Buffer | undefined;
  try {
    response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", "xi-api-key": key },
      body: JSON.stringify(body),
      signal: fetchSignal,
    });
    bytes = await readAudio(response);
  } catch {
    checkCancelled(signal);
    if (timeout.aborted) throw problem("ElevenLabs audio generation timed out.");
    throw problem("Could not retrieve audio from ElevenLabs.");
  }
  checkCancelled(signal);
  if (!response.ok) throw problem(`ElevenLabs audio generation failed (HTTP ${response.status}).`);
  if (!bytes || !isMp3(bytes))
    throw problem("ElevenLabs did not return a valid MP3 within 32 MiB.");

  const name = input.prompt.replace(/\s+/g, " ").slice(0, 80).trim();
  return { bytes, mime, preview: "", model, name };
}
