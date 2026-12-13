import { afterEach, expect, it, vi } from "vitest";
import { problem } from "../threads/Conversation.ts";
import { uploadRobloxAsset } from "./RobloxAssets.ts";

const api = "https://apis.roblox.com/assets/v1";
const key = "mock-private-key";
const input = {
  name: 'Ruins "Entrance"',
  mime: "image/png" as const,
  bytes: Buffer.from([0, 1, 2, 3, 4]).subarray(1, 4),
  creatorType: "user" as const,
  creatorId: "9223372036854775807",
  apiKey: key,
};
const operation = { path: "operations/create-asset_01" };
const completed = {
  ...operation,
  done: true,
  response: { path: "assets/9007199254740993", assetId: "9007199254740993" },
};
const mockFetch = () => vi.spyOn(globalThis, "fetch").mockRejectedValue(problem(key));

afterEach(() => vi.restoreAllMocks());

it.each([
  ["image/png", "Image", "asset.png", "user", "userId"],
  ["audio/mpeg", "Audio", "asset.mp3", "group", "groupId"],
  ["model/fbx", "Model", "asset.fbx", "user", "userId"],
] as const)(
  "creates a %s asset and returns the completed operation's ID",
  async (mime, assetType, filename, creatorType, creatorField) => {
    const fetch = mockFetch()
      .mockResolvedValueOnce(Response.json(operation))
      .mockResolvedValueOnce(Response.json(completed));

    await expect(uploadRobloxAsset({ ...input, mime, creatorType })).resolves.toBe(
      "9007199254740993",
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, options] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(`${api}/assets`);
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { "x-api-key": key },
    });
    const form = options?.body;
    expect.assert(form instanceof FormData);
    const metadata = form.get("request");
    expect.assert(typeof metadata === "string");
    expect(JSON.parse(metadata)).toEqual({
      assetType,
      displayName: input.name,
      description: input.name,
      creationContext: { creator: { [creatorField]: input.creatorId }, expectedPrice: 0 },
    });
    const file = form.get("fileContent");
    expect.assert(file instanceof File);
    expect(file.name).toBe(filename);
    expect(file.type).toBe(mime);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(input.bytes);
    expect(fetch.mock.calls[1]).toEqual([
      `${api}/${operation.path}`,
      { redirect: "error", headers: { "x-api-key": key }, signal: options?.signal },
    ]);
  },
);

it("keeps polling a pending operation without sending the asset again", async () => {
  const fetch = mockFetch()
    .mockResolvedValueOnce(Response.json(operation))
    .mockResolvedValueOnce(Response.json({ ...operation, done: false }))
    .mockResolvedValueOnce(Response.json({ ...completed, response: { assetId: 123 } }));

  await expect(uploadRobloxAsset(input)).resolves.toBe("123");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `${api}/assets`,
    `${api}/${operation.path}`,
    `${api}/${operation.path}`,
  ]);
});

it.each(["0", "0123", "12.3", "-12", "123\n", "9223372036854775808"])(
  "rejects an invalid creator ID before contacting Roblox (%j)",
  async (creatorId) => {
    const fetch = mockFetch();
    await expect(uploadRobloxAsset({ ...input, creatorId })).rejects.toMatchObject({
      _tag: "ThreadError",
      reason: "Enter a valid Roblox user or group ID.",
    });
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each([
  { mime: "audio/wav" },
  { mime: "model/gltf-binary" },
  { bytes: Buffer.alloc(20_000_001) },
  { bytes: Buffer.alloc(0) },
  { apiKey: `${key}\r\n` },
] satisfies Partial<Parameters<typeof uploadRobloxAsset>[0]>[])(
  "rejects unsupported upload inputs before sending a request",
  async (change) => {
    const fetch = mockFetch();
    await expect(uploadRobloxAsset({ ...input, ...change })).rejects.toMatchObject({
      _tag: "ThreadError",
      reason: expect.not.stringContaining(key),
    });
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each([`https://elsewhere.invalid/${key}`, "operations/%2e%2e", "operations/id?next=1"])(
  "does not follow a malformed operation path",
  async (path) => {
    const fetch = mockFetch().mockResolvedValueOnce(Response.json({ path }));
    await expect(uploadRobloxAsset(input)).rejects.toMatchObject({
      _tag: "ThreadError",
      reason: expect.stringContaining("Check Creator Dashboard before retrying."),
    });
    expect(fetch).toHaveBeenCalledOnce();
  },
);

it.each([
  { ...completed, path: "operations/other-asset" },
  { ...completed, response: { assetId: 9007199254740992 } },
  { ...completed, response: { assetId: "12", path: "assets/99" } },
])("requires the result of the same operation and a valid asset ID", async (state) => {
  mockFetch()
    .mockResolvedValueOnce(Response.json(operation))
    .mockResolvedValueOnce(Response.json(state));
  await expect(uploadRobloxAsset(input)).rejects.toMatchObject({
    _tag: "ThreadError",
    reason: expect.stringContaining("Could not confirm"),
  });
});

it("sanitizes a failed operation, a denied request, and transport errors", async () => {
  const fetch = mockFetch()
    .mockResolvedValueOnce(Response.json(operation))
    .mockResolvedValueOnce(
      Response.json({ ...operation, done: true, error: { code: 3, message: key } }),
    )
    .mockResolvedValueOnce(new Response(key, { status: 403 }));
  await expect(uploadRobloxAsset(input)).rejects.toMatchObject({
    reason: "Roblox rejected the asset upload (code 3).",
  });
  await expect(uploadRobloxAsset(input)).rejects.toMatchObject({
    reason: expect.stringContaining("Assets Read and Write permissions"),
  });
  await expect(uploadRobloxAsset(input)).rejects.toMatchObject({
    reason: "Could not confirm the Roblox asset upload. Check Creator Dashboard before retrying.",
  });
  expect(fetch).toHaveBeenCalledTimes(4);
});

it.each(["canceled", "timed out"])("stops waiting when the upload is %s", async (outcome) => {
  const controller = new AbortController();
  if (outcome === "timed out") vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  const fetch = mockFetch()
    .mockResolvedValueOnce(Response.json(operation))
    .mockImplementationOnce(async (_url, init) => {
      controller.abort(problem(key));
      const { signal } = init ?? {};
      expect(signal?.aborted).toBe(true);
      signal?.throwIfAborted();
      throw new Error("Expected the poll to abort");
    });
  const interrupt = outcome === "canceled" ? controller.signal : undefined;
  await expect(uploadRobloxAsset(input, interrupt)).rejects.toMatchObject({
    _tag: "ThreadError",
    reason: `The Roblox asset upload ${outcome === "canceled" ? "was canceled" : "timed out"}. Check Creator Dashboard before retrying.`,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});
