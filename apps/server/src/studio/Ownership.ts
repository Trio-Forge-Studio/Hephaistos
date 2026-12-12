import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import * as Schema from "effect/Schema";
import { StudioError } from "./Companion.ts";

const uuid = Schema.String.check(Schema.isUUID());
const Owner = Schema.Struct({
  threadId: uuid,
  sessionId: uuid,
  worktree: Schema.String,
  directoryId: Schema.String,
  pluginId: uuid,
  icon: Schema.optionalKey(
    Schema.Struct({
      version: Schema.String.check(Schema.isPattern(/^version-[a-f0-9]+$/i)),
      hash: Schema.String,
    }),
  ),
});
export type Owner = typeof Owner.Type;
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ owner: Owner, signature: Schema.String })),
);
const record = (home: string, id: string) => join(home, "studio-owner-" + id + ".json");
export async function records(home: string) {
  return (await readdir(home)).filter(
    (name) => name === "studio-owner.json" || /^studio-owner-[a-f0-9-]{36}\.json$/i.test(name),
  );
}
const keyPath = (home: string) => join(home, "studio-owner.key");
const sign = (key: Buffer, owner: Owner) =>
  createHmac("sha256", key).update(JSON.stringify(owner)).digest("hex");

export async function readOptional(path: string) {
  return readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

async function identity(home: string, threadId: string, worktree: string) {
  const expected = join(await realpath(home), "worktrees", threadId);
  if (
    !Schema.is(uuid)(threadId) ||
    worktree !== expected ||
    relative(expected, await realpath(worktree))
  )
    throw new StudioError({ message: "Unexpected Studio worktree" });
  const dir = await stat(worktree, { bigint: true });
  return `${dir.dev}:${dir.ino}`;
}

export const hasOwner = async (home: string) => (await records(home)).length > 0;

export async function prepareOwner(home: string, threadId: string, worktree: string) {
  const directoryId = await identity(home, threadId, worktree);
  if (
    (await readOptional(record(home, threadId))) ||
    (await readOptional(join(home, "studio-owner.json")))
  )
    throw new StudioError({ message: "Studio recovery is pending" });
  let key = await readOptional(keyPath(home));
  if (!key) {
    key = randomBytes(32);
    await writeFile(keyPath(home), key, { flag: "wx", mode: 0o600 });
  }
  if (key.length !== 32) throw new StudioError({ message: "Invalid Studio ownership key" });
  const pluginId = randomUUID();
  return async (sessionId: string, icon?: Owner["icon"]) => {
    const owner = { threadId, sessionId, worktree, directoryId, pluginId, ...(icon && { icon }) };
    const path = record(home, threadId);
    await writeFile(path + ".tmp", JSON.stringify({ owner, signature: sign(key, owner) }), {
      mode: 0o600,
    });
    await rename(path + ".tmp", path);
    return owner;
  };
}

export async function readOwner(home: string, name?: string) {
  const file = name ?? (await records(home))[0];
  if (!file) return undefined;
  const bytes = await readOptional(join(home, file));
  if (!bytes) return undefined;
  const { owner, signature } = decode(bytes.toString());
  const key = await readFile(keyPath(home));
  if (
    (file !== "studio-owner.json" && join(home, file) !== record(home, owner.threadId)) ||
    key.length !== 32 ||
    signature !== sign(key, owner) ||
    owner.directoryId !== (await identity(home, owner.threadId, owner.worktree))
  )
    throw new StudioError({ message: "Cannot verify Studio ownership" });
  return owner;
}

export const forgetOwner = (home: string, owner: Owner, legacy: boolean) =>
  rm(legacy ? join(home, "studio-owner.json") : record(home, owner.threadId), { force: true });
