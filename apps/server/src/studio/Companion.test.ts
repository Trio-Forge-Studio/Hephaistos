import { expect, test } from "vitest";
import { listenCompanion } from "./Companion.ts";

async function setup(timeout?: number) {
  const bridge = await listenCompanion((id) => id === "owned", timeout);
  const post = (route: string, token: string, body: unknown) =>
    fetch(bridge.endpoint + route, {
      method: "POST",
      headers: { "X-Hephaistos": token },
      body: JSON.stringify(body),
    });
  const hello = { sessionId: "owned", version: "1.2.0" };
  const pair = async () => {
    const response = await post("/pair", bridge.secret, hello);
    expect(response.status).toBe(200);
    const { token }: { token: string } = await response.json();
    return token;
  };
  return { bridge, post, hello, pair };
}

test("only the correct launch and version can exchange the one-use secret for a poll token", async ({
  onTestFinished,
}) => {
  const { bridge, post, hello, pair } = await setup();
  onTestFinished(() => bridge.close());
  await expect(bridge.query({ path: [] })).rejects.toThrow("offline");
  expect((await post("/pair", "wrong", hello)).status).toBe(403);
  expect((await post("/pair", bridge.secret, { ...hello, version: "2" })).status).toBe(403);
  expect((await post("/pair", bridge.secret, { ...hello, sessionId: "other" })).status).toBe(403);
  const token = await pair();
  expect(await bridge.wait()).toBe("owned");
  expect((await post("/pair", bridge.secret, hello)).status).toBe(403);
  expect((await post("/poll", bridge.secret, {})).status).toBe(403);
  expect((await post("/poll", token, {})).status).toBe(200);
});

test("queries are delivered once, correlated and isolated across connections", async ({
  onTestFinished,
}) => {
  const a = await setup();
  const b = await setup();
  onTestFinished(() => {
    a.bridge.close();
    b.bridge.close();
  });
  const token = await a.pair();
  await b.pair();
  expect((await b.post("/poll", token, {})).status).toBe(403);
  const request = { path: ["ReplicatedStorage", "Probe"], properties: ["Source"] };
  const first = a.bridge.query(request);
  const second = a.bridge.query({ path: ["missing"] });
  const poll = async (body: unknown) => (await a.post("/poll", token, body)).json();
  const one = await poll({});
  expect(one).toMatchObject({ ...request, kind: "query" });
  const two = await poll({});
  expect(two.id).not.toBe(one.id);
  expect(await poll({})).toEqual({});
  const failure = expect(second).rejects.toThrow("Missing child");
  await poll({ id: two.id, ok: false, result: "Missing child" });
  await failure;
  const result = {
    name: "Probe",
    className: "ModuleScript",
    children: [],
    properties: { Source: "return 1" },
  };
  await poll({ id: one.id, ok: true, result });
  expect(await first).toEqual(result);
});

test("a stale Studio capture returns false and is never mistaken for a synced part", async ({
  onTestFinished,
}) => {
  const { bridge, post, pair } = await setup();
  onTestFinished(() => bridge.close());
  const token = await pair();
  const poll = async (body: unknown) => (await post("/poll", token, body)).json();
  const captured = bridge.capturePart("Pier", "draft", ["Name"]);
  const check = bridge.confirmPart("draft", false);
  const first = await poll({});
  expect(first).toMatchObject({
    kind: "capturePart",
    name: "Pier",
    nonce: "draft",
    properties: ["Name"],
  });
  const part = { name: "Pier", className: "Part", children: [], properties: { Name: "Pier" } };
  const next = await poll({ id: first.id, ok: true, result: part });
  expect(await captured).toEqual(part);
  expect(next).toMatchObject({ kind: "confirmPart", nonce: "draft", finish: false });
  await poll({ id: next.id, ok: true, result: false });
  expect(await check).toBe(false);
  const synced = expect(bridge.confirmPart("draft", true)).rejects.toThrow(/Invalid companion/);
  const finish = await poll({});
  expect(finish.finish).toBe(true);
  await poll({ id: finish.id, ok: true, result: "false" });
  await synced;
});

