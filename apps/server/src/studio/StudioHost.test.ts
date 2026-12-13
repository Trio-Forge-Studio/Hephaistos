import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, it } from "@effect/vitest";
import { StudioMemoryThresholdGiB } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { expect, vi } from "vitest";
import { problem } from "../threads/Conversation.ts";
import { make } from "../threads/StudioHost.ts";

const launch = vi.hoisted(() => vi.fn());
const compiler = vi.hoisted(() => vi.fn());
const pending = vi.hoisted(() => vi.fn(async () => false));
const recover = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./Ownership.ts", () => ({ hasOwner: pending }));
vi.mock("./Studio.ts", async (original) => ({
  ...(await original<typeof import("./Studio.ts")>()),
  createStudio: launch,
  recoverStudio: recover,
  startCompiler: compiler,
}));
vi.mock("../mcp/Build.ts", () => ({ build: () => Effect.succeed({ isError: false }) }));
vi.mock("../toolchain/Toolchain.ts", () => ({ provision: () => Effect.succeed({ env: {} }) }));
vi.mock("../playtest/Scenario.ts", async (original) => ({
  ...(await original<typeof import("../playtest/Scenario.ts")>()),
  readScenario: async () => ({ players: 2, step: [] }),
}));
vi.mock("../playtest/Fingerprint.ts", async (original) => ({
  ...(await original<typeof import("../playtest/Fingerprint.ts")>()),
  fingerprint: async () => [],
}));
vi.mock("../playtest/Evidence.ts", () => ({
  reviewCommit: () => Effect.void,
  archive: (_home: string, _workspace: unknown, _start: unknown, result: unknown) =>
    Effect.succeed(result),
}));

const workspace = { threadId: randomUUID(), folder: "game" };
const session = () => ({
  ...workspace,
  studio: { pid: 123 },
  rojo: { port: 456 },
  companionVersion: "1",
  run: vi.fn(async (_code: string) => ({ output: "first" })),
  close: vi.fn(async () => {}),
  exited: vi.fn(() => false),
  unresponsive: vi.fn(() => false),
});

const multiplayerSession = () => ({
  ...session(),
  buildStamp: async () => "build",
  fingerprint: async () => ({ scripts: [] }),
  play: vi.fn(async () => {}),
  playResult: vi.fn(async () => ({
    status: "error",
    code: "studio-tool-failed",
    message: "Client disconnected.",
  })),
});

const profile = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "studio-memory-"))),
  (home) => Effect.promise(() => rm(home, { recursive: true, force: true })),
);

it("rejects nonpositive and nonfinite Studio memory thresholds", () => {
  for (const value of [0, -1, Infinity, NaN, "4.5"]) {
    expect(Schema.is(StudioMemoryThresholdGiB)(value)).toBe(false);
  }
});

it.effect("saving a threshold updates the launch warning immediately and survives restart", () =>
  Effect.gen(function* () {
    const home = yield* profile;
    const options = { available: () => 5 * 1024 ** 3 };
    yield* Effect.scoped(
      Effect.gen(function* () {
        const host = yield* make(home, options);
        const state = host.watch.pipe(Stream.take(1), Stream.runCollect);
        expect((yield* state)[0]).toMatchObject({ memoryThresholdGiB: 4.5, launchWarning: null });
        yield* host.setMemoryThreshold(5.5);
        expect((yield* state)[0]?.launchWarning).toContain("5.5 GiB");
        expect((yield* Effect.flip(host.acquire(workspace))).reason).toContain("5.5 GiB");
      }),
    );
    const reopened = yield* make(home, options);
    expect((yield* Effect.flip(reopened.acquire(workspace))).reason).toContain("5.5 GiB");
    yield* reopened.setMemoryThreshold(5);
    launch.mockReset().mockResolvedValueOnce(session());
    yield* reopened.acquire(workspace);
    expect(launch).toHaveBeenCalledOnce();
  }),
);

