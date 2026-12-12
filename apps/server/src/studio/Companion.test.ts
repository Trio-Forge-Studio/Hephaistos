import { createHash, randomBytes } from "node:crypto";
import { expect, test, vi } from "vitest";
import { companionVersion, listenCompanion, readLaunch } from "./Companion.ts";

async function setup({ timeout = 10000, isDev = false, openPanel = false } = {}) {
  const key = randomBytes(32).toString("hex");
  const bridge = await listenCompanion({ sessionId: "owned", key }, { timeout, isDev, openPanel });
  const proof = (role: string) =>
    createHash("sha256")
      .update(`Hephaistos:${role}:owned:${new URL(bridge.endpoint).port}:${key}`)
      .digest("base64");
  const secret = proof("pair");
  const post = (route: string, token: string, body: unknown) =>
    fetch(bridge.endpoint + route, {
      method: "POST",
      headers: { "X-Hephaistos": token },
      body: JSON.stringify(body),
    });
  const hello = { sessionId: "owned", version: companionVersion };
  const pair = async () => {
    const response = await post("/pair", secret, hello);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ proof: proof("server"), isDev, openPanel });
    return proof("poll");
  };
  return { bridge, post, hello, pair, secret, serverProof: proof("server") };
}

test("the launch must match Forge's localhost marker and Rojo port", () => {
  const key = randomBytes(32).toString("hex");
  const marker = `m:SetAttribute("Host","127.0.0.1");m:SetAttribute("Port","34872");m:SetAttribute("SessionId","owned");m:SetAttribute("ReadyUrl","http://127.0.0.1:12345/ready/${key}?projectName=test");`;
  expect(readLaunch(marker, 34872)).toEqual({ sessionId: "owned", key });
  expect(() => readLaunch(marker, 34873)).toThrow("mismatch");
  expect(() => readLaunch(marker.replace(key, "short"), 34872)).toThrow("Invalid");
  expect(() => readLaunch(marker.replaceAll("127.0.0.1", "example.com"), 34872)).toThrow("Invalid");
});

test("a busy launch port falls back to another port with independent credentials", async ({
  onTestFinished,
}) => {
  const launch = { sessionId: "owned", key: randomBytes(32).toString("hex") };
  const first = await listenCompanion(launch);
  onTestFinished(() => first.close());
  const second = await listenCompanion(launch);
  onTestFinished(() => second.close());
  expect(second.endpoint).not.toBe(first.endpoint);
  const wrongPort = createHash("sha256")
    .update(`Hephaistos:pair:owned:${new URL(first.endpoint).port}:${launch.key}`)
    .digest("base64");
  const response = await fetch(second.endpoint + "/pair", {
    method: "POST",
    headers: { "X-Hephaistos": wrongPort },
    body: JSON.stringify({ sessionId: "owned", version: companionVersion }),
  });
  expect(response.status).toBe(403);
});

test("only the correct launch and version can pair once and poll with a separate credential", async ({
  onTestFinished,
}) => {
  const { bridge, post, hello, pair, secret } = await setup();
  onTestFinished(() => bridge.close());
  await expect(bridge.query({ path: [] })).rejects.toThrow("offline");
  expect((await post("/pair", "wrong", hello)).status).toBe(403);
  expect((await post("/pair", secret, { ...hello, version: "2" })).status).toBe(403);
  expect((await post("/pair", secret, { ...hello, sessionId: "other" })).status).toBe(403);
  const token = await pair();
  expect(await bridge.wait()).toBe("owned");
  expect((await post("/pair", secret, hello)).status).toBe(403);
  expect((await post("/poll", secret, {})).status).toBe(403);
  expect((await post("/poll", token, {})).status).toBe(200);
});

