import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssetRequest, ProjectId, ThreadId, type Asset } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it, onTestFinished, vi } from "vitest";
import { agentCatalog } from "../providers/Providers.ts";
import { make } from "./Library.ts";

const run = Effect.runPromise;
const request = { kind: "icon", generator: "local", prompt: "Rising tide", count: 1 } as const;
async function setup() {
  const home = await mkdtemp(join(tmpdir(), "hephaistos-assets-"));
  onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const projectId = ProjectId.make(randomUUID());
  const upload = vi.fn(async () => "2345");
  const restart = () =>
    make(home, {
      catalog: agentCatalog(),
      upload,
      generate: async (_generator, input) => ({
        bytes: Buffer.from(String(input.seed)),
        name: "Tide",
        mime: "image/png",
        model: "offline",
        preview: "",
      }),
    });
  const hub = restart();
  const store = hub.forProject(projectId);
  const scope = join(home, "projects", projectId, "assets");
  const propose = (asset: Asset) => ({
    projectId,
    assetId: asset.id,
    version: asset.revisions[0].version,
    name: asset.name,
    kind: asset.kind,
    sha256: asset.revisions[0].sha256,
    creatorType: "user" as const,
    creatorId: "123",
    apiKey: "private-key",
  });
  async function draft() {
    const samples = await run(store.generate(request));
    const saved = await run(store.save([{ sampleId: samples[0]!.id, name: "Tide" }]));
    return saved[0]!;
  }
  return { projectId, store, hub, scope, upload, restart, draft, propose };
}

it("loads a catalog with a saved Meshy model after restart", async () => {
  const { draft, scope, restart, projectId } = await setup();
  const asset = await draft();
  const model = {
    ...asset,
    kind: "model",
    revisions: [
      { ...asset.revisions[0], kind: "model", generator: "meshy", mime: "model/gltf-binary" },
    ],
  };
  await writeFile(join(scope, "catalog.json"), JSON.stringify([model]));
  expect(await run(restart().forProject(projectId).list)).toEqual([model]);
});

it("only accepts model selections on agent 3D requests", () => {
  const decode = Schema.decodeUnknownSync(AssetRequest);
  const agent = { ...request, kind: "model", generator: "agent" };
  const model = { provider: "codex", model: "custom", effort: "medium" };
  expect(decode(agent)).toEqual(agent);
  expect(decode({ ...agent, model }).model).toEqual(model);
  for (const invalid of [
    { ...request, model },
    { ...agent, generator: "blender", model },
    { ...agent, kind: "icon" },
  ])
    expect(() => decode(invalid)).toThrow(Schema.SchemaError);
});

it("asks for a 3D model when an agent request has no choice or default", async () => {
  const { store } = await setup();
  const result = await run(
    Effect.flip(store.generate({ ...request, kind: "model", generator: "agent" })),
  );
  expect(result.reason).toContain("Choose a 3D model");
});

it("rejects new Meshy model requests", () => {
  const model = { ...request, kind: "model" };
  expect(Schema.is(AssetRequest)({ ...model, generator: "blender" })).toBe(true);
  expect(Schema.is(AssetRequest)({ ...model, generator: "meshy" })).toBe(false);
});

it("saves only kept variations, records the author and retains referenced files on restart", async () => {
  const { store, restart, projectId, scope } = await setup();
  const thread = ThreadId.make(randomUUID());
  const batch = await run(store.generate({ ...request, count: 2 }));
  expect(await run(store.list)).toEqual([]);
  const reference = batch[0]!.id;
  const [sample] = await run(store.generate({ ...request, reference }, thread));
  const [asset] = await run(store.save([{ name: "Proposal", sampleId: sample!.id }]));
  expect(asset!.revisions[0]).toMatchObject({
    status: "review",
    threadId: thread,
    reference,
    version: 1,
    model: "offline",
    prompt: request.prompt,
  });
  await run(store.favorite(asset!.id, true));
  const next = restart().forProject(projectId);
  await run(next.generate(request));
  expect(await run(next.list)).toEqual([{ ...asset, favorite: true }]);
  expect((await run(next.file(reference))).data).toEqual(
    Buffer.from(String(batch[0]!.seed)).toString("base64"),
  );
  await expect(readFile(join(scope, batch[1]!.id + ".bin"))).rejects.toMatchObject({
    code: "ENOENT",
  });
});

