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
const idPattern = "([a-z][a-z0-9]*(?:-[a-z0-9]+)*)";
const featureTag = new RegExp(`^@game-feature\\s+${idPattern}\\s+(.+)$`);
const systemTag = new RegExp(`^@game-system\\s+${idPattern}(?:\\s+(.+))?$`);
const dependencyTag = new RegExp(`^@game-depends\\s+${idPattern}\\s*->\\s*${idPattern}$`);

type Feature = GameMap["features"][number];
type Link = GameMap["links"][number];
type Tag = Feature | Link | { id: string; label: string };

function* headerTags(text: string, extension: string): Generator<Tag> {
  const marker = extension === ".lua" || extension === ".luau" ? "--" : "//";
  let offset = 0;
  while (offset < text.length) {
    const newline = text.indexOf("\n", offset);
    const end = newline === -1 ? text.length : newline;
    const line = text.slice(offset, end).trim();
    offset = end + 1;
    if (!line) continue;
    if (!line.startsWith(marker)) break;
    const comment = line.slice(marker.length).trim();
    if (marker === "--" && /^\[=*\[/.test(comment)) break;
    if (!comment.startsWith("@game-") || comment.length > 240) continue;
    const feature = comment.match(featureTag);
    if (feature?.[1] && feature[1].length <= 64 && feature[2]) {
      const fields = feature[2].split("|").map((field) => field.trim());
      const [group, name, description] = fields;
      if (fields.length === 3 && group && name && description)
        yield { id: feature[1], group, name, description };
      continue;
    }
    const system = comment.match(systemTag);
    if (system?.[1] && system[1].length <= 64) {
      yield { id: system[1], label: system[2] ?? system[1] };
      continue;
    }
    const dependency = comment.match(dependencyTag);
    if (
      dependency?.[1] &&
      dependency[2] &&
      dependency[1].length <= 64 &&
      dependency[2].length <= 64
    )
      yield { from: dependency[1], to: dependency[2] };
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
    const expected = Number(opened.size);
    const buffer = Buffer.allocUnsafe(expected + 1);
    let bytes = 0;
    while (bytes < buffer.length) {
      // eslint-disable-next-line no-await-in-loop -- The previous read determines the next offset.
      const { bytesRead } = await file.read(buffer, bytes, buffer.length - bytes, bytes);
      if (bytesRead === 0) break;
      bytes += bytesRead;
    }
    return { text: buffer.toString("utf8", 0, bytes), bytes, changed: bytes !== expected };
  } finally {
    await file.close();
  }
}

async function scan(folder: string) {
  const root = resolve(folder, "src");
  const found: { path: string; tag: Tag }[] = [];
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
    for (const tag of headerTags(source.text, extension)) {
      if (found.length === maxTags) {
        incomplete = true;
        break scan;
      }
      found.push({ path, tag });
    }
  }
  found.sort((a, b) => a.path.localeCompare(b.path, "en"));
  return { tags: found.map(({ tag }) => tag), incomplete };
}

function legacyName(label: string) {
  if (/[\\/]|\.tsx?$|\.luau?$/i.test(label)) return "";
  const words = label
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/[-_\s]+/g, " ")
    .toLowerCase()
    .replace(
      /\b(?:controller|service|client|server|networking|network|manager|module|system|handler)\b/g,
      "",
    )
    .replace(/\b(?:hud|ui)\b/g, "display")
    .replace(/\s+/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function legacyGroup(name: string) {
  if (/\b(display|menu|screen|panel|button|interface)\b/i.test(name)) return "Interface";
  if (/\b(shop|coins?|currency|purchases?|trading|store|prices?)\b/i.test(name)) return "Economy";
  if (/\b(saves?|progress|levels?|xp|achievements?|inventory|quests?)\b/i.test(name))
    return "Progression";
  return "Gameplay";
}

export async function readGameMap(folder: string): Promise<GameMap> {
  const { tags, incomplete } = await scan(folder);
  const features = new Map<string, Feature>();
  const legacy = new Map<string, string>();
  const aliases = new Map<string, string>();
  const names = new Map<string, string>();
  const links = new Map<string, Link>();
  let unresolved = false;

  for (const tag of tags) {
    if ("label" in tag && !legacy.has(tag.id)) {
      const name = legacyName(tag.label) || legacyName(tag.id);
      if (name) legacy.set(tag.id, name);
    }
    if ("group" in tag && !features.has(tag.id)) features.set(tag.id, tag);
  }
  for (const { id, name } of features.values()) {
    names.set(legacyName(name), id);
    names.set(legacyName(id), id);
    const previous = legacy.get(id);
    if (previous) names.set(previous, id);
  }
  for (const [id, name] of legacy) {
    if (features.has(id)) continue;
    const target = names.get(name);
    if (target) aliases.set(id, target);
    else {
      names.set(name, id);
      features.set(id, { id, name, group: legacyGroup(name), description: "" });
    }
  }
  for (const tag of tags) {
    if (!("from" in tag)) continue;
    const from = aliases.get(tag.from) ?? tag.from;
    const to = aliases.get(tag.to) ?? tag.to;
    if (!features.has(from) || !features.has(to)) {
      unresolved = true;
      continue;
    }
    if (from !== to) links.set(`${from}->${to}`, { from, to });
  }
  return {
    features: [...features.values()],
    links: [...links.values()],
    incomplete: incomplete || unresolved,
  };
}
