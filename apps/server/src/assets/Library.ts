import { createHash, randomInt, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  Asset,
  AssetId,
  AssetSample,
  type AssetRevision,
  type AssetRequest,
  type AssetSave,
  type AssetRef,
  type ProjectId,
  type ThreadId,
  ThreadError,
} from "@hephaistos/contracts";
import type { AssetUploadInput } from "@hephaistos/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { problem } from "../threads/Conversation.ts";
import type { agentCatalog } from "../providers/Providers.ts";
import type { generate } from "./Providers.ts";
import type { uploadRobloxAsset } from "./RobloxAssets.ts";

type Providers = {
  generate: typeof generate;
  catalog: Pick<ReturnType<typeof agentCatalog>, "resolveScriptModel" | "scriptModel">;
  upload: typeof uploadRobloxAsset;
};
const decodeCatalog = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Asset)));
const decodeSample = Schema.decodeUnknownSync(Schema.fromJsonString(AssetSample));
const uuid = Schema.is(AssetId);
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const maxBytes = 32 * 1024 * 1024;
const attempt = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      cause instanceof ThreadError
        ? cause
        : problem(
            "Could not access these assets. Check the project's asset folder and available disk space.",
          ),
  });

async function read(path: string, limit: number) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > limit) throw problem("Invalid asset file.");
  return readFile(path);
}

function current(assets: readonly Asset[], ref: AssetRef) {
  const asset = assets.find((item) => item.id === ref.assetId);
  if (!asset || asset.revisions[0].version !== ref.version)
    throw problem("This revision is out of date. Reopen the asset to continue.");
  return asset;
}