it.effect(
  "two-player Play rechecks the configured free memory threshold after opening Studio",
  () =>
    Effect.gen(function* () {
      let free = 9 * 1024 ** 3;
      const host = yield* make(yield* profile, {
        available: () => free,
        sample: async () => new Map(),
      });
      yield* host.setMemoryThreshold(6);
      const first = multiplayerSession();
      launch.mockReset().mockImplementationOnce(async () => {
        free = 6 * 1024 ** 3 - 1;
        return first;
      });
      const tool = host.tools.find((t) => t.name === "playtest")!;
      const play = () => tool.run(workspace, { scenario: "duo" });
      expect((yield* play()).structuredContent).toMatchObject({
        verdict: "INCONCLUSIVE",
        reasons: [{ code: "queue-failed", message: expect.stringMatching(/6 GiB/) }],
      });
      expect(first.play).not.toHaveBeenCalled();
      free = 6 * 1024 ** 3;
      yield* play();
      expect(first.play).toHaveBeenCalledOnce();
      expect(launch).toHaveBeenCalledOnce();
    }),
);

it.effect("two-player Play blocks other rounds and new Studios until the failed round ends", () =>
  Effect.gen(function* () {
    const host = yield* make("home", {
      available: () => 9 * 1024 ** 3,
      sample: async () => new Map(),
    });
    const first = multiplayerSession();
    const second = { ...multiplayerSession(), threadId: randomUUID(), folder: "second" };
    const third = { ...session(), threadId: randomUUID(), folder: "third" };
    launch
      .mockReset()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
      .mockResolvedValueOnce(third);
    yield* host.acquire(workspace);
    yield* host.acquire(second);
    const polling = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    first.playResult.mockImplementationOnce(async () => {
      polling.resolve();
      await finish.promise;
      return { status: "error", code: "studio-tool-failed", message: "Client disconnected." };
    });
    const tool = host.tools.find((t) => t.name === "playtest")!;
    const active = yield* Effect.forkScoped(tool.run(workspace, { scenario: "duo" }));
    yield* Effect.promise(() => polling.promise);
    const another = () => tool.run(second, { scenario: "duo" });
    expect((yield* another()).structuredContent).toMatchObject({
      verdict: "INCONCLUSIVE",
      reasons: [{ code: "queue-failed", message: expect.stringMatching(/Another multiplayer/) }],
    });
    expect(second.play).not.toHaveBeenCalled();
    assert.match((yield* Effect.flip(host.acquire(third, true))).reason, /multiplayer/);
    expect(launch).toHaveBeenCalledTimes(2);
    finish.resolve();
    expect((yield* Fiber.join(active)).structuredContent).toMatchObject({
      reasons: [{ code: "studio-tool-failed", message: "Client disconnected." }],
    });
    yield* another();
    expect(second.play).toHaveBeenCalledOnce();
    yield* host.acquire(third);
    expect(launch).toHaveBeenCalledTimes(3);
  }),
);

it.effect(
  "a frozen Studio notifies its thread during another launch and stays owned until closed",
  () =>
    Effect.gen(function* () {
      const host = yield* make("home", {
        available: () => 9 * 1024 ** 3,
        sample: async () => new Map(),
      });
      const first = session();
      const other = { ...session(), threadId: randomUUID(), folder: "other" };
      const opening = Promise.withResolvers<typeof other>();
      const started = Promise.withResolvers<void>();
      launch
        .mockReset()
        .mockResolvedValueOnce(first)
        .mockImplementationOnce(() => {
          started.resolve();
          return opening.promise;
        })
        .mockResolvedValueOnce(session());
      yield* host.acquire(workspace);
      yield* Effect.forkScoped(host.acquire(other));
      yield* Effect.promise(() => started.promise);
      const phases = Stream.runCollect(host.watch.pipe(Stream.take(1))).pipe(
        Effect.map(([status]) => status?.sessions.map((s) => s.phase)),
      );
      yield* TestClock.adjust("16 seconds");
      first.unresponsive.mockReturnValue(true);
      yield* TestClock.adjust("2 seconds");
      const during = yield* phases;
      opening.resolve(other);
      assert.deepEqual(during, ["unresponsive", "starting"]);
      assert.isUndefined(host.connected(workspace.threadId, workspace.folder));
      const tool = host.tools.find((t) => t.name === "studio_run")!;
      const result = yield* tool.run(workspace, { code: "return 1" });
      assert.isTrue(result.isError);
      const { message } = result.structuredContent;
      assert(typeof message === "string");
      assert.match(message, /not responding/);
      assert.equal(first.run.mock.calls.length, 0);
      assert.equal(first.close.mock.calls.length, 0);
      first.unresponsive.mockReturnValue(false);
      yield* TestClock.adjust("2 seconds");
      assert.deepEqual(yield* phases, ["ready", "ready"]);
      first.unresponsive.mockReturnValue(true);
      yield* TestClock.adjust("2 seconds");
      yield* host.close(workspace.threadId);
      assert.equal(first.close.mock.calls.length, 1);
      assert.equal(other.close.mock.calls.length, 0);
      assert.notStrictEqual((yield* host.acquire(workspace)).close, first.close);
      assert.deepEqual(yield* phases, ["ready", "ready"]);
    }),
);