test("queries are delivered once, correlated and isolated across connections", async ({
  onTestFinished,
}) => {
  const a = await setup({ isDev: true, openPanel: true });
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
  expect(one).toMatchObject({ ...request, kind: "query", proof: a.serverProof });
  const two = await poll({});
  expect(two.id).not.toBe(one.id);
  expect(await poll({})).toEqual({ proof: a.serverProof });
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

test("a reply must match the Play round and contain valid script hashes", async ({
  onTestFinished,
}) => {
  const { bridge, post, pair } = await setup();
  onTestFinished(() => bridge.close());
  const token = await pair();
  const poll = async (body: unknown) => (await post("/poll", token, body)).json();
  const stale = expect(bridge.playResult("current")).rejects.toThrow("Unexpected playtest round");
  const request = await poll({});
  expect(request).toMatchObject({ kind: "playResult", round: "current" });
  await poll({ id: request.id, ok: true, result: { status: "running", round: "old" } });
  await stale;
  const invalid = expect(bridge.fingerprint(["Workspace"])).rejects.toThrow(
    "Invalid companion fingerprint",
  );
  const hash = await poll({});
  await poll({
    id: hash.id,
    ok: true,
    result: { scripts: [{ path: ["Workspace", "A"], className: "Script", sha256: "bad" }] },
  });
  await invalid;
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
  const a = await setup({ timeout: 30 });
  const b = await setup({ timeout: 30 });
  onTestFinished(() => {
    a.bridge.close();
    b.bridge.close();
  });
  await expect(a.bridge.wait()).rejects.toThrow("unavailable");
  expect((await a.post("/pair", a.secret, a.hello)).status).toBe(403);
  const token = await b.pair();
  await expect(b.bridge.query({ path: [] })).rejects.toThrow("timed out");
  expect(await (await b.post("/poll", token, {})).json()).toEqual({ proof: b.serverProof });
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

test("a late reply leaves the next command queued until a fresh heartbeat", async ({
  onTestFinished,
}) => {
  const { bridge, pair, post, serverProof } = await setup();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => {
    bridge.close();
    vi.useRealTimers();
  });
  const token = await pair();
  const timeout = expect(bridge.run("task.wait(12)")).rejects.toThrow("timed out");
  const stale = await (await post("/poll", token, {})).json();
  vi.advanceTimersByTime(10_050);
  await timeout;
  const fresh = expect(bridge.run("return 2")).resolves.toEqual({ output: "2" });
  const ack = await (
    await post("/poll", token, { id: stale.id, ok: true, result: { output: "1" } })
  ).json();
  expect(ack).toEqual({ proof: serverProof });
  vi.advanceTimersByTime(250);
  const current = await (await post("/poll", token, {})).json();
  expect(current.code).toBe("return 2");
  expect(current.id).not.toBe(stale.id);
  vi.advanceTimersByTime(9000);
  expect(bridge.unresponsive()).toBe(false);
  await post("/poll", token, { id: current.id, ok: true, result: { output: "2" } });
  await fresh;
});

test("a silent companion expires pending work and requires fresh authenticated traffic", async ({
  onTestFinished,
}) => {
  const { bridge, pair, post } = await setup({ timeout: 60_000 });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => {
    bridge.close();
    vi.useRealTimers();
  });
  const token = await pair();
  const pending = expect(bridge.run("return 1")).rejects.toThrow("not responding");
  const sent = await (await post("/poll", token, {})).json();
  vi.advanceTimersByTime(15_000);
  expect(bridge.unresponsive()).toBe(false);
  expect((await post("/poll", "foreign", {})).status).toBe(403);
  expect((await post("/poll", token, { unknown: true })).status).toBe(400);
  vi.advanceTimersByTime(1_000);
  await pending;
  expect(bridge.unresponsive()).toBe(true);
  await expect(bridge.logs()).rejects.toThrow("not responding");
  await post("/poll", token, { id: sent.id, ok: true, result: { output: "1" } });
  expect(bridge.unresponsive()).toBe(true);
  await post("/poll", token, []);
  expect(bridge.unresponsive()).toBe(false);
  vi.advanceTimersByTime(16_000);
  expect(bridge.unresponsive()).toBe(true);
});

test("long Play sessions stay responsive while the companion polls", async ({ onTestFinished }) => {
  const { bridge, pair, post } = await setup();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => {
    bridge.close();
    vi.useRealTimers();
  });
  const token = await pair();
  const running = async () => {
    const reply = bridge.playResult("long");
    const sent = await (await post("/poll", token, {})).json();
    vi.advanceTimersByTime(9000);
    await post("/poll", token, {
      id: sent.id,
      ok: true,
      result: { status: "running", round: "long" },
    });
    expect(await reply).toEqual({ status: "running", round: "long" });
    vi.advanceTimersByTime(9000);
    expect(bridge.unresponsive()).toBe(false);
  };
  await running();
  await running();
});
