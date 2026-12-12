import { afterEach, expect, it, vi } from "vitest";

import type { Input } from "./Generate.ts";
import { blenderModel, meshyModel } from "./Models.ts";

const prompt = "A teal crystal cluster";
const input = { kind: "model", prompt, seed: 7 } satisfies Input;
const fbx = "https://assets.meshy.ai/task/output/model.fbx?Expires=100&Signature=fixture";
const glb = "https://assets.meshy.ai/task/output/model.glb?Expires=100&Signature=fixture";
const thumbnail = "https://assets.meshy.ai/task/output/preview.png?Expires=100";
const fbxBytes = Buffer.from("Kaydara FBX Binary  \u0000\u001a\u0000\x4c\x1d\u0000\u0000fixture");
const glbBytes = Buffer.alloc(24);
glbBytes.write("glTF");
glbBytes.writeUInt32LE(2, 4);
glbBytes.writeUInt32LE(glbBytes.length, 8);
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUqUAAAAASUVORK5CYII=";

const completed = (output: unknown) =>
  Response.json({ id: "fixture-42", status: "SUCCEEDED", output });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("polls Meshy v2 and downloads FBX and PNG directly from the asset host", async () => {
  vi.stubEnv("MESHY_API_KEY", "fixture-key");
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(
        { id: "fixture-42", status: "PENDING" },
        { status: 202, headers: { "Retry-After": "1" } },
      ),
    )
    .mockResolvedValueOnce(completed({ model_urls: { fbx, glb }, thumbnail_url: thumbnail }))
    .mockResolvedValueOnce(new Response(fbxBytes))
    .mockResolvedValueOnce(new Response(Buffer.from(png, "base64")));
  vi.stubGlobal("fetch", request);

  await expect(meshyModel(input)).resolves.toMatchObject({
    bytes: fbxBytes,
    mime: "model/fbx",
    model: "meshy-t2.5 / meshy-7",
    name: prompt,
    preview: "data:image/png;base64," + png,
  });
  expect(request).toHaveBeenCalledTimes(4);
  expect(request).toHaveBeenNthCalledWith(
    1,
    "https://api.meshy.ai/openapi/v2/text-to-3d",
    expect.objectContaining({
      method: "POST",
      headers: { Authorization: "Bearer fixture-key", "Content-Type": "application/json" },
    }),
  );
  const body = request.mock.calls[0]?.[1]?.body;
  if (typeof body !== "string") throw new Error("Missing JSON request body");
  expect(JSON.parse(body)).toEqual({
    prompt,
    ai_model: "meshy-t2.5",
    texture_model: "meshy-7",
    should_texture: true,
    target_polycount: 4000,
    target_formats: ["fbx", "glb"],
    moderation: true,
  });
  expect(request).toHaveBeenNthCalledWith(
    2,
    "https://api.meshy.ai/openapi/v2/tasks/fixture-42",
    expect.objectContaining({ headers: { Authorization: "Bearer fixture-key" } }),
  );
  expect(request.mock.calls.slice(2).map(([url]) => (url instanceof URL ? url.href : url))).toEqual(
    [fbx, thumbnail],
  );
  for (const [, options] of request.mock.calls.slice(2)) {
    expect(options).toMatchObject({ redirect: "error", credentials: "omit" });
    expect(options?.headers).toBeUndefined();
  }
});

it("keeps a GLB result when the optional preview is not a PNG", async () => {
  vi.stubEnv("MESHY_API_KEY", "fixture-key");
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(completed({ model_urls: { glb }, thumbnail_url: thumbnail }))
    .mockResolvedValueOnce(new Response(glbBytes))
    .mockResolvedValueOnce(new Response("<svg/>"));
  vi.stubGlobal("fetch", request);
  await expect(meshyModel(input)).resolves.toMatchObject({
    bytes: glbBytes,
    mime: "model/gltf-binary",
    preview: "",
  });
});

it.each([
  "https://assets.meshy.ai.evil.invalid/model.fbx",
  "http://assets.meshy.ai/model.fbx",
  "https://assets.meshy.ai:81/model.fbx",
  "https://fixture:password@assets.meshy.ai/model.fbx",
  "https://127.0.0.1/model.fbx",
  "blob:https://assets.meshy.ai/model.fbx",
])("blocks a Meshy download from %s before issuing a request", async (url) => {
  vi.stubEnv("MESHY_API_KEY", "fixture-key");
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(completed({ model_urls: { fbx: url } }));
  vi.stubGlobal("fetch", request);
  await expect(meshyModel(input)).rejects.toMatchObject({
    reason: "Meshy returned an unsafe download URL.",
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it("stops an oversized streamed model and cancels its response body", async () => {
  vi.stubEnv("MESHY_API_KEY", "fixture-key");
  const chunk = new Uint8Array(1024 * 1024);
  const cancel = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(completed({ model_urls: { fbx } }))
      .mockResolvedValueOnce(
        new Response(new ReadableStream({ pull: (stream) => stream.enqueue(chunk), cancel })),
      ),
  );
  await expect(meshyModel(input)).rejects.toMatchObject({
    reason: "Meshy output exceeds the size limit.",
  });
  expect(cancel).toHaveBeenCalledOnce();
});

it("stops Meshy polling when generation is cancelled", async () => {
  vi.stubEnv("MESHY_API_KEY", "fixture-key");
  const controller = new AbortController();
  const request = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
    controller.abort();
    return Response.json({ id: "fixture-42", status: "PENDING" });
  });
  vi.stubGlobal("fetch", request);
  await expect(meshyModel(input, controller.signal)).rejects.toMatchObject({
    reason: "Meshy generation was cancelled.",
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it("rejects terminal task failures without exposing provider details", async () => {
  vi.stubEnv("MESHY_API_KEY", "fixture-key");
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({
        id: "fixture-42",
        status: "FAILED",
        task_error: { message: "provider detail" },
      }),
    ),
  );
  await expect(meshyModel(input)).rejects.toMatchObject({
    reason: "Meshy could not generate the model.",
  });
});

it("reports a missing Meshy API key before making a request", async () => {
  vi.stubEnv("MESHY_API_KEY", "");
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);
  await expect(meshyModel(input)).rejects.toMatchObject({
    reason: "Set MESHY_API_KEY to generate models with Meshy.",
  });
  expect(request).not.toHaveBeenCalled();
});

it.runIf(process.env.HEPHAISTOS_TEST_BLENDER === "1")(
  "renders distinct seeded FBX props and small PNGs with the pinned local Blender",
  async () => {
    const first = await blenderModel(input);
    const next = await blenderModel({ ...input, seed: 91 });
    const barrel = await blenderModel({ ...input, prompt: "An amber stave barrel" });
    expect(first.name).toBe("Crystal cluster");
    expect(barrel.name).toBe("Stave barrel");
    for (const model of [first, next, barrel]) {
      expect(model.mime).toBe("model/fbx");
      expect(model.model).toContain("Blender 5.3.0");
      expect(model.bytes.length).toBeGreaterThan(1000);
      expect(model.bytes.subarray(0, 23).equals(fbxBytes.subarray(0, 23))).toBe(true);
      expect(model.preview).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
      expect(model.preview.length).toBeLessThan(80 * 1024);
      const render = Buffer.from(model.preview.slice("data:image/png;base64,".length), "base64");
      expect([render.readUInt32BE(16), render.readUInt32BE(20)]).toEqual([192, 192]);
    }
    expect(next.preview).not.toBe(first.preview);
    expect(barrel.preview).not.toBe(first.preview);
  },
  120_000,
);
