import { afterEach, expect, it, vi } from "vitest";

import { elevenLabsAudio } from "./Audio.ts";
import type { Input } from "./Generate.ts";

const sound: Input = { kind: "sound", seed: 145, prompt: "A heavy gate impact" };
const music: Input = { kind: "music", seed: 257, prompt: "Bright retro chiptune" };
const key = "test-elevenlabs-key";

afterEach(() => {
  vi.restoreAllMocks();
});

it("honors pre-cancellation before contacting ElevenLabs", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  const signal = AbortSignal.abort();
  await expect(elevenLabsAudio(key, music, signal)).rejects.toThrow(
    "Audio generation was cancelled.",
  );
  expect(request).not.toHaveBeenCalled();
});

it("requires an opted-in ElevenLabs key and rejects references before making a request", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  await expect(elevenLabsAudio("", sound)).rejects.toThrow("Add an ElevenLabs API key");
  await expect(
    elevenLabsAudio(key, {
      ...sound,
      reference: { ...sound, mime: "audio/mpeg", bytes: Buffer.alloc(0) },
    }),
  ).rejects.toThrow("ElevenLabs sound and music generation use a text prompt.");
  expect(request).not.toHaveBeenCalled();
});

it("sends the documented sound and music requests and returns MP3 audio", async () => {
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xfffb9000);
  const bytes = Buffer.concat([frame, frame]);
  const response = () =>
    new Response(new Uint8Array(bytes), { headers: { "content-type": "audio/mpeg" } });
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response());
  const loopSound = { ...sound, prompt: "Seamless rain loop" };
  const generatedSound = await elevenLabsAudio(key, loopSound);
  const generatedMusic = await elevenLabsAudio(key, music);
  expect(generatedSound).toEqual({
    name: loopSound.prompt,
    bytes,
    mime: "audio/mpeg",
    preview: "",
    model: "eleven_text_to_sound_v3",
  });
  expect(generatedMusic).toEqual({
    name: music.prompt,
    bytes,
    mime: "audio/mpeg",
    preview: "",
    model: "music_v1",
  });
  expect(request).toHaveBeenCalledTimes(2);
  for (const [, options] of request.mock.calls) {
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { "xi-api-key": key, "content-type": "application/json" },
      signal: expect.any(AbortSignal),
    });
  }
  expect(request.mock.calls[0]?.[0]).toBe(
    "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128",
  );
  const soundBody = request.mock.calls[0]?.[1]?.body;
  expect.assert(typeof soundBody === "string");
  expect(JSON.parse(soundBody)).toEqual({
    model_id: "eleven_text_to_sound_v3",
    text: loopSound.prompt,
    loop: true,
  });
  expect(request.mock.calls[1]?.[0]).toBe(
    "https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128",
  );
  const musicBody = request.mock.calls[1]?.[1]?.body;
  expect.assert(typeof musicBody === "string");
  expect(JSON.parse(musicBody)).toEqual({
    model_id: "music_v1",
    prompt: expect.stringContaining(music.prompt),
    music_length_ms: 12_000,
    force_instrumental: true,
  });
});

it("sanitizes ElevenLabs request failures and rejects invalid MP3 data", async () => {
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new Error(key))
    .mockResolvedValueOnce(new Response(key, { status: 403 }))
    .mockResolvedValueOnce(new Response("ID3", { headers: { "content-type": "audio/mpeg" } }));
  await expect(elevenLabsAudio(key, sound)).rejects.toMatchObject({
    reason: "Could not retrieve audio from ElevenLabs.",
  });
  await expect(elevenLabsAudio(key, sound)).rejects.toMatchObject({
    reason: "ElevenLabs audio generation failed (HTTP 403).",
  });
  await expect(elevenLabsAudio(key, sound)).rejects.toThrow("did not return a valid MP3");
  expect(request).toHaveBeenCalledTimes(3);
});

it("cancels the ElevenLabs stream when it exceeds the upload limit", async () => {
  const chunk = new Uint8Array(1024 * 1024);
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    pull: (controller) => controller.enqueue(chunk),
    cancel,
  });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(stream, { headers: { "content-type": "audio/mpeg" } }),
  );
  await expect(elevenLabsAudio(key, sound)).rejects.toThrow("within 32 MiB");
  expect(cancel).toHaveBeenCalledOnce();
});
