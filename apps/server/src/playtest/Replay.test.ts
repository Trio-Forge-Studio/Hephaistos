import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { expect, it, onTestFinished, vi } from "vitest";
import { captureClient } from "../studio/ClientWindows.ts";
import { StudioError } from "../studio/Companion.ts";
import { encodePng } from "../studio/Screenshot.ts";
import { encodeFilm } from "./Film.ts";
import { playtestTool } from "./Playtest.ts";

const scripts = [
  { path: ["ServerScriptService", "main"] as const, className: "Script", sha256: "a".repeat(64) },
];
vi.mock("../mcp/Build.ts", () => ({ build: () => Effect.succeed({ isError: false }) }));
vi.mock("../toolchain/Toolchain.ts", () => ({ provision: () => Effect.succeed({ rojo: "rojo" }) }));
vi.mock("./Fingerprint.ts", async (original) => ({
  ...(await original<typeof import("./Fingerprint.ts")>()),
  fingerprint: async () => scripts,
}));
vi.mock("./Film.ts", () => ({ encodeFilm: vi.fn() }));
vi.mock("../studio/ClientWindows.ts", () => ({ captureClient: vi.fn() }));
const metadata = { durationMs: 2000, frames: 2, width: 1, height: 1, sha256: "f".repeat(64) };
const image = { width: 1, height: 1, rgba: "AAAAAA==" };
const viewport = { width: 32, height: 32 };
const take = "a".repeat(24);
const first = "b".repeat(24);
const second = "c".repeat(24);

async function cropped(value: number) {
  const width = viewport.width;
  const height = viewport.height - 8;
  const rgba = Buffer.alloc(width * height * 4, value).toString("base64");
  const png = await encodePng({ width, height, rgba });
  if (!png) throw new Error("Missing test image");
  return png.data;
}

