import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectId, ThreadId, type AssetRequest } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vitest";
import * as Gateway from "../mcp/Gateway.ts";
import { assetTools } from "./AssetTools.ts";
import type { Input, Output } from "./Generate.ts";
import { agentCatalog } from "../providers/Providers.ts";
import { make } from "./Library.ts";

const preview = "data:image/png;base64,cHJldmlldw==";
const assetName = "Wooden sign";
const model = "local fixture";
const robloxId = "12345";

async function fixture() {
  const folder = await mkdtemp(join(tmpdir(), "hephaistos asset tools "));
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  const generate = vi.fn((_generator: AssetRequest["generator"], input: Input) =>
    Promise.resolve({
      name: assetName,
      model,
      bytes: Buffer.from("asset bytes"),
      mime:
        input.kind === "model"
          ? "model/fbx"
          : input.kind === "sound" || input.kind === "music"
            ? "audio/mpeg"
            : "image/png",
      preview,
    } satisfies Output),
  );
  const upload = vi.fn(() => Promise.resolve(robloxId));
  const catalog = agentCatalog(() =>
    Effect.succeed({
      status: "connected",
      runtimePath: "",
      plan: "",
      limits: [],
      version: "",
      models: [
        { id: "visible", name: "Visible" },
        { id: "secret", name: "Secret" },
      ],
    }),
  );
  const library = make(folder, { catalog, generate, upload });
  const projectId = ProjectId.make(randomUUID());
  const threadId = ThreadId.make(randomUUID());
  const check = (
    run: (gateway: Effect.Success<ReturnType<typeof Gateway.make>>) => Promise<void>,
  ) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(Gateway.make(folder, assetTools(library)), (gateway) =>
          Effect.promise(() => run(gateway)),
        ),
      ),
    );
  return {
    check,
    catalog,
    generate,
    upload,
    store: library.forProject(projectId),
    projectId,
    threadId,
    folder,
  };
}

async function call({ url, token }: { url: string; token: string }, name: string, args = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toContain(preview);
  return JSON.parse(text) as unknown;
}

it("lists bounded revision metadata, including older uploads, within the grant's project", async () => {
  const { check, store, projectId, threadId, folder } = await fixture();
  const request = { kind: "image", generator: "local", count: 1, prompt: "Brass rivets" } as const;
  const [sample] = await Effect.runPromise(store.generate(request, threadId));
  const [asset] = await Effect.runPromise(store.save([{ sampleId: sample!.id, name: assetName }]));
  const assetId = asset!.id;
  const previous = { assetId, version: 1 };
  await Effect.runPromise(store.accept(previous));
  await Effect.runPromise(
    store.upload({
      ...previous,
      name: assetName,
      projectId,
      kind: request.kind,
      sha256: sample!.sha256,
      creatorType: "user",
      creatorId: "1",
      apiKey: "fixture",
    }),
  );
  const [newer] = await Effect.runPromise(
    store.generate({ ...request, prompt: "Silver rivets", reference: sample!.id }),
  );
  await Effect.runPromise(store.save([{ sampleId: newer!.id, name: assetName, previous }]));
  const [icon] = await Effect.runPromise(store.generate({ ...request, kind: "icon" }));
  await Effect.runPromise(store.save([{ sampleId: icon!.id, name: assetName }]));

  await check(async (gateway) => {
    const reader = gateway.issue({ projectId, folder, threadId });
    const foreign = gateway.issue({ projectId: ProjectId.make(randomUUID()), folder, threadId });
    expect(await call(reader, "asset_list", { kind: "image", limit: 1 })).toMatchObject({
      result: {
        structuredContent: {
          revisions: [{ assetId, version: 2, provenance: { reference: sample!.id } }],
          nextOffset: 1,
        },
      },
    });
    expect(await call(reader, "asset_list", { kind: "image", limit: 1, offset: 1 })).toMatchObject({
      result: {
        structuredContent: { revisions: [{ assetId, version: 1, robloxId }], nextOffset: null },
      },
    });
    expect(
      await call(reader, "asset_list", { assetId, query: "BRASS", status: "uploaded" }),
    ).toMatchObject({
      result: {
        content: [{ type: "text" }],
        structuredContent: {
          revisions: [
            {
              assetId,
              status: "uploaded",
              robloxId,
              provenance: {
                generator: "local",
                model,
                prompt: request.prompt,
                seed: sample!.seed,
                threadId,
              },
            },
          ],
          nextOffset: null,
        },
      },
    });
    expect(await call(foreign, "asset_list", { assetId })).toMatchObject({
      result: { structuredContent: { revisions: [], nextOffset: null } },
    });
    expect(await call(foreign, "asset_list", { projectId })).toMatchObject({
      error: { code: -32602 },
    });
    expect(await call(reader, "asset_list", { limit: 51 })).toMatchObject({
      error: { code: -32602 },
    });
  });
});

