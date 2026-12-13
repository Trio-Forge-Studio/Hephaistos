import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
import type { GameMap } from "@hephaistos/contracts";

const maxEntries = 4_096;
const maxDepth = 24;
const maxFileBytes = 256 * 1024;
const maxTotalBytes = 8 * 1024 * 1024;
const maxTags = 512;

const extensions = new Set([".ts", ".tsx", ".lua", ".luau"]);
const id = "([a-z][a-z0-9]*(?:-[a-z0-9]+)*)";
const systemTag = new RegExp(`^@game-system\\s+${id}(?:\\s+(.+))?$`);
const dependencyTag = new RegExp(`^@game-depends\\s+${id}\\s*->\\s*${id}$`);

type Source = GameMap["systems"][number]["sources"][number];
type Tag = { source: Source } & ({ id: string; name: string } | { from: string; to: string });

function* tags(text: string, path: string, extension: string): Generator<Tag> {
  const marker = extension === ".lua" || extension === ".luau" ? "--" : "//";
  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!line.startsWith(marker)) break;
    const comment = line.slice(marker.length).trim();
    if (marker === "--" && /^\[=*\[/.test(comment)) break;
    if (!comment.startsWith("@game-") || comment.length > 240) continue;
    const source = { path, line: index + 1 };
    const system = comment.match(systemTag);
    if (system?.[1] && system[1].length <= 64) {
      yield { id: system[1], name: system[2] ?? system[1], source };
      continue;
    }
    const dependency = comment.match(dependencyTag);
    if (
      dependency?.[1] &&
      dependency[2] &&
      dependency[1].length <= 64 &&
      dependency[2].length <= 64
    )
      yield { from: dependency[1], to: dependency[2], source };
  }
}

async function sourceFile(path: string, limit: number) {
  const entry = await lstat(path, { bigint: true });
  if (!entry.isFile() || relative(path, await realpath(path)) !== "") return { text: "", bytes: 0 };
  if (entry.size > limit) return undefined;
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const opened = await file.stat({ bigint: true });
    if (!opened.isFile() || opened.dev !== entry.dev || opened.ino !== entry.ino) return undefined;
    if (opened.size > limit) return undefined;
    const stream = file.createReadStream({ start: 0, end: Number(opened.size), autoClose: false });
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      if (!Buffer.isBuffer(chunk)) return undefined;
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    return {
      text: buffer.toString("utf8"),
      bytes: buffer.length,
      changed: buffer.length !== Number(opened.size),
    };
  } finally {
    await file.close();
  }
}

async function scan(folder: string) {
  const root = resolve(folder, "src");
  const found: Tag[] = [];
  let entries = 0;
  let incomplete = false;

  async function* paths(
    path: string,
    depth: number,
  ): AsyncGenerator<{ path: string; extension: string }> {
    try {
      const absolute = join(root, path);
      if (!(await lstat(absolute)).isDirectory() || relative(absolute, await realpath(absolute)))
        return;
      const dir = await opendir(absolute);
      for await (const entry of dir) {
        if (++entries > maxEntries) {
          incomplete = true;
          return;
        }
        if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const next = path ? `${path}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (depth < maxDepth) yield* paths(next, depth + 1);
          else incomplete = true;
          if (entries > maxEntries) return;
          continue;
        }
        const extension = extname(entry.name).toLowerCase();
        if (entry.isFile() && extensions.has(extension)) yield { path: next, extension };
      }
    } catch (error) {
      if (path || !(error instanceof Error && "code" in error && error.code === "ENOENT"))
        incomplete = true;
    }
  }

  let bytes = 0;
  scan: for await (const { path, extension } of paths("", 0)) {
    const source = await sourceFile(
      join(root, path),
      Math.min(maxFileBytes, maxTotalBytes - bytes),
    ).catch(() => undefined);
    if (source) bytes += source.bytes;
    if (!source || source.changed) {
      incomplete = true;
      continue;
    }
    for (const tag of tags(source.text, `src/${path}`, extension)) {
      if (found.length === maxTags) {
        incomplete = true;
        break scan;
      }
      found.push(tag);
    }
  }
  found.sort(
    (a, b) => a.source.path.localeCompare(b.source.path, "en") || a.source.line - b.source.line,
  );
  return { found, incomplete };
}

export async function readGameMap(folder: string): Promise<GameMap> {
  const { found, incomplete } = await scan(folder);
  const systems = new Map<string, { id: string; name: string; sources: Source[] }>();
  const dependencies = new Map<string, { from: string; to: string; sources: Source[] }>();
  for (const { source, ...tag } of found) {
    if ("id" in tag) {
      const previous = systems.get(tag.id);
      if (previous) previous.sources.push(source);
      else systems.set(tag.id, { ...tag, sources: [source] });
    } else {
      const key = `${tag.from}->${tag.to}`;
      const previous = dependencies.get(key);
      if (previous) previous.sources.push(source);
      else dependencies.set(key, { ...tag, sources: [source] });
    }
  }
  return { systems: [...systems.values()], dependencies: [...dependencies.values()], incomplete };
}