it.effect("paused threads cannot launch, use an existing Studio or start a compiler", () =>
  Effect.gen(function* () {
    let paused = true;
    const host = yield* make("home", {
      available: () => 9 * 1024 ** 3,
      sample: async () => new Map(),
      canLaunch: (id) =>
        paused && id === workspace.threadId ? Effect.fail(problem("Paused")) : Effect.void,
    });
    launch.mockReset().mockResolvedValueOnce(session());
    compiler.mockReset();
    assert.equal((yield* Effect.flip(host.acquire(workspace, true))).reason, "Paused");
    assert.equal((yield* Effect.flip(host.startCompiler(workspace))).reason, "Paused");
    assert.equal(compiler.mock.calls.length, 0);
    assert.equal(launch.mock.calls.length, 0);
    paused = false;
    yield* host.acquire(workspace);
    paused = true;
    assert.equal((yield* Effect.flip(host.acquire(workspace))).reason, "Paused");
    yield* host.close(workspace.threadId);
    assert.equal(launch.mock.calls.length, 1);
  }),
);

it.effect(
  "only the owner's Studio attaches to a live compiler and closing it preserves compilation",
  () =>
    Effect.gen(function* () {
      const host = yield* make("home", {
        available: () => 9 * 1024 ** 3,
        sample: async () => new Map(),
      });
      const handle = {
        sessionId: randomUUID(),
        running: async () => true,
        close: vi.fn(async () => {}),
      };
      const other = { threadId: randomUUID(), folder: "other" };
      const first = session();
      compiler.mockResolvedValueOnce(handle);
      launch
        .mockReset()
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce({ ...session(), ...other });
      assert.equal((yield* host.startCompiler(workspace)).sessionId, handle.sessionId);
      yield* host.acquire(workspace);
      yield* host.acquire(other);
      assert.strictEqual(launch.mock.calls[0]?.[1], handle);
      assert.isUndefined(launch.mock.calls[1]?.[1]);
      assert.match(
        (yield* Effect.flip(host.stopCompiler(workspace.threadId))).reason,
        /Close Studio/,
      );
      yield* host.close(workspace.threadId);
      assert.equal(first.close.mock.calls.length, 1);
      assert.equal(handle.close.mock.calls.length, 0);
      assert.isTrue(yield* host.stopCompiler(workspace.threadId));
      assert.isFalse(yield* host.stopCompiler(workspace.threadId));
      assert.equal(handle.close.mock.calls.length, 1);
    }),
);

it.effect("close failure keeps ownership until a successful retry before relaunch", () =>
  Effect.gen(function* () {
    launch.mockReset();
    const host = yield* make("home", {
      available: () => 9 * 1024 ** 3,
      sample: async () => new Map(),
    });
    const first = session();
    first.close.mockRejectedValueOnce(new Error("down failed"));
    launch.mockResolvedValueOnce(first).mockResolvedValueOnce(session());
    yield* host.acquire(workspace);
    assert.equal((yield* Effect.flip(host.close(workspace.threadId))).reason, "down failed");
    assert.equal(
      (yield* Stream.runCollect(host.watch.pipe(Stream.take(1))))[0]?.sessions[0]?.phase,
      "unresponsive",
    );
    assert.isUndefined(host.connected(workspace.threadId, workspace.folder));
    yield* Effect.flip(host.acquire(workspace));
    yield* host.release(workspace.threadId);
    assert.equal(first.close.mock.calls.length, 2);
    assert.deepEqual((yield* Stream.runCollect(host.watch.pipe(Stream.take(1))))[0]?.sessions, []);
    assert.notStrictEqual((yield* host.acquire(workspace)).close, first.close);
  }),
);

