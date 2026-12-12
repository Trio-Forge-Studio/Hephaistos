import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "vitest";
import { upload } from "./OpenCloud.ts";

const key = "test-key";
const target = { target: "live" as const, universeId: "11", placeId: "22", apiKey: key };
const body = Buffer.from("<roblox!fake");
const job = { path: "operations/confirm-house" };
const completed = {
  ...job,
  done: true,
  response: { path: "assets/22", revisionId: "42", isPublished: true },
};
const send = () => upload(target, body);
const fail = () => Effect.runPromise(Effect.flip(send()));
const mock = () =>
  vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error(key))
    .mockResolvedValueOnce(Response.json({ universeId: 11 }));
afterEach(() => vi.restoreAllMocks());

it("verifies the universe before sending a key or any bytes", async () => {
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ universeId: 13 }));
  expect((await fail()).uncertain).toBe(false);
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0]?.[0]).toBe(
    "https://apis.roblox.com/universes/v1/places/22/universe",
  );
  expect(request.mock.calls[0]?.[1]?.headers).toBeUndefined();
});

it("uploads once and waits for a published revision for the approved place", async () => {
  const request = mock()
    .mockResolvedValueOnce(Response.json(job))
    .mockResolvedValueOnce(Response.json({ ...job, done: false }))
    .mockResolvedValueOnce(Response.json(completed));
  expect(await Effect.runPromise(send())).toBe(42);
  expect(request).toHaveBeenCalledTimes(4);
  const patch = request.mock.calls[1];
  expect(patch?.[0]).toBe("https://apis.roblox.com/assets/v1/assets/22");
  expect(patch?.[1]).toMatchObject({
    method: "PATCH",
    redirect: "error",
    headers: { "x-api-key": key },
  });
  const form = patch?.[1]?.body;
  expect.assert(form instanceof FormData);
  const metadata = form.get("request");
  expect.assert(typeof metadata === "string");
  expect(JSON.parse(metadata)).toEqual({
    assetType: "Place",
    assetId: 22,
    published: true,
  });
  const file = form.get("fileContent");
  expect.assert(file instanceof Blob);
  expect(Buffer.from(await file.arrayBuffer())).toEqual(body);
  for (const [url, options] of request.mock.calls.slice(2)) {
    expect(url).toBe("https://apis.roblox.com/assets/v1/operations/confirm-house");
    expect(options).toMatchObject({ headers: { "x-api-key": key }, redirect: "error" });
  }
});

it.each([401, 403, 422, 503, 302, 408, 200, 201, 0])(
  "classifies status %i without echoing keys",
  async (status) => {
    const request = mock();
    if (status) request.mockResolvedValueOnce(new Response(key, { status }));
    const error = await fail();
    expect(error.uncertain).toBe(![401, 403, 422].includes(status));
    expect(error.message).not.toContain(key);
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it.each([{ path: "operations/../../outside" }, { path: "https://other.invalid/" + key }])(
  "never follows an invalid operation path",
  async (response) => {
    const request = mock().mockResolvedValueOnce(Response.json(response));
    expect((await fail()).uncertain).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it.each([
  { revisionId: "0" },
  { revisionId: "1.2" },
  { revisionId: "9007199254740993" },
  { path: "assets/44" },
  { isPublished: false },
])("expires an unconfirmed revision %j", async (change) => {
  mock()
    .mockResolvedValueOnce(Response.json(job))
    .mockResolvedValueOnce(
      Response.json({ ...completed, response: { ...completed.response, ...change } }),
    );
  expect((await fail()).uncertain).toBe(true);
});

it("allows retry after an explicit operation failure, never after a lost poll", async () => {
  const request = mock()
    .mockResolvedValueOnce(Response.json(job))
    .mockResolvedValueOnce(Response.json({ ...job, done: true, error: { code: 7, message: key } }));
  const error = await fail();
  expect(error.uncertain).toBe(false);
  expect(error.message).not.toContain(key);
  request
    .mockResolvedValueOnce(Response.json({ universeId: 11 }))
    .mockResolvedValueOnce(Response.json(job));
  expect((await fail()).uncertain).toBe(true);
});
