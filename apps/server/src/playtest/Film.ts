import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { link, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import * as Schema from "effect/Schema";

const execute = promisify(execFile);
const toolVersion = "9.0.1";
const fps = 25;
const tickMs = 1000 / fps;
const isRound = Schema.is(Schema.String.check(Schema.isUUID()));
const probe = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      streams: Schema.Tuple([
        Schema.Struct({
          codec_name: Schema.Literal("h264"),
          pix_fmt: Schema.Literal("yuv420p"),
          width: Schema.Int,
          height: Schema.Int,
          duration: Schema.String,
          nb_read_frames: Schema.String,
        }),
      ]),
    }),
  ),
);

class FilmError extends Schema.TaggedError<FilmError>()("FilmError", {
  message: Schema.String,
}) {}
const invalid = () =>
  new FilmError({
    message:
      "Invalid Play frames. Keep one viewport size and record at least two frames within 30 seconds.",
  });

interface Frame {
  readonly data: string;
  readonly atMs: number;
}

async function checkTool(tool: "ffmpeg" | "ffprobe", cwd: string) {
  const result = await execute(tool, ["-version"], { cwd, windowsHide: true, timeout: 5000 }).catch(
    () => undefined,
  );
  if (result?.stdout.split(/[\s-]/)[2] !== toolVersion)
    throw new FilmError({
      message: `Install FFmpeg and ffprobe ${toolVersion} on PATH to record Play films.`,
    });
}

async function stage(cwd: string, frames: readonly Frame[], durationMs: number, ticks: number) {
  let width = 0;
  let height = 0;
  let total = 0;
  let start = 0;
  const manifest = ["ffconcat version 1.0"];
  await Array.fromAsync(frames.entries(), async ([i, frame]) => {
    const { atMs, data } = frame;
    total += data.length;
    if (
      !Number.isFinite(atMs) ||
      atMs < 0 ||
      atMs > durationMs ||
      (i > 0 && atMs <= frames[i - 1]!.atMs) ||
      data.length > 24 * 1024 * 1024 ||
      total > 384 * 1024 * 1024
    )
      throw invalid();
    const png = Buffer.from(data, "base64");
    if (
      png.length < 45 ||
      png.toString("hex", 0, 16) !== "89504e470d0a1a0a0000000d49484452" ||
      png.toString("base64") !== data
    )
      throw invalid();
    const w = png.readUInt32BE(16);
    const h = png.readUInt32BE(20);
    if (
      !w ||
      !h ||
      w > 4096 ||
      h > 4096 ||
      w * h > 4 * 1024 * 1024 ||
      (i > 0 && (w !== width || h !== height))
    )
      throw invalid();
    width = w;
    height = h;
    const filename = i + ".png";
    await writeFile(join(cwd, filename), png, { flag: "wx", mode: 0o600 });
    const next = frames[i + 1];
    const end = next
      ? Math.min(
          ticks - (frames.length - i - 1),
          Math.max(start + 1, Math.round(next.atMs / tickMs)),
        )
      : ticks;
    manifest.push("file " + filename, "duration " + (end - start) / fps);
    start = end;
  });
  manifest.push("file " + (frames.length - 1) + ".png");
  await writeFile(join(cwd, "frames.ffconcat"), manifest.join("\n") + "\n", { flag: "wx" });
  return { width: width + (width % 2), height: height + (height % 2) };
}

async function render(cwd: string, ticks: number, width: number, height: number) {
  const options = { cwd, windowsHide: true, timeout: 120_000 };
  await execute(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-xerror",
      "-n",
      "-f",
      "concat",
      "-safe",
      "1",
      "-protocol_whitelist",
      "file",
      "-i",
      "frames.ffconcat",
      "-an",
      "-vf",
      `fps=${fps},pad=${width}:${height}`,
      "-frames:v",
      String(ticks),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-threads",
      "2",
      "-preset",
      "veryfast",
      "-crf",
      "18",
      "-movflags",
      "+faststart",
      "take.mp4",
    ],
    options,
  );
  const { stdout, stderr } = await execute(
    "ffprobe",
    [
      "-v",
      "error",
      "-threads",
      "2",
      "-count_frames",
      "-show_entries",
      "stream=codec_name,pix_fmt,width,height,nb_read_frames,duration",
      "-of",
      "json",
      "take.mp4",
    ],
    options,
  );
  const [video] = probe(stdout).streams;
  const durationMs = Math.round(Number(video.duration) * 1000);
  if (
    stderr.trim() ||
    video.width !== width ||
    video.height !== height ||
    Number(video.nb_read_frames) !== ticks ||
    durationMs !== ticks * tickMs
  )
    throw invalid();
  return durationMs;
}

async function directory(path: string) {
  await mkdir(path, { recursive: true });
  if (!(await lstat(path)).isDirectory()) throw invalid();
}

export async function encodeFilm(
  home: string,
  round: string,
  frames: readonly Frame[],
  durationMs: number,
) {
  const ticks = Math.round(durationMs / tickMs);
  if (
    !isRound(round) ||
    !Number.isFinite(durationMs) ||
    durationMs > 30_000 ||
    frames.length < 2 ||
    frames.length > 180 ||
    ticks < frames.length
  )
    throw invalid();
  const root = join(home, "playtests");
  const folder = join(root, round);
  try {
    await directory(root);
    await directory(folder);
    const cwd = await mkdtemp(join(folder, ".encode-"));
    try {
      await checkTool("ffmpeg", cwd);
      await checkTool("ffprobe", cwd);
      const { width, height } = await stage(cwd, frames, durationMs, ticks);
      const duration = await render(cwd, ticks, width, height);
      const path = join(cwd, "take.mp4");
      const sha256 = createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
      await link(path, join(folder, "take.mp4"));
      return { durationMs: duration, frames: frames.length, width, height, sha256 };
    } finally {
      await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
    }
  } catch (cause) {
    if (cause instanceof FilmError) throw cause;
    throw new FilmError({
      message: "Could not encode and verify the Play film. Check disk space and H.264 support.",
    });
  }
}