it.effect("the host retires only an exited Studio and stops probing it", () =>
  Effect.gen(function* () {
    launch.mockReset();
    const host = yield* make("home", {
      available: () => 9 * 1024 ** 3,
      sample: async () => new Map(),
    });
    const first = session();
    launch.mockResolvedValueOnce(first);
    yield* host.acquire(workspace);
    yield* TestClock.adjust("4 seconds");
    assert.equal(first.close.mock.calls.length, 0);
    first.exited.mockReturnValue(true);
    yield* TestClock.adjust("4 seconds");
    assert.deepEqual((yield* Stream.runCollect(host.watch.pipe(Stream.take(1))))[0]?.sessions, []);
    assert.equal(first.close.mock.calls.length, 1);
    first.exited.mockClear();
    yield* TestClock.adjust("4 seconds");
    assert.equal(first.exited.mock.calls.length, 0);
    const next = session();
    launch.mockResolvedValueOnce(next);
    yield* host.acquire(workspace);
    next.exited.mockReturnValue(true);
    yield* TestClock.adjust("2 seconds");
    assert.equal(next.close.mock.calls.length, 1);
  }),
);

it.effect("startup recovers a recorded session before the next Studio opens", () =>
  Effect.gen(function* () {
    pending.mockResolvedValueOnce(true);
    const host = yield* make("home", {
      available: () => 9 * 1024 ** 3,
      sample: async () => new Map(),
    });
    yield* host.close(undefined);
    assert.equal(recover.mock.calls.length, 1);
  }),
);

it.effect(
  "two worktrees keep independent sessions and a memory warning only blocks new launches",
  () =>
    Effect.gen(function* () {
      let free = 9 * 1024 ** 3;
      const host = yield* make("home", {
        available: () => free,
        sample: async () =>
          new Map([
            [123, 2000],
            [124, 3000],
          ]),
      });
      const a = session(),
        b = {
          ...session(),
          threadId: randomUUID(),
          folder: "other",
          studio: { pid: 124 },
          run: vi.fn(async (_code: string) => ({ output: "second" })),
        };
      launch.mockReset().mockResolvedValueOnce(a).mockResolvedValueOnce(b);
      yield* host.acquire(workspace);
      yield* host.acquire(b);
      const tool = host.tools.find((t) => t.name === "studio_run")!;
      const responses = yield* Effect.all(
        [tool.run(workspace, { code: "return 1" }), tool.run(b, { code: "return 2" })],
        { concurrency: "unbounded" },
      );
      assert.deepEqual(
        responses.map((r) => r.structuredContent.output),
        ["first", "second"],
      );
      assert.deepEqual(a.run.mock.calls, [["return 1"]]);
      assert.deepEqual(b.run.mock.calls, [["return 2"]]);
      yield* TestClock.adjust("9 seconds");
      const [status] = yield* Stream.runCollect(host.watch.pipe(Stream.take(1)));
      assert.deepEqual(
        status?.sessions.map((s) => s.memoryBytes),
        [2000, 3000],
      );
      free = 2 * 1024 ** 3;
      assert.match(
        (yield* Effect.flip(host.acquire({ threadId: randomUUID(), folder: "third" }))).reason,
        /memory/,
      );
      assert.equal(launch.mock.calls.length, 2);
      assert.strictEqual((yield* host.acquire(workspace)).close, a.close);
      yield* host.close(b.threadId);
      assert.equal(b.close.mock.calls.length, 1);
      assert.equal(a.close.mock.calls.length, 0);
      launch.mockResolvedValueOnce(b);
      yield* host.acquire(b, true);
      assert.equal(launch.mock.calls.length, 3);
      assert.strictEqual((yield* host.acquire(workspace)).close, a.close);
      assert.match(
        (yield* Effect.flip(host.acquire({ ...workspace, folder: "other" }))).reason,
        /worktree changed/,
      );
    }),
);
