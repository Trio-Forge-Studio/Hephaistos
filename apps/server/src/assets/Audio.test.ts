import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it, onTestFinished, vi } from "vitest";

import { elevenLabsAudio, localAudio } from "./Audio.ts";
import type { Input } from "./Generate.ts";

const sound: Input = { kind: "sound", seed: 145, prompt: "A heavy gate impact" };
const music: Input = { kind: "music", seed: 257, prompt: "Bright retro chiptune" };
const key = "test-elevenlabs-key";
const tools = (() => {
  try {
    return /^ffmpeg version 9\.0\.1(?=[\s-])/.test(
      execFileSync("ffmpeg", ["-version"], { encoding: "utf8", windowsHide: true }),
    );
  } catch {
    return false;
  }
})();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function temporaryDirectory() {
  const folder = await mkdtemp(join(tmpdir(), "audio sample & test "));
  onTestFinished(() => rm(folder, { force: true, recursive: true, maxRetries: 3 }));
  return folder;
}

async function decode(bytes: Buffer) {
  const folder = await temporaryDirectory();
  await writeFile(join(folder, "sample.mp3"), bytes);
  return execFileSync(
    "ffmpeg",
    ["-nostdin", "-v", "error", "-xerror", "-i", "sample.mp3", "-f", "s16le", "-"],
    { cwd: folder, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
  );
}

function peak(pcm: Buffer) {
  let max = 0;
  for (let offset = 0; offset < pcm.length; offset += 2) {
    max = Math.max(max, Math.abs(pcm.readInt16LE(offset)));
  }
  return max;
}

it.skipIf(!tools)(
  "encodes a deterministic prompt-based sound and renders a small waveform",
  async () => {
    const audio = await localAudio(sound);
    expect(audio).toMatchObject({ name: "Impact", model: "local-audio-v1", mime: "audio/mpeg" });
    expect(audio.preview).toMatch(/^data:image\/png;base64,/);
    expect(audio.preview.length).toBeLessThan(80 * 1024);
    const png = Buffer.from(audio.preview.slice("data:image/png;base64,".length), "base64");
    expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");

    const pcm = await decode(audio.bytes);
    expect(pcm.length / 2).toBe(34_398);
    expect(peak(pcm)).toBeGreaterThan(20_000);
    expect(peak(pcm.subarray(-400))).toBeLessThan(400);

    expect((await localAudio(sound)).bytes.equals(audio.bytes)).toBe(true);
    expect((await localAudio({ ...sound, seed: 146 })).bytes.equals(audio.bytes)).toBe(false);
  },
  15_000,
);

it.skipIf(!tools)(
  "decodes a full four-bar loop with a continuous seam",
  async () => {
    const audio = await localAudio(music);
    expect(audio.name).toBe("Chiptune Loop");
    const pcm = await decode(audio.bytes);
    expect(pcm.length / 2).toBe(16 * Math.round((60 * 44_100) / 132));
    expect(peak(pcm.subarray(0, 800))).toBeGreaterThan(800);
    expect(peak(pcm.subarray(-800))).toBeGreaterThan(800);
    const seam = Math.abs(pcm.readInt16LE(0) - pcm.readInt16LE(pcm.length - 2));
    expect(seam).toBeLessThan(500);
  },
  15_000,
);

it.skipIf(!tools)(
  "uses an audio reference's preset when the prompt leaves it open",
  async () => {
    const original = { ...sound, prompt: "Footsteps on loose gravel" };
    const reference = {
      ...(await localAudio(original)),
      seed: original.seed,
      prompt: original.prompt,
    };
    const variation = await localAudio({ ...sound, prompt: "A gentler variation", reference });
    expect(variation.name).toBe("Footsteps");
    expect(variation.bytes.equals(reference.bytes)).toBe(false);
    expect((await localAudio({ ...sound, reference })).name).toBe("Impact");
  },
  15_000,
);

it("reports the pinned encoder when FFmpeg is unavailable", async () => {
  vi.stubEnv("PATH", await temporaryDirectory());
  await expect(localAudio(sound)).rejects.toThrow("Install FFmpeg 9.0.1 on PATH");
});

it("rejects other kinds and non-audio references", async () => {
  await expect(localAudio({ ...sound, kind: "image" })).rejects.toThrow("Choose sound or music");
  await expect(
    localAudio({ ...sound, reference: { ...sound, mime: "image/png", bytes: Buffer.alloc(0) } }),
  ).rejects.toThrow("needs a sound or music reference");
});

it("honors pre-cancellation before working or contacting ElevenLabs", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  const signal = AbortSignal.abort();
  await expect(localAudio(sound, signal)).rejects.toThrow("Audio generation was cancelled.");
  await expect(elevenLabsAudio(music, signal)).rejects.toThrow("Audio generation was cancelled.");
  expect(request).not.toHaveBeenCalled();
});

it("requires an opted-in ElevenLabs key and rejects references before making a request", async () => {
  vi.stubEnv("ELEVENLABS_API_KEY", " ");
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  await expect(elevenLabsAudio(sound)).rejects.toThrow("Set ELEVENLABS_API_KEY");
  vi.stubEnv("ELEVENLABS_API_KEY", key);
  await expect(
    elevenLabsAudio({
      ...sound,
      reference: { ...sound, mime: "audio/mpeg", bytes: Buffer.alloc(0) },
    }),
  ).rejects.toThrow("ElevenLabs sound and music generation use a text prompt.");
  expect(request).not.toHaveBeenCalled();
});

it.skipIf(!tools)(
  "sends the documented sound and music requests and returns MP3 audio",
  async () => {
    const bytes = (await localAudio(sound)).bytes;
    const response = () =>
      new Response(new Uint8Array(bytes), { headers: { "content-type": "audio/mpeg" } });
    vi.stubEnv("ELEVENLABS_API_KEY", ` ${key} `);
    const request = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response());
    const loopSound = { ...sound, prompt: "Seamless rain loop" };
    const generatedSound = await elevenLabsAudio(loopSound);
    const generatedMusic = await elevenLabsAudio(music);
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
  },
  15_000,
);

it("sanitizes ElevenLabs request failures and rejects invalid MP3 data", async () => {
  vi.stubEnv("ELEVENLABS_API_KEY", key);
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new Error(key))
    .mockResolvedValueOnce(new Response(key, { status: 403 }))
    .mockResolvedValueOnce(new Response("ID3", { headers: { "content-type": "audio/mpeg" } }));
  await expect(elevenLabsAudio(sound)).rejects.toMatchObject({
    reason: "Could not retrieve audio from ElevenLabs.",
  });
  await expect(elevenLabsAudio(sound)).rejects.toMatchObject({
    reason: "ElevenLabs audio generation failed (HTTP 403).",
  });
  await expect(elevenLabsAudio(sound)).rejects.toThrow("did not return a valid MP3");
  expect(request).toHaveBeenCalledTimes(3);
});

it("cancels the ElevenLabs stream when it exceeds the upload limit", async () => {
  vi.stubEnv("ELEVENLABS_API_KEY", key);
  const chunk = new Uint8Array(1024 * 1024);
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    pull: (controller) => controller.enqueue(chunk),
    cancel,
  });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(stream, { headers: { "content-type": "audio/mpeg" } }),
  );
  await expect(elevenLabsAudio(sound)).rejects.toThrow("within 32 MiB");
  expect(cancel).toHaveBeenCalledOnce();
});
