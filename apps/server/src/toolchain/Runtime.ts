import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync } from "node:fs";
import { lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ReadableStream } from "node:stream/web";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import * as Schema from "effect/Schema";

const relativePath = Schema.String.check(Schema.isPattern(/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/));
const File = Schema.Struct({
  path: relativePath,
  size: Schema.Int.check(Schema.isGreaterThan(0)),
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export const Archive = Schema.Struct({
  url: Schema.String.check(Schema.isPattern(/^https:\/\//)),
  sha512: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{86}==$/)),
  root: Schema.Union([Schema.Literal("."), relativePath]),
  files: Schema.NonEmptyArray(File),
});
export type Archive = typeof Archive.Type;

export class RuntimeError extends Schema.TaggedError<RuntimeError>()("RuntimeError", {
  message: Schema.String,
}) {}

const extract = promisify(execFile);
const toolNames = {
  claude: "Claude Code",
  codex: "Codex",
  speech: "dictation",
  rur: "story previews",
};
type Tool = keyof typeof toolNames;
const cacheKey = (archive: Archive) =>
  Buffer.from(archive.sha512, "base64").toString("hex").slice(0, 32);

async function download(archive: Archive, file: string, signal: AbortSignal) {
  const response = await fetch(archive.url, { signal });
  if (!response.ok || !(response.body instanceof ReadableStream)) {
    await response.body?.cancel();
    throw new RuntimeError({ message: "Download failed (HTTP " + response.status + ")." });
  }
  const hash = createHash("sha512");
  const source = Readable.fromWeb(response.body);
  // The largest pinned package is 159 MiB. Bound the download even without Content-Length.
  let received = 0;
  source.on("data", (chunk: Uint8Array) => {
    received += chunk.length;
    if (received > 256 * 1024 * 1024)
      source.destroy(new RuntimeError({ message: "Download too large." }));
    hash.update(chunk);
  });
  await pipeline(source, createWriteStream(file, { flags: "wx" }), { signal });
  if (hash.digest("base64") !== archive.sha512)
    throw new RuntimeError({ message: "Download checksum mismatch." });
}

async function move(source: string, destination: string, attempt = 0): Promise<void> {
  // On Windows a scanner can hold a newly extracted executable briefly.
  try {
    await rename(source, destination);
  } catch (error) {
    if (
      attempt === 5 ||
      !(error instanceof Error) ||
      !("code" in error) ||
      (error.code !== "EPERM" && error.code !== "EACCES")
    )
      throw error;
    await delay(100 * (attempt + 1));
    return move(source, destination, attempt + 1);
  }
}

export function runtimePackage(home: string, id: Tool, archive: Archive, local?: string) {
  const parent = join(home, "toolchain", id);
  const key = cacheKey(archive);
  const destination = join(parent, key);
  const stage = join(parent, ".install");
  const checked = new Map<string, string>();
  const webOnly = id === "rur" && process.platform === "linux";
  const files = archive.files.filter((file) => !webOnly || file.path.startsWith("native/web/"));

  // Hash a file again after a restart or if it changed, not on every account refresh.
  async function matches(path: string, file: typeof File.Type, signal: AbortSignal) {
    signal.throwIfAborted();
    try {
      const info = await lstat(path, { bigint: true });
      if (!info.isFile() || info.size !== BigInt(file.size)) return false;
      const stamp = [info.ino, info.ctimeNs, info.mtimeNs].join("/");
      if (checked.get(path) === stamp) return true;
      const hash = createHash("sha256");
      await pipeline(createReadStream(path), hash, { signal });
      if (hash.digest("hex") !== file.sha256) return false;
      checked.set(path, stamp);
      return true;
    } catch {
      signal.throwIfAborted();
      return false;
    }
  }

  async function valid(directory: string, signal: AbortSignal) {
    if (!existsSync(directory)) return false;
    const results = await Promise.all(
      files.map((file) => matches(join(directory, file.path), file, signal)),
    );
    return results.length > 0 && results.every(Boolean);
  }

  async function find(signal: AbortSignal) {
    if (await valid(destination, signal)) return destination;
    return local && (await valid(local, signal)) ? local : undefined;
  }

  async function install(signal: AbortSignal) {
    // One desktop owns the profile. A crash can leave an incomplete transfer here.
    await rm(stage, { recursive: true, force: true, maxRetries: 3 });
    await mkdir(stage, { recursive: true });
    try {
      const file = join(stage, "archive.tgz");
      await download(archive, file, signal);
      const unpacked = join(stage, "unpacked");
      await mkdir(unpacked);
      const tar =
        process.platform === "win32"
          ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
          : "tar";
      await extract(tar, ["-xzf", file, "-C", unpacked, ...(webOnly ? ["./native/web"] : [])], {
        windowsHide: true,
        signal,
      });
      const folder = join(unpacked, archive.root);
      if (!(await valid(folder, signal)))
        throw new RuntimeError({ message: "The extracted files do not match this build." });
      signal.throwIfAborted();
      if (existsSync(destination)) await move(destination, join(stage, "replaced"));
      await move(folder, destination);
      // Only remove older copies of this tool after success.
      const previous = (await readdir(parent)).filter(
        (name) => name !== key && /^[0-9a-f]{32}$/.test(name),
      );
      await Promise.all(
        previous.map((name) =>
          rm(join(parent, name), { force: true, recursive: true }).catch(() => {}),
        ),
      );
      return destination;
    } finally {
      await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }

  function start() {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]);
    const result = find(signal)
      .then((installed) => installed ?? install(signal))
      .catch((cause: unknown) => {
        const detail = cause instanceof RuntimeError ? " " + cause.message : "";
        throw new RuntimeError({
          message:
            "Could not install " +
            toolNames[id] +
            "." +
            detail +
            " Check your connection and free space, then retry.",
        });
      })
      .finally(() => {
        pending = undefined;
      });
    return { controller, result, users: 0 };
  }

  // Several thumbnails or turns can request the same tool. Cancel only when the last user leaves.
  let pending: ReturnType<typeof start> | undefined;
  async function ensure(signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    if (pending?.controller.signal.aborted) {
      await pending.result.catch(() => {});
      return ensure(signal);
    }
    const job = (pending ??= start());
    job.users++;
    const cancelled = Promise.withResolvers<never>();
    const cancel = () => cancelled.reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      return await Promise.race([job.result, cancelled.promise]);
    } finally {
      signal.removeEventListener("abort", cancel);
      if (--job.users === 0 && signal.aborted) job.controller.abort();
    }
  }
  return { find, ensure };
}

export const WindowsPackages = Schema.Struct({ claude: Archive, codex: Archive, speech: Archive });

const manifest = join(
  typeof __dirname === "string" ? __dirname : import.meta.dirname,
  "windows.json",
);
export const windowsPackages =
  process.platform === "win32" && existsSync(manifest)
    ? Schema.decodeSync(Schema.fromJsonString(WindowsPackages))(readFileSync(manifest, "utf8"))
    : undefined;