it("isolates projects and rolls back an entire keep operation if a sample is invalid", async () => {
  const { hub, store } = await setup();
  const other = hub.forProject(ProjectId.make(randomUUID()));
  const [sample] = await run(store.generate(request));
  const item = { sampleId: sample!.id, name: "Icon" };
  await expect(run(other.file(item.sampleId))).rejects.toThrow();
  await expect(run(other.save([item]))).rejects.toThrow();
  await expect(run(store.save([item, item]))).rejects.toThrow(/already in the catalog/);
  expect(await run(store.list)).toEqual([]);
  await expect(run(store.file("../catalog"))).rejects.toThrow(/Invalid sample/);
  expect(await run(store.save([item]))).toHaveLength(1);
});

it("rejects stale changes and starts a fresh draft after a previously approved revision", async () => {
  const { store, draft, propose, upload } = await setup();
  const original = await draft();
  const previous = propose(original);
  await expect(run(store.upload(previous))).rejects.toThrow(/Accept/);
  await run(store.accept(previous));
  const [a, b] = await run(store.generate({ ...request, count: 2 }));
  const [updated] = await run(store.save([{ previous, sampleId: a!.id, name: "Tide II" }]));
  expect(updated!.revisions.map((r) => [r.version, r.status])).toEqual([
    [2, "draft"],
    [1, "accepted"],
  ]);
  await expect(run(store.save([{ previous, sampleId: b!.id, name: "Conflict" }]))).rejects.toThrow(
    /out of date/,
  );
  await expect(run(store.accept(previous))).rejects.toThrow(/out of date/);
  await expect(run(store.upload(previous))).rejects.toThrow(/out of date/);
  await expect(run(store.upload(propose(updated!)))).rejects.toThrow(/Accept/);
  expect(upload).not.toHaveBeenCalled();
});

it("fails closed if a file is replaced before acceptance or upload", async () => {
  const { store, scope, draft, upload, propose } = await setup();
  const asset = await draft();
  const input = propose(asset);
  const file = join(scope, asset.revisions[0].id + ".bin");
  const data = await readFile(file);
  await writeFile(file, "changed");
  await expect(run(store.accept(input))).rejects.toThrow(/file changed/);
  await writeFile(file, data);
  await run(store.accept(input));
  await writeFile(file, "changed again");
  await expect(run(store.upload(input))).rejects.toThrow(/file changed/);
  expect(upload).not.toHaveBeenCalled();
});

it("binds approval to name, type, project and digest, serializes duplicate submissions and saves only the ID", async () => {
  const { store, draft, upload, scope, propose, projectId, restart } = await setup();
  const input = propose(await draft());
  await run(store.accept(input));
  await Promise.all(
    [
      { name: "Changed" },
      { kind: "music" },
      { projectId: ProjectId.make(randomUUID()) },
      { sha256: "0".repeat(64) },
    ].map((change) =>
      expect(run(store.upload({ ...input, ...change }))).rejects.toThrow(/exact revision/),
    ),
  );
  expect(upload).not.toHaveBeenCalled();
  const results = await Promise.allSettled([run(store.upload(input)), run(store.upload(input))]);
  expect(results.filter((r) => r.status === "fulfilled")).toEqual([
    { status: "fulfilled", value: "2345" },
  ]);
  expect(upload).toHaveBeenCalledTimes(1);
  expect(await readFile(join(scope, "catalog.json"), "utf8")).not.toContain(input.apiKey);
  const [saved] = await run(restart().forProject(projectId).list);
  expect(saved!.revisions[0]).toMatchObject({ status: "uploaded", robloxId: "2345" });
});
