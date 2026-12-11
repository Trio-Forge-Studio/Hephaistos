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
  const hello = { sessionId: "owned", version: "1.0.0" };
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