it("stages assets for the generating thread and rejects overrides", async () => {
  const { check, generate, upload, store, projectId, threadId, folder } = await fixture();
  await check(async (gateway) => {
    const writer = gateway.issue({ projectId, threadId, folder });
    const unscoped = gateway.issue({ threadId, folder });
    const image = { kind: "icon", prompt: "A blue hammer" };
    expect(await call(unscoped, "asset_generate", image)).toMatchObject({
      result: { isError: true },
    });
    const overrides = [
      { generator: "openai" },
      { count: 8 },
      { projectId: randomUUID() },
      { threadId: randomUUID() },
      { reference: randomUUID() },
    ];
    const denied = await Promise.all([
      ...overrides.map((override) => call(writer, "asset_generate", { ...image, ...override })),
      call(writer, "asset_accept"),
      call(writer, "asset_upload"),
    ]);
    for (const result of denied) expect(result).toMatchObject({ error: { code: -32602 } });
    expect(generate).not.toHaveBeenCalled();
    expect(await Effect.runPromise(store.list)).toEqual([]);

    const stage = async (request: typeof image, generator: AssetRequest["generator"]) => {
      expect(await call(writer, "asset_generate", request)).toMatchObject({
        result: {
          isError: false,
          structuredContent: {
            asset: {
              kind: request.kind,
              version: 1,
              status: "review",
              provenance: { generator, threadId },
            },
          },
        },
      });
      expect(generate).toHaveBeenLastCalledWith(
        generator,
        { projectId, ...request, seed: expect.any(Number) },
        expect.any(AbortSignal),
      );
    };
    await stage(image, "local");
    await stage({ kind: "model", prompt: "A wooden hammer" }, "blender");
    await stage({ kind: "sound", prompt: "Bell" }, "elevenlabs");
    await stage({ kind: "music", prompt: "Bright theme" }, "elevenlabs");
    expect(generate).toHaveBeenCalledTimes(4);
    expect(upload).not.toHaveBeenCalled();
    expect(await call(writer, "asset_list", { status: "review" })).toMatchObject({
      result: {
        structuredContent: {
          revisions: [
            { kind: "music", provenance: { threadId } },
            { kind: "sound", provenance: { threadId } },
            { kind: "model", provenance: { threadId } },
            { kind: "icon", provenance: { threadId } },
          ],
        },
      },
    });
  });
});

it("selects explicit, default or offline 3D generation and lists only available alternatives", async () => {
  const { check, catalog, generate, projectId, threadId, folder } = await fixture();
  const access = { enabled: true, custom: ["custom"], hidden: ["secret"] };
  const providers = { codex: access, claude: { ...access, enabled: false } };
  const scriptModel = { provider: "codex", model: "visible" } as const;
  const override = { provider: "codex", model: "custom", effort: "high" } as const;
  await check(async (gateway) => {
    const grant = gateway.issue({ projectId, threadId, folder });
    const request = { kind: "model", prompt: "a blue flower" };
    const stage = (patch = {}) => call(grant, "asset_generate", { ...request, ...patch });
    await Effect.runPromise(catalog.setAgentModels({ providers, scriptModel }));
    await stage({ model: override });
    expect(generate).toHaveBeenLastCalledWith(
      "agent",
      expect.objectContaining({ agent: expect.objectContaining({ model: override }) }),
      expect.any(AbortSignal),
    );
    await stage();
    expect(generate).toHaveBeenLastCalledWith(
      "agent",
      expect.objectContaining({ agent: expect.objectContaining({ model: scriptModel }) }),
      expect.any(AbortSignal),
    );
    await Effect.runPromise(catalog.setAgentModels({ providers }));
    await stage();
    expect(generate).toHaveBeenLastCalledWith("blender", expect.anything(), expect.anything());
    for (const result of await Promise.all([
      stage({ model: { ...override, model: "secret" } }),
      stage({ model: { ...override, provider: "claude" } }),
    ])) {
      expect(result).toMatchObject({
        result: {
          isError: true,
          structuredContent: {
            message: expect.stringMatching(/Available models: codex\/custom, codex\/visible$/),
          },
        },
      });
    }
    expect(await stage({ kind: "sound", model: override })).toMatchObject({
      result: { isError: true, structuredContent: { message: "Only 3D assets accept a model." } },
    });
    expect(generate).toHaveBeenCalledTimes(3);
  });
});
