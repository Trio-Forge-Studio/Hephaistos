import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  type MapAction,
  type MapReview,
  type Thread,
  ThreadError,
  ThreadId,
} from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { StudioQuery, StudioResult } from "../studio/Companion.ts";
import { problem } from "./Conversation.ts";

type Connection = {
  sessionId: string;
  query: (input: StudioQuery) => Promise<StudioResult>;
  capturePart: (
    name: string,
    nonce: string,
    properties: readonly string[],
  ) => Promise<StudioResult>;
  confirmPart: (nonce: string, finish: boolean) => Promise<boolean>;
};
type Owner = Pick<Thread, "id" | "folder">;
const execute = promisify(execFile);
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const safeName = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/),
  Schema.makeFilter((s) => !/^(?:init|con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(s)),
);
const validName = Schema.is(safeName);
const Draft = Schema.Struct({
  owner: ThreadId,
  nonce: Schema.String,
  name: safeName,
  revision: Schema.String,
  config: Schema.String,
  metadata: Schema.String,
  session: Schema.String,
  properties: Schema.NullOr(Schema.Record(Schema.String, Schema.String)),
});
type Draft = typeof Draft.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Draft));
const mapping = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      tree: Schema.Struct({
        Workspace: Schema.Struct({ Map: Schema.Struct({ $path: Schema.Literal("map") }) }),
      }),
    }),
  ),
);
const mapSettings = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ ignoreUnknownInstances: Schema.Literal(true) })),
);
const fields = [
  "Shape",
  "Anchored",
  "CFrame",
  "Size",
  "Color",
  "Material",
  "CanCollide",
  "CanTouch",
  "CanQuery",
  "CastShadow",
  "Transparency",
  "Reflectance",
];
function model(p: Readonly<Record<string, string>>) {
  if (p.Shape !== "Enum.PartType.Block" || p.Anchored !== "true")
    throw problem("Only anchored block Parts can be added.");
  const invalid = () => problem("Studio returned unsupported part properties.");
  const vector = (key: string, count: number, min = -Infinity, max = Infinity) => {
    const components = p[key]?.split(",");
    if (!components || components.length !== count) throw invalid();
    return components.map((component) => {
      const value = Number(component);
      if (!component.trim() || !Number.isFinite(value) || value < min || value > max)
        throw invalid();
      return value;
    });
  };
  const bool = (key: string) => {
    if (p[key] !== "true" && p[key] !== "false") throw invalid();
    return p[key] === "true";
  };
  const material = /^Enum\.Material\.([A-Za-z0-9]+)$/.exec(p.Material ?? "");
  if (!material) throw invalid();
  return (
    JSON.stringify(
      {
        className: "Part",
        properties: {
          Anchored: true,
          CFrame: vector("CFrame", 12),
          Size: vector("Size", 3, 0.001),
          Color: vector("Color", 3, 0, 1),
          Material: material[1],
          CanCollide: bool("CanCollide"),
          CanTouch: bool("CanTouch"),
          CanQuery: bool("CanQuery"),
          CastShadow: bool("CastShadow"),
          Transparency: vector("Transparency", 1, 0, 1)[0],
          Reflectance: vector("Reflectance", 1, 0, 1)[0],
        },
      },
      null,
      2,
    ) + "\n"
  );
}
const pathFor = (name: string) => "map/" + name + ".model.json";
function preview(draft: Draft): MapReview {
  const path = pathFor(draft.name);
  const text = draft.properties && model(draft.properties);
  const lines = text?.trimEnd().split("\n");
  const diff = lines
    ? "--- /dev/null\n+++ b/" +
      path +
      "\n@@ -0,0 +1," +
      lines.length +
      " @@\n" +
      lines.map((line) => "+" + line).join("\n")
    : null;
  return {
    id: digest(
      JSON.stringify([
        draft.nonce,
        draft.owner,
        draft.name,
        draft.session,
        draft.config,
        draft.metadata,
        draft.revision,
        diff,
      ]),
    ),
    name: draft.name,
    revision: draft.revision,
    path,
    diff,
  };
}
async function baseline(folder: string, name: string) {
  const dir = join(folder, "map");
  const project = join(folder, "default.project.json");
  const meta = join(dir, "init.meta.json");
  if (
    !(await lstat(dir)).isDirectory() ||
    !(await lstat(meta)).isFile() ||
    !(await lstat(project)).isFile()
  )
    throw problem("A regular map folder and project files are required.");
  const [config, metadata, files, head] = await Promise.all([
    readFile(project, "utf8"),
    readFile(meta, "utf8"),
    readdir(dir),
    execute("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: folder,
      windowsHide: true,
      timeout: 10000,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    }),
  ]);
  if (files.some((file) => file.split(".")[0]?.toLowerCase() === name.toLowerCase()))
    throw problem("Conflict. This name is already in the map folder. Existing files were kept.");
  return {
    config: digest(config),
    metadata: digest(metadata),
    revision: head.stdout.trim(),
    mounted: Option.isSome(mapping(config)) && Option.isSome(mapSettings(metadata)),
  };
}
async function existing(path: string) {
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  return text === undefined ? null : decode(text);
}
async function install(path: string, text: string, temporary: string, exclusive: boolean) {
  await writeFile(temporary, text, { flag: "wx" });
  try {
    if (exclusive) await link(temporary, path);
    else await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function make(
  home: string,
  connected: (id: string, folder: string) => Connection | undefined,
) {
  const directory = join(home, "map-reviews");
  const locks = new Map<string, Semaphore.Semaphore>();
  return ({ id, folder }: Owner, action: MapAction) => {
    let lock = locks.get(id);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(id, lock);
    }
    return Effect.tryPromise<MapReview | { warning: string } | null, ThreadError>({
      try: async () => {
        const path = join(directory, id + ".json");
        const draft = await existing(path);
        if (draft && draft.owner !== id) throw problem("This review belongs to another thread.");
        if (action.type === "read") return draft ? preview(draft) : null;
        const temp = join(directory, randomUUID() + ".tmp");
        if (action.type === "begin") {
          if (draft) throw problem("Finish the pending map review first.");
          if (!validName(action.name))
            throw problem(
              "Use a non-reserved name starting with a letter, followed by letters, numbers, underscores or hyphens.",
            );
          const session = connected(id, folder);
          if (!session) throw problem("Open this thread’s Studio before starting an edit.");
          const { mounted, ...base } = await baseline(folder, action.name).catch(
            (error: unknown) => {
              if (error instanceof ThreadError) throw error;
              throw problem(
                "This project needs a map folder with init.meta.json and a committed default.project.json.",
              );
            },
          );
          if (!mounted)
            throw problem(
              "Map Workspace.Map to map in default.project.json and enable ignoreUnknownInstances in map/init.meta.json.",
            );
          const map = await session.query({ path: ["Workspace", "Map"] });
          if (
            map.className !== "Folder" ||
            map.children.some((child) => child.name.toLowerCase() === action.name.toLowerCase())
          )
            throw problem("Choose a new part name in Workspace.Map before adding it.");
          const next: Draft = {
            owner: id,
            nonce: randomUUID(),
            name: action.name,
            ...base,
            session: session.sessionId,
            properties: null,
          };
          await mkdir(directory, { recursive: true });
          await install(path, JSON.stringify(next), temp, true);
          return preview(next);
        }
        if (!draft || action.id !== preview(draft).id)
          throw problem("This review changed. Reopen it before continuing.");
        if (action.type === "discard") {
          await rm(path);
          return null;
        }
        if (action.type === "capture") {
          const session = connected(id, folder);
          if (!session || session.sessionId !== draft.session)
            throw problem(
              "The original Studio session ended. Discard this capture and start again.",
            );
          const map = await session.query({ path: ["Workspace", "Map"] });
          const matches = map.children.filter(
            (child) => child.name.toLowerCase() === draft.name.toLowerCase(),
          );
          if (
            map.className !== "Folder" ||
            matches.length !== 1 ||
            matches[0]?.name !== draft.name ||
            matches[0].className !== "Part"
          )
            throw problem("Expected one Part named " + draft.name + " under Workspace.Map.");
          const nonce = randomUUID();
          const part = await session.capturePart(draft.name, nonce, fields).catch(() => {
            throw problem(
              "Use a plain anchored block with no children, tags, attributes, joints or custom physics.",
            );
          });
          if (part.name !== draft.name || part.className !== "Part" || part.children.length)
            throw problem(
              "Only a Part without children can be captured. Scripts and nested instances are excluded.",
            );
          const next = { ...draft, nonce, properties: part.properties };
          const result = preview(next);
          await install(path, JSON.stringify(next), temp, false);
          return result;
        }
        if (!draft.properties) throw problem("Capture the Studio part for review first.");
        const live = connected(id, folder);
        const original = live?.sessionId === draft.session ? live : undefined;
        const unchanged = !original || (await original.confirmPart(draft.nonce, false));
        const current = await baseline(folder, draft.name).catch((error: unknown) => {
          if (error instanceof ThreadError) throw error;
          throw problem(
            "Conflict. The map folder or project could not be verified. Your staged edit is still available.",
          );
        });
        if (
          current.revision !== draft.revision ||
          current.config !== draft.config ||
          current.metadata !== draft.metadata
        )
          throw problem(
            "Conflict. The Git revision or map configuration changed. Your staged edit is still available.",
          );
        if (!unchanged)
          throw problem(
            "Conflict. The Studio part changed. Capture it again to review the latest version.",
          );
        await install(join(folder, pathFor(draft.name)), model(draft.properties), temp, true).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code === "EEXIST")
              throw problem(
                "Conflict. Another file took this name. Your staged edit is still available.",
              );
            throw error;
          },
        );
        await rm(path);
        if (original && !(await original.confirmPart(draft.nonce, true).catch(() => false)))
          return {
            warning:
              "File added. Check Workspace.Map for a duplicate. Studio could not confirm the synced copy.",
          };
        return null;
      },
      catch: (error) =>
        error instanceof ThreadError
          ? error
          : problem(
              "Map review failed. Check the thread’s Studio connection, Workspace.Map mapping and local files.",
            ),
    }).pipe(Effect.uninterruptible, lock.withPermits(1));
  };
}
