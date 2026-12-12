import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";

import { encodePng } from "../studio/Screenshot.ts";
import { encodeFilm } from "./Film.ts";

function available(tool: string) {
  try {
    return execFileSync(tool, ["-version"], {
      windowsHide: true,
      encoding: "utf8",
      stdio: "pipe",
    }).startsWith(tool + " version 9.0.1");
  } catch {
    return false;
  }
}
const tools = available("ffmpeg") && available("ffprobe");

async function frame(atMs: number, color: number, width = 33) {
  const rgba = Buffer.alloc(width * 31 * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.writeUInt32BE(color, i);
  const png = await encodePng({ width, height: 31, rgba: rgba.toString("base64") });
  expect.assert(png);
  return { atMs, data: png.data };
}

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "Play take & test "));
  onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const round = randomUUID();
  const folder = join(home, "playtests", round);
  const file = join(folder, "take.mp4");
  const frames = await Promise.all([
    frame(0, 0xff0000ff),
    frame(100, 0x00ff00ff),
    frame(700, 0x0000ffff),
  ]);
  return { home, round, folder, file, frames };
}

it.runIf(tools)(
  "preserves uneven capture timing, pads odd dimensions and decodes after frame cleanup",
  { timeout: 30000 },
  async () => {
    const { home, round, folder, file, frames } = await fixture();
    const result = await encodeFilm(home, round, frames, 1000);
    expect(await readdir(folder)).toEqual(["take.mp4"]);
    const bytes = await readFile(file);
    expect(result).toEqual({
      width: 34,
      height: 32,
      frames: 3,
      durationMs: 1000,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    const pixels = execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-i",
        file,
        "-vf",
        "crop=2:2:0:0",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      { windowsHide: true },
    );
    expect(pixels.length).toBe(25 * 12);
    for (const [index, color] of [
      [0, 0],
      [4, 1],
      [16, 1],
      [20, 2],
      [24, 2],
    ] as const) {
      expect(pixels[index * 12 + color]).toBeGreaterThan(220);
    }
  },
);

it.runIf(tools)(
  "never overwrites another take or retains intermediate frames",
  { timeout: 30000 },
  async () => {
    const { home, round, folder, file, frames } = await fixture();
    await mkdir(folder, { recursive: true });
    await writeFile(file, "keep");
    await expect(encodeFilm(home, round, frames, 1000)).rejects.toThrow("Could not encode");
    expect(await readFile(file, "utf8")).toBe("keep");
    const bad = await frame(710, 0xffffffff, 20);
    await expect(encodeFilm(home, round, [...frames, bad], 1000)).rejects.toThrow(
      "Invalid Play frames",
    );
    const invalid = { ...bad, data: "fake" };
    await expect(encodeFilm(home, round, [...frames, invalid], 1000)).rejects.toThrow(
      "Invalid Play frames",
    );
    const repeated = { ...frames[0], atMs: 700 };
    await expect(encodeFilm(home, round, [...frames, repeated], 1000)).rejects.toThrow(
      "Invalid Play frames",
    );
    expect(await readdir(folder)).toEqual(["take.mp4"]);
  },
);

it("rejects unsafe round names, excess frames and invalid durations before staging", async () => {
  const { home, round, frames } = await fixture();
  await expect(encodeFilm(home, "../other", frames, 1000)).rejects.toThrow("Invalid Play frames");
  await expect(encodeFilm(home, round, frames.slice(0, 1), 1000)).rejects.toThrow(
    "Invalid Play frames",
  );
  await expect(
    encodeFilm(
      home,
      round,
      Array.from({ length: 181 }, () => frames[0]),
      30000,
    ),
  ).rejects.toThrow("Invalid Play frames");
  await Promise.all(
    [-1, 0, 30001, NaN].map((duration) =>
      expect(encodeFilm(home, round, frames, duration)).rejects.toThrow("Invalid Play frames"),
    ),
  );
  expect(await readdir(home)).toEqual([]);
});

it("reports the pinned tools when the encoder is unavailable", async () => {
  const { home, round, folder, frames } = await fixture();
  vi.stubEnv("PATH", home);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  await expect(encodeFilm(home, round, frames, 1000)).rejects.toThrow("FFmpeg and ffprobe 9.0.1");
  expect(await readdir(folder)).toEqual([]);
});
