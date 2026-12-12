import { randomUUID } from "node:crypto";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";
import { make } from "../threads/StudioHost.ts";

const launch = vi.hoisted(() => vi.fn());
const compiler = vi.hoisted(() => vi.fn());
const pending = vi.hoisted(() => vi.fn(async () => false));
const recover = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./Ownership.ts", () => ({ hasOwner: pending }));
vi.mock("./Studio.ts", () => ({
  createStudio: launch,
  recoverStudio: recover,
  startCompiler: compiler,
}));
vi.mock("../mcp/Build.ts", () => ({ build: () => Effect.succeed({ isError: false }) }));
vi.mock("../toolchain/Toolchain.ts", () => ({ provision: () => Effect.succeed({ env: {} }) }));

const workspace = { threadId: randomUUID(), folder: "game" };
const session = () => ({
  ...workspace,
  studio: { pid: 123 },
  rojo: { port: 456 },
  companionVersion: "1",
  run: vi.fn(async (_code: string) => ({ output: "first" })),
  close: vi.fn(async () => {}),
  exited: vi.fn(() => false),
});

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

it.effect("close failure clears readiness and permits another launch", () =>
  Effect.gen(function* () {
    launch.mockReset();
    const host = yield* make("home", {
      available: () => 9 * 1024 ** 3,
      sample: async () => new Map(),
    });
    const first = session();
    first.close.mockRejectedValue(new Error("down failed"));
    launch.mockResolvedValueOnce(first).mockResolvedValueOnce(session());
    yield* host.acquire(workspace);
    assert.equal((yield* Effect.flip(host.close(workspace.threadId))).reason, "down failed");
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