test("closing rejects pending work and revokes the listener", async () => {
  const { bridge, pair, post } = await setup();
  const token = await pair();
  const pending = expect(bridge.query({ path: [] })).rejects.toThrow("closed");
  bridge.close();
  await pending;
  await expect(post("/poll", token, {})).rejects.toThrow();
  await expect(bridge.query({ path: [] })).rejects.toThrow("offline");
});

test("late pairing and stalled replies expire", async ({ onTestFinished }) => {
  const a = await setup(30);
  const b = await setup(30);
  onTestFinished(() => {
    a.bridge.close();
    b.bridge.close();
  });
  await expect(a.bridge.wait()).rejects.toThrow("unavailable");
  expect((await a.post("/pair", a.bridge.secret, a.hello)).status).toBe(403);
  const token = await b.pair();
  await expect(b.bridge.query({ path: [] })).rejects.toThrow("timed out");
  expect(await (await b.post("/poll", token, {})).json()).toEqual({});
});

test("each operation validates its own reply and rejects calls after close", async ({
  onTestFinished,
}) => {
  const { bridge, pair, post } = await setup();
  onTestFinished(() => bridge.close());
  const token = await pair();
  const poll = async (body: unknown) => (await post("/poll", token, body)).json();
  await expect(bridge.logs(201)).rejects.toThrow("limit");
  await expect(bridge.run(" ")).rejects.toThrow("Luau");
  const run = bridge.run("return 42");
  const logs = bridge.logs(1);
  const capture = bridge.screenshot();
  const command = await poll({});
  expect(command).toMatchObject({ kind: "run", code: "return 42" });
  const history = await poll({ id: command.id, ok: true, result: { output: "42" } });
  expect(await run).toEqual({ output: "42" });
  expect(history).toMatchObject({ kind: "logs", limit: 1 });
  const entries = [{ message: "ready", messageType: "MessageOutput", timestamp: 123 }];
  const image = await poll({ id: history.id, ok: true, result: entries });
  expect(await logs).toEqual(entries);
  expect(image.kind).toBe("screenshot");
  await poll({ id: image.id, ok: true, result: { width: 1, height: 1, rgba: "/wAA/w==" } });
  expect(await capture).toMatchObject({
    mimeType: "image/png",
    width: 1,
    height: 1,
    data: expect.stringMatching(/^iVBOR/),
  });
  const invalid = expect(bridge.logs()).rejects.toMatchObject({ _tag: "StudioError" });
  const next = await poll({});
  await poll({ id: next.id, ok: true, result: { output: "wrong type" } });
  await invalid;
  const badImage = expect(bridge.screenshot()).rejects.toThrow("pixels");
  const last = await poll({});
  await poll({ id: last.id, ok: true, result: { width: 2, height: 1, rgba: "/wAA/w==" } });
  await badImage;
  bridge.close();
  await expect(bridge.run("return 1")).rejects.toThrow("offline");
  await expect(bridge.logs()).rejects.toThrow("offline");
  await expect(bridge.screenshot()).rejects.toThrow("offline");
});

test("a late run reply cannot answer the next command", async ({ onTestFinished }) => {
  const { bridge, pair, post } = await setup(150);
  onTestFinished(() => bridge.close());
  const token = await pair();
  const timeout = expect(bridge.run("task.wait(1)")).rejects.toThrow("timed out");
  const stale = await (await post("/poll", token, {})).json();
  await timeout;
  const fresh = bridge.run("return 2");
  const current = await (
    await post("/poll", token, { id: stale.id, ok: true, result: { output: "1" } })
  ).json();
  expect(current.id).not.toBe(stale.id);
  await post("/poll", token, { id: current.id, ok: true, result: { output: "2" } });
  expect(await fresh).toEqual({ output: "2" });
});