function open(
  directory: string,
  projectId: ProjectId,
  providers: Providers,
  work: Semaphore.Semaphore,
) {
  const catalog = join(directory, "catalog.json");
  const lock = Semaphore.makeUnsafe(1);
  const listeners = new Set<() => void>();
  function path(id: string, extension: "json" | "bin") {
    if (!uuid(id)) throw problem("Invalid sample ID.");
    return join(directory, id + "." + extension);
  }
  async function metadata(id: string) {
    const sample = decodeSample((await read(path(id, "json"), 256 * 1024)).toString("utf8"));
    if (sample.id !== id) throw problem("Sample identity mismatch.");
    return sample;
  }
  async function bytes(sample: AssetSample) {
    const data = await read(path(sample.id, "bin"), maxBytes);
    if (data.length !== sample.bytes || digest(data) !== sample.sha256)
      throw problem("This file changed since generation. Generate a new version.");
    return data;
  }
  async function load() {
    await mkdir(directory, { recursive: true });
    try {
      return decodeCatalog((await read(catalog, Number.MAX_SAFE_INTEGER)).toString("utf8"));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
      throw error;
    }
  }
  const list = attempt(load);
  const watch = Stream.callback<void>(
    (queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const notify = () => {
            Queue.offerUnsafe(queue, undefined);
          };
          listeners.add(notify);
          notify();
          return notify;
        }),
        (notify) => Effect.sync(() => listeners.delete(notify)),
      ),
    { bufferSize: 1, strategy: "sliding" },
  ).pipe(Stream.mapEffect(() => list));

  const change = <A>(run: (assets: Asset[]) => Promise<A>) =>
    attempt(async () => {
      const assets = [...(await load())];
      const result = await run(assets);
      const temp = catalog + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temp, JSON.stringify(assets), { flag: "wx", mode: 0o600, flush: true });
        await rename(temp, catalog);
      } finally {
        await rm(temp, { force: true });
      }
      for (const notify of listeners) notify();
      return result;
    }).pipe(Effect.uninterruptible, lock.withPermits(1));

  // Boards last for the session. Preserve every saved version and its reference chain.
  let cleaned = false;
  const collect = attempt(async () => {
    if (cleaned) return;
    const retained = new Set<string>();
    async function retain(id: string | undefined): Promise<void> {
      if (!id || retained.has(id)) return;
      retained.add(id);
      await retain((await metadata(id)).reference);
    }
    const revisions = (await load()).flatMap((asset) => asset.revisions);
    for (const revision of revisions) retained.add(revision.id);
    await Array.fromAsync(revisions, (revision) => retain(revision.reference));
    await Array.fromAsync(await readdir(directory), async (file) => {
      const id = file.split(".")[0]!;
      if (uuid(id) && !retained.has(id) && (file === id + ".bin" || file === id + ".json"))
        await rm(join(directory, file));
    });
    cleaned = true;
  }).pipe(Effect.uninterruptible, lock.withPermits(1));

  const generate = (request: AssetRequest, threadId?: ThreadId) =>
    Effect.gen(function* () {
      const choice =
        request.generator === "agent"
          ? yield* providers.catalog.resolveScriptModel(request.model)
          : undefined;
      yield* collect;
      return yield* attempt(async (signal) => {
        const { generator, kind, prompt, reference, count } = request;
        const source = reference ? await metadata(reference) : undefined;
        const input = source
          ? {
              reference: {
                prompt: source.prompt,
                seed: source.seed,
                mime: source.mime,
                bytes: await bytes(source),
              },
            }
          : {};
        return Array.fromAsync({ length: count }, async () => {
          signal.throwIfAborted();
          const seed = randomInt(1, 2 ** 31);
          const output = await providers.generate(
            generator,
            {
              projectId,
              kind,
              prompt,
              seed,
              ...input,
              ...(choice && { agent: { cwd: directory, model: choice } }),
            },
            signal,
          );
          const { bytes: data, model, mime, preview, name } = output;
          const valid =
            kind === "model"
              ? mime === "model/fbx" || mime === "model/gltf-binary"
              : kind === "music" || kind === "sound"
                ? mime === "audio/mpeg" || mime === "audio/wav"
                : mime === "image/png";
          if (
            !valid ||
            !data.length ||
            data.length > maxBytes ||
            preview.length > 160 * 1024 ||
            (preview && !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(preview))
          )
            throw problem("The generator returned an invalid file or preview.");
          const id = randomUUID();
          const sample = AssetSample.make({
            id,
            name,
            kind,
            prompt,
            seed,
            generator,
            mime,
            model,
            preview,
            sha256: digest(data),
            bytes: data.length,
            createdAt: new Date().toISOString(),
            ...(threadId ? { threadId } : {}),
            ...(reference ? { reference } : {}),
          });
          await writeFile(path(id, "bin"), data, { flag: "wx", mode: 0o600, signal });
          await writeFile(path(id, "json"), JSON.stringify(sample), {
            flag: "wx",
            mode: 0o600,
            signal,
          });
          return sample;
        });
      });
    }).pipe(work.withPermits(1));

  const save = (items: readonly AssetSave[]) =>
    change(async (assets) => {
      const saved: Asset[] = [];
      await Array.fromAsync(items, async ({ sampleId, name, previous }) => {
        if (assets.some((a) => a.revisions.some((r) => r.id === sampleId)))
          throw problem("This variation is already in the catalog.");
        const sample = await metadata(sampleId);
        await bytes(sample);
        const prior = previous ? current(assets, previous) : undefined;
        if (prior && prior.kind !== sample.kind)
          throw problem("A revision must keep the original asset type.");
        const revision: AssetRevision = {
          ...sample,
          name,
          version: (prior?.revisions[0].version ?? 0) + 1,
          status: sample.threadId ? "review" : "draft",
        };
        const asset: Asset = {
          id: prior?.id ?? randomUUID(),
          name,
          kind: sample.kind,
          favorite: prior?.favorite ?? false,
          revisions: [revision, ...(prior?.revisions ?? [])],
        };
        if (prior) assets.splice(assets.indexOf(prior), 1);
        assets.unshift(asset);
        saved.push(asset);
      });
      return saved;
    });

  const favorite = (id: string, value: boolean) =>
    change(async (assets) => {
      const index = assets.findIndex((a) => a.id === id);
      if (index < 0) throw problem("Asset not found.");
      assets[index] = { ...assets[index]!, favorite: value };
    });
  const update = (ref: AssetRef, run: (revision: AssetRevision) => Promise<AssetRevision>) =>
    change(async (assets) => {
      const asset = current(assets, ref);
      const [head, ...history] = asset.revisions;
      const next = await run(head);
      assets[assets.indexOf(asset)] = { ...asset, revisions: [next, ...history] };
      return next;
    });
  const accept = (ref: AssetRef) =>
    update(ref, async (head) => {
      if (head.status !== "draft" && head.status !== "review")
        throw problem("This revision was already accepted.");
      await bytes(head);
      return { ...head, status: "accepted" };
    }).pipe(Effect.asVoid);
  const upload = (input: AssetUploadInput) =>
    update(input, async (head) => {
      if (
        projectId !== input.projectId ||
        head.status !== "accepted" ||
        input.sha256 !== head.sha256 ||
        input.kind !== head.kind ||
        input.name !== head.name
      )
        throw problem("Accept this exact revision before uploading.");
      const robloxId = await providers.upload({
        bytes: await bytes(head),
        mime: head.mime,
        name: head.name,
        creatorType: input.creatorType,
        creatorId: input.creatorId,
        apiKey: input.apiKey,
      });
      return { ...head, status: "uploaded", robloxId };
    }).pipe(Effect.map((head) => head.robloxId!));
  const file = (id: string) =>
    attempt(async () => {
      const sample = await metadata(id);
      return { mime: sample.mime, data: (await bytes(sample)).toString("base64") };
    });
  return { watch, list, generate, save, favorite, accept, upload, file };
}

export function make(home: string, providers: Providers) {
  const stores = new Map<ProjectId, ReturnType<typeof open>>();
  const work = Semaphore.makeUnsafe(2);
  function forProject(projectId: ProjectId) {
    if (!uuid(projectId)) throw problem("Invalid asset project.");
    let store = stores.get(projectId);
    if (!store) {
      store = open(join(home, "projects", projectId, "assets"), projectId, providers, work);
      stores.set(projectId, store);
    }
    return store;
  }
  return {
    forProject,
    get scriptModel() {
      return providers.catalog.scriptModel;
    },
  };
}