async function fixture({ timestamps = [0, 1000], duration = 2000, single = false } = {}) {
  const folder = await mkdtemp(join(tmpdir(), "replay-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  await mkdir(join(folder, "scenarios"));
  await writeFile(
    join(folder, "scenarios/take.toml"),
    `format = 1
summary = "Film the run"
${single ? "" : "[settings]\nplayers = 2"}
[[step]]
id = "record"
${single ? "" : "player = 2"}
film = {seconds = 2}
[[step]]
id = "finish"
screenshot = "result"
`,
  );
  const frames = single ? [...timestamps] : [];
  const names = single ? ["result"] : [];
  const requests = single
    ? []
    : [
        { marker: take, durationMs: 2000 },
        { marker: first, durationMs: 0 },
        { marker: second, durationMs: 0 },
      ];
  const windows: ({ marker: string; player: 1 | 2 } | { marker: string; name: string })[] = [
    { marker: take, player: 2 },
    { marker: first, name: "p1-result" },
    { marker: second, name: "p2-result" },
  ];
  const one = await cropped(127);
  const two = await cropped(255);
  vi.mocked(captureClient)
    .mockReset()
    .mockImplementation(async (_, request) =>
      request.durationMs
        ? timestamps.map((atMs) => ({ atMs, data: one }))
        : [{ atMs: 0, data: request.marker === first ? one : two }],
    );
  const events: string[] = [];
  vi.mocked(encodeFilm)
    .mockReset()
    .mockImplementation(async () => {
      events.push("encode");
      return metadata;
    });
  const session = {
    captureClient: captureClient.bind(undefined, 123),
    run: () => Promise.reject(new Error("Unexpected device change")),
    buildStamp: async () => "first",
    fingerprint: async () => ({ scripts }),
    play: vi.fn(async (round: string) => {
      events.push("play");
      return { round, status: "running" as const };
    }),
    playResult: vi.fn(async (round: string, _ack?: string) => {
      const request = requests.shift();
      if (request) return { status: "window" as const, round, ...viewport, ...request };
      const atMs = frames.shift();
      if (atMs !== undefined) return { status: "frame" as const, round, atMs, image };
      const name = names.shift();
      if (name) return { status: "image" as const, round, image: { ...image, name } };
      events.push("done");
      const log = (role: string) => ({ marker: role + "@" + round, entries: 1, errors: [] });
      return {
        status: "done" as const,
        round,
        scripts,
        server: log("server"),
        client: log(single ? "client" : "client1"),
        ...(single
          ? { filmFrameCount: 2 }
          : {
              windows,
              clients: [1, 2].map((slot) => ({
                slot,
                userId: -slot,
                console: log("client" + slot),
              })),
            }),
        filmDurationMs: duration,
        steps: ["record", "finish"].map((id) => ({
          id,
          outcome: "passed" as const,
          checks: [],
          observed: [],
          message: "",
        })),
        arrangements: 0,
        images: [] as const,
      };
    }),
  };
  const acquire = () => Effect.succeed(session);
  const authorize = vi.fn(() =>
    Effect.sync(() => {
      events.push("reserve");
      return Effect.sync(() => {
        events.push("release");
      });
    }),
  );
  const workspace = { threadId: "owned", folder };
  const tool = playtestTool(folder, acquire, authorize);
  return {
    folder,
    requests,
    windows,
    one,
    two,
    session,
    events,
    workspace,
    acquire,
    tool,
    play: tool.run(workspace, { scenario: "take" }),
  };
}

it.each([false, true])(
  "returns only film metadata and the requested screenshots (solo = %s)",
  async (single) => {
    const { folder, play, events, session, one, two } = await fixture({ single });
    const { structuredContent, images } = await Effect.runPromise(play);
    expect(structuredContent).toMatchObject({
      verdict: "PASS",
      film: { ...metadata, player: single ? 1 : 2 },
      ...(single
        ? {}
        : {
            players: 2,
            clients: [
              { slot: 1, userId: -1 },
              { slot: 2, userId: -2 },
            ],
          }),
    });
    expect(images).toHaveLength(single ? 1 : 2);
    if (single) expect(captureClient).not.toHaveBeenCalled();
    else {
      expect(images).toMatchObject([
        { name: "p1-result", data: one, width: 32, height: 24 },
        { name: "p2-result", data: two, width: 32, height: 24 },
      ]);
      expect(
        vi
          .mocked(captureClient)
          .mock.calls.map(([pid, request]) => [pid, request.marker, request.durationMs]),
      ).toEqual([
        [123, take, 2000],
        [123, first, 0],
        [123, second, 0],
      ]);
      expect(session.playResult.mock.calls.map(([, ack]) => ack)).toEqual([
        undefined,
        take,
        first,
        second,
      ]);
    }
    expect(events).toEqual(
      single ? ["play", "done", "encode"] : ["reserve", "play", "done", "release", "encode"],
    );
    const round = structuredContent.round;
    if (typeof round !== "string") throw new Error("Missing round ID");
    const png = expect.stringMatching(/^iVBOR/);
    expect(encodeFilm).toHaveBeenCalledExactlyOnceWith(
      folder,
      round,
      [
        { atMs: 0, data: png },
        { atMs: 1000, data: png },
      ],
      2000,
    );
    const archive = await readFile(join(folder, "playtests", round, "report.json"), "utf8");
    expect(archive).not.toContain("iVBOR");
    expect(archive).not.toContain("atMs");
    expect(JSON.parse(archive)).toMatchObject(structuredContent);
  },
);

it.each([
  { timestamps: [] },
  { timestamps: [0] },
  { timestamps: [1, 500] },
  { timestamps: [0, 0] },
  { timestamps: [0, 2000] },
  { timestamps: [0, 1000], duration: 1500 },
  { timestamps: [0, 500, 1000] },
  { timestamps: Array.from({ length: 181 }, (_, index) => index) },
])("rejects incomplete or mistimed frames %#", async (options) => {
  const { play, events } = await fixture({ ...options, single: true });
  expect((await Effect.runPromise(play)).structuredContent).toMatchObject({
    verdict: "INCONCLUSIVE",
    reasons: [{ code: "studio-tool-failed" }],
  });
  expect(events).toEqual(["play", "done"]);
  expect(encodeFilm).not.toHaveBeenCalled();
});

it.each([
  "wrong player",
  "wrong screenshot",
  "stale marker",
  "missing marker",
  "repeated request",
  "wrong duration",
  "missing frame",
  "mistimed frames",
])("rejects multiplayer capture evidence with %s", async (fault) => {
  const { play, events, requests, windows } = await fixture({
    timestamps: fault === "missing frame" ? [0] : fault === "mistimed frames" ? [0, 0] : [0, 1000],
  });
  if (fault === "wrong player") windows[0] = { marker: take, player: 1 };
  if (fault === "wrong screenshot") windows[1] = { marker: first, name: "p2-result" };
  if (fault === "stale marker") windows[2] = { marker: first, name: "p2-result" };
  if (fault === "missing marker") windows.pop();
  if (fault === "repeated request") requests[2] = { marker: first, durationMs: 0 };
  if (fault === "wrong duration") requests[0] = { marker: take, durationMs: 1500 };
  const { structuredContent } = await Effect.runPromise(play);
  expect(structuredContent).toMatchObject({
    players: 2,
    verdict: "INCONCLUSIVE",
    reasons: expect.arrayContaining([expect.objectContaining({ code: "studio-tool-failed" })]),
  });
  expect(events).toEqual(["reserve", "play", "done", "release"]);
  expect(encodeFilm).not.toHaveBeenCalled();
});

it("discards direct frame transfers from a multiplayer session", async () => {
  const { play, session } = await fixture();
  session.playResult.mockImplementationOnce(async (round) => ({
    status: "frame" as const,
    round,
    atMs: 0,
    image,
  }));
  const { structuredContent } = await Effect.runPromise(play);
  expect(structuredContent).toMatchObject({
    verdict: "INCONCLUSIVE",
    reasons: [{ code: "studio-tool-failed" }],
  });
  expect(captureClient).not.toHaveBeenCalled();
  expect(encodeFilm).not.toHaveBeenCalled();
});

it("drains Play after a native capture fails and discards unconfirmed frames", async () => {
  const { play, events } = await fixture();
  vi.mocked(captureClient).mockRejectedValueOnce(new Error("Window unavailable"));
  const { structuredContent, images } = await Effect.runPromise(play);
  expect(structuredContent).toMatchObject({
    verdict: "INCONCLUSIVE",
    reasons: [{ code: "studio-tool-failed", message: "Window unavailable" }],
  });
  expect(images).toBeUndefined();
  expect(events).toEqual(["reserve", "play", "done", "release"]);
  expect(encodeFilm).not.toHaveBeenCalled();
});

it("keeps the console and screenshot evidence if the film encoder fails", async () => {
  const { play } = await fixture();
  vi.mocked(encodeFilm).mockRejectedValueOnce(new Error("No encoder"));
  const { structuredContent, images } = await Effect.runPromise(play);
  expect(structuredContent).toMatchObject({
    players: 2,
    verdict: "INCONCLUSIVE",
    reasons: [{ step: "record", message: "No encoder" }],
    clients: [{ slot: 1 }, { slot: 2 }],
  });
  expect(structuredContent).not.toHaveProperty("film");
  expect(images).toHaveLength(2);
});

it("does not start two-player Play with a device or without a reservation", async () => {
  const { workspace, folder, acquire, tool, events } = await fixture();
  const device = tool.run(workspace, { scenario: "take", device: "phone" });
  const unauthorized = playtestTool(folder, acquire).run(workspace, { scenario: "take" });
  const refused = playtestTool(folder, acquire, () =>
    Effect.fail(new StudioError({ message: "Busy" })),
  ).run(workspace, { scenario: "take" });
  const results = await Effect.runPromise(Effect.all([device, unauthorized, refused]));
  for (const [index, result] of results.entries())
    expect(result.structuredContent).toMatchObject({
      players: 2,
      verdict: "INCONCLUSIVE",
      reasons: [{ code: index === 0 ? "scenario-invalid" : "queue-failed" }],
    });
  expect(events).toEqual([]);
});

it("drains the interrupted multiplayer round before releasing the reservation", async () => {
  const { session, play, events } = await fixture();
  const started = Promise.withResolvers<void>();
  session.playResult.mockImplementationOnce(async () => {
    started.resolve();
    return new Promise<never>(() => {});
  });
  const fiber = Effect.runFork(play);
  await started.promise;
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(events).toEqual(["reserve", "play", "done", "release"]);
  expect(encodeFilm).not.toHaveBeenCalled();
});
